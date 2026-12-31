// The auto-save: a form is written when it **stops changing**, so the card needs
// no `Save`.
//
// The entry is the record of what is typed and the baseline is the record of what
// is stored, and a write is owed wherever the two disagree (`autoSaveTargetsFor`)
// — and only where the form holds nothing the store would refuse, because a
// posted half-typed agent would answer with a 422 the band has to say anyway.
// Every owed form is written, not just the one on screen: the card holds one form
// per agent, and typing in a row the user has left behind is no less theirs.
//
// One write at a time: every write answers the whole list and re-baselines it, so
// two in flight would have the later answer overwrite the earlier one's merge.
// One write per **shape** of a form: a write the store answered without taking the
// bytes it was sent must not be posted again on the next tick — that would be a
// loop. A write that never reached the store is owed again, so the next pause posts
// it rather than `Close` dropping it.
//
// The debounce is the only timer, and the flush is the only way a gesture that
// replaces a form (moving the selection, `Close`) writes what it is about to drop
// first.

import { useCallback, useEffect, useRef } from 'react'

import { EndpointRefusal } from '../../../shared/api/client'
import type { AgentsPayload } from '../../../shared/api/schema/agents'
import { AUTOSAVE_DELAY_MS } from '../../../shared/domain/agent-rules'
import {
  agentWritePayload,
  createAgentDraft,
  entryDiffersFromBaseline,
  rebaselinedDraft,
  restoreTypedFields,
  saveRefusalFor,
  typedSnapshot,
  writeShapeFor,
  type AgentEntry,
} from '../../../shared/domain/agent-rules'
import { CREATION_KEY, useAgentsStore } from '../../../store/agents'
import type { AgentWrites } from './use-agent-writes'

/** Which route a form's write goes to: a new row is added, an existing one is
 * rewritten. The body always names the id it addresses — a stored row's id is
 * immutable, so it is an address and never a change, and a new agent's id is the
 * value a chat payload and every saved session file carry. */
function routeFor(entry: AgentEntry): 'agents/add' | 'agents/save' {
  return entry.isNew ? 'agents/add' : 'agents/save'
}

function bodyFor(entry: AgentEntry): Record<string, unknown> {
  return { ...agentWritePayload(entry), id: entry.id }
}

export interface AgentsAutoSave {
  /** Drop the debounce and make every owed write now. */
  flush: () => Promise<void>
}

export function useAgentsAutoSave(writes: AgentWrites): AgentsAutoSave {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The shape last posted per row, so a pause with no keystroke owes nothing and a
  // keystroke that changes it is owed a write again.
  const posted = useRef<Map<string, string>>(new Map())
  const running = useRef(false)
  // The write's in-flight answer is read at the moment of the write, not from the
  // render that scheduled the timer.
  const live = useRef(writes)
  useEffect(() => {
    live.current = writes
  })

  const nextOwed = useCallback((): AgentEntry | null => {
    const held = useAgentsStore.getState()
    const draft = held.draft
    for (const entry of [...(draft?.entries ?? []), ...(held.creation ? [held.creation] : [])]) {
      if (!entryDiffersFromBaseline(entry)) continue
      if (saveRefusalFor(draft, entry)) continue
      if (posted.current.get(entry.id) === writeShapeFor(entry)) continue
      return entry
    }
    return null
  }, [])

  /** Writes one owed entry, and answers whether it is **still owed** — a write that
   * never reached the store is owed again, so the next pause posts it. */
  const writeEntry = useCallback(async (entry: AgentEntry): Promise<boolean> => {
    const held = useAgentsStore.getState()
    const wasCreation = held.creation === entry
    const savedId = entry.id
    const shape = writeShapeFor(entry)
    // What the form holds at the moment its bytes are posted: the answer
    // re-baselines that row to the store, and only what has moved on **since**
    // this snapshot is typing no write carried yet.
    const sentValues = typedSnapshot(entry)
    let answer: AgentsPayload | null = null
    let owed = false
    try {
      answer = await live.current.submit({ route: routeFor(entry), body: bodyFor(entry) })
    } catch (exc) {
      // The store answered without taking the bytes: the shape is not owed again —
      // the band says the sentence, and the next keystroke earns a write. A failure
      // that never reached the store leaves the write owed for the next pause.
      if (exc instanceof EndpointRefusal) posted.current.set(savedId, shape)
      else owed = true
    }
    if (answer) posted.current.set(savedId, shape)
    // The answer still fed the composer's list (the mutation took it), but a card
    // that has dropped its forms has nothing to re-baseline.
    if (!answer || !useAgentsStore.getState().dialogOpen) return owed
    // The draft the user holds **now**, not the snapshot taken before the request:
    // keystrokes made while the write was in flight live in it, and re-baselining
    // the old draft would eat them. The answer re-baselines the list, and only the
    // agent this write touched loses its typed state — every other agent keeps what
    // was typed in it.
    const current = useAgentsStore.getState()
    const currentEntry = wasCreation
      ? current.creation
      : (current.draft?.entries.find((row) => row.id === savedId) ?? null)
    const next = rebaselinedDraft(createAgentDraft(answer), current.draft, savedId)
    const written = next.entries.find((row) => row.id === savedId) ?? null
    // The written row itself: a keystroke made while the write was in flight is
    // put back over the answer, so no character is eaten — and because that
    // moved value differs from its fresh baseline, it is owed the next write.
    restoreTypedFields(written, currentEntry, sentValues)
    // A write never moves the selection: auto-save can land for a row the user
    // has since left behind, and dragging them back to it would be the one thing
    // a write of their own typing must not do. The exception is a new agent,
    // whose form had no row to stay on — so its arrival is where the selection
    // goes, **but only while the card still shows that form**: a row clicked
    // while the write was in flight is the user's answer, and the late arrival
    // must not override it.
    useAgentsStore.setState({
      draft: next,
      ...(wasCreation && current.sectionKey === CREATION_KEY
        ? { creation: null, sectionKey: written ? savedId : null }
        : {}),
    })
    return false
  }, [])

  const autoSaveNow = useCallback((): Promise<void> | null => {
    const held = useAgentsStore.getState()
    // Closed, a write already in flight, or a delete awaiting its answer: in all
    // three the store is not free to be told about these rows **right now**, and a
    // delete that vanished because of a keystroke nobody confirmed is a question
    // answered by the wrong hand. None of it is lost: the effect below re-schedules
    // once the blocker clears.
    if (!held.dialogOpen || running.current || live.current.saving || held.pendingDelete) {
      return null
    }
    running.current = true
    return (async () => {
      try {
        for (let entry = nextOwed(); entry; entry = nextOwed()) {
          if (useAgentsStore.getState().pendingDelete) break
          // A write that never reached the store is owed again, and the next pass
          // would pick the same row up: stop, so one flush cannot spin on a dead
          // link. The next pause posts it again.
          if (await writeEntry(entry)) break
        }
      } finally {
        running.current = false
      }
    })()
  }, [nextOwed, writeEntry])

  const schedule = useCallback((): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void autoSaveNow()
    }, AUTOSAVE_DELAY_MS)
  }, [autoSaveNow])

  const flush = useCallback((): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    return autoSaveNow() ?? Promise.resolve()
  }, [autoSaveNow])

  // Every form the card holds: a keystroke in a row the user has left behind is
  // still a keystroke, and auto-save writes that row too. The creation form is
  // watched as well — it is not part of the draft until the store answers for it.
  const draft = useAgentsStore((state) => state.draft)
  const creation = useAgentsStore((state) => state.creation)
  useEffect(() => {
    schedule()
  }, [draft, creation, schedule])

  // A write that was owed but **blocked** — one still in flight, or a delete that
  // had to be answered first — is owed no less once the blocker clears, so
  // clearing it re-runs the schedule. Without this, a keystroke whose debounce
  // fell inside an earlier write's window would never be written at all.
  const inFlight = writes.saving
  const confirming = useAgentsStore((state) => state.pendingDelete !== null)
  useEffect(() => {
    if (inFlight || confirming) return
    schedule()
  }, [inFlight, confirming, schedule])

  // A card torn down rather than closed (a tab switch away, a hot reload) is the
  // same gesture that must not lose a keystroke: the owed write is made before the
  // effects that make it go away.
  useEffect(() => {
    return () => {
      void flush()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [flush])

  return { flush }
}
