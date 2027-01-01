// The Agents card's wiring: the read, the three verbs, the auto-save, and the one
// message — assembled in one place so the components render answers and decide
// nothing.
//
// **The list is the selection, and the selection is the edit mode**: a row click
// shows that agent's form and the toolbar acts on it; there is no Edit button and
// no mode to enter. Each agent's form is held per entry, so selecting another row
// never discards what was typed in the one left behind.
//
// **A new agent is a form, not a row**: `+` clears the selection, empties the form
// and focuses Label, and writes nothing. The list keeps showing exactly what the
// store holds; the agent joins it as soon as the completed form has been written.
// Clicking a row ends that state by design.
//
// **`readonly` is data, never an id.** The fields of an app-owned agent render
// disabled because the server says so; nothing here compares an agent id.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { queryClient } from '../../../app/query-client'
import { agentsQuery } from '../../../shared/api/queries'
import { describeRefusal, EndpointRefusal } from '../../../shared/api/client'
import { tr } from '../../../shared/i18n'
import { serversQuery } from '../../../store/settings'
import { CREATION_KEY, useAgentsStore } from '../../../store/agents'
import {
  addSlotFor,
  agentMessageFor,
  createAgentDraft,
  deleteConfirmationFor,
  deleteQuestionFor,
  deleteSlotFor,
  idEditableFor,
  rebaselinedDraft,
  saveRefusalFor,
  slugForDraft,
  successorAfterDelete,
  tabCaptionFor,
  type AgentDraft,
  type AgentEntry,
  type AgentSlot,
} from '../../../shared/domain/agent-rules'
import { useAgentsAutoSave } from './use-agents-auto-save'
import { useAgentWrites } from './use-agent-writes'

/** The first live field of the section now shown. `display: none` keeps every
 * section in the DOM, so the query is scoped to the shown one — otherwise a new
 * agent would focus the *first* row's Label. */
function focusFirstField(section: HTMLElement | null): void {
  section
    ?.querySelector<HTMLElement>(
      'input:not([disabled]), textarea:not([disabled]), select:not([disabled])',
    )
    ?.focus()
}

function focusByTestid(testid: string): void {
  document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.focus()
}

/** Where the card owes the focus next: the first field of the section it is about
 * to show, one of the toolbar's controls, or the row a delete left behind. The
 * focus is asked for in the same gesture that changes what is on screen, so it can
 * only be taken once React has put the new section (or the confirmation pair) in
 * the DOM. */
type FocusRequest =
  | { kind: 'section' }
  | { kind: 'testid'; testid: string }
  | { kind: 'successor'; id: string | null }

export interface AgentsSection {
  /** Has the card read the list? A card that read nothing has nothing to edit. */
  loaded: boolean
  /** A read is on its way — the progress the band says, and nothing else's. */
  reading: boolean
  entries: readonly AgentEntry[]
  /** The section on screen: a stored row's id, or the creation key. */
  sectionKey: string | null
  /** The form being typed for an agent the store does not hold, if any. */
  creation: AgentEntry | null
  /** The caption the list shows for a row: its Label field, falling back to its id. */
  captionFor: (entry: AgentEntry) => string
  /** Why this row's form is marked broken — the tab's mark, never a message. */
  isBroken: (entry: AgentEntry) => boolean
  addSlot: AgentSlot
  deleteSlot: AgentSlot
  confirmation: ReturnType<typeof deleteConfirmationFor>
  message: ReturnType<typeof agentMessageFor>
  /** The caps the form enforces as the user types. */
  caps: AgentDraft['caps']
  /** The connection tree the model dropdowns are grouped by. */
  servers: readonly { name?: string; models?: readonly { id: number; name: string }[] }[]
  /** The section element, so a focus request reaches the shown form only. */
  sectionRef: React.RefObject<HTMLElement | null>
  actions: {
    add: () => void
    close: () => void
    select: (entry: AgentEntry) => void
    /** Typing the Label of a not-yet-stored agent keeps its id slug up to date,
     * until the id is corrected by hand. */
    editLabel: (key: string, label: string) => void
    editId: (key: string, id: string) => void
    edit: (key: string, patch: Partial<AgentEntry>) => void
    askDelete: () => void
    cancelDelete: () => void
    confirmDelete: () => Promise<void>
  }
}

export function useAgentsSection(): AgentsSection {
  const open = useAgentsStore((state) => state.dialogOpen)
  const draft = useAgentsStore((state) => state.draft)
  const sectionKey = useAgentsStore((state) => state.sectionKey)
  const creation = useAgentsStore((state) => state.creation)
  const pendingDelete = useAgentsStore((state) => state.pendingDelete)
  const writeRefusal = useAgentsStore((state) => state.writeRefusal)
  const readError = useAgentsStore((state) => state.readError)
  const reading = useAgentsStore((state) => state.reading)

  const writes = useAgentWrites()
  const autoSave = useAgentsAutoSave(writes)
  const sectionRef = useRef<HTMLElement>(null)
  // The focus the card owes, and a counter so the same target asked twice still
  // runs the effect.
  const owedFocus = useRef<FocusRequest | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const askFocus = useCallback((where: FocusRequest): void => {
    owedFocus.current = where
    setFocusTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    const where = owedFocus.current
    if (!where) return
    owedFocus.current = null
    if (where.kind === 'section') {
      focusFirstField(sectionRef.current)
      return
    }
    if (where.kind === 'testid') {
      focusByTestid(where.testid)
      return
    }
    // The delete pair's buttons are gone from the DOM by now, so focus is put back
    // deliberately: the successor's row when the delete succeeded, else the Delete
    // verb, else (an empty list leaves that verb inert) the footer's Close — never
    // `<body>`.
    const row = where.id
      ? document.querySelector<HTMLElement>(
          `[data-testid="agents-row"][data-agent-id="${where.id}"]`,
        )
      : null
    if (row) {
      row.focus()
      return
    }
    const remove = document.querySelector<HTMLButtonElement>('[data-testid="agents-delete"]')
    if (remove && !remove.disabled) {
      remove.focus()
      return
    }
    focusByTestid('agents-close')
  }, [focusTick])

  // Opening *is* the read. The rows are the install's settings store, cached under
  // the composer's own query key, so the card can never show a list the dropdown
  // does not offer. A read already in flight is joined rather than asked twice.
  //
  // The model dropdown's contents are the *connection* store's rows, which the
  // Settings dialog already reads: sharing the query rather than fetching a second
  // time is what keeps the two dialogs naming one catalogue. A failure there is
  // not this card's to report — an empty catalogue simply means every model option
  // is the empty one.
  const models = useQuery({ ...serversQuery(), enabled: open })

  const runRead = useCallback(async () => {
    const agents = useAgentsStore.getState()
    agents.setReading(true)
    try {
      const answer = await queryClient.fetchQuery(agentsQuery())
      // A close during the read drops the forms: a late answer must not
      // repopulate a draft the card has already let go of.
      if (!useAgentsStore.getState().dialogOpen) return
      const next = createAgentDraft(answer)
      // The landing rule: the composer's current agent when the list holds it, and
      // otherwise the first agent — the fallback the card always had.
      const wanted = useAgentsStore.getState().current
      const chosen = next.entries.find((entry) => entry.id === wanted) ?? next.entries[0] ?? null
      useAgentsStore.setState({
        draft: next,
        creation: null,
        sectionKey: chosen ? chosen.id : null,
        readError: null,
      })
    } catch (exc) {
      // A failed read **hides nothing and changes nothing**: the card says so in
      // its one line, and the composer's dropdown keeps whatever it had. The
      // server's own sentence is used when it gave one; the card names the read it
      // failed at when it did not. A close during the read leaves no card to say
      // it to, so a late failure is dropped like a late answer.
      if (!useAgentsStore.getState().dialogOpen) return
      useAgentsStore
        .getState()
        .setReadError(
          exc instanceof EndpointRefusal
            ? describeRefusal(exc.body, tr('agents.readError', { status: exc.status }))
            : exc instanceof Error
              ? exc.message
              : String(exc),
        )
    } finally {
      useAgentsStore.getState().setReading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void runRead()
  }, [open, runRead])

  const entries = draft?.entries ?? []
  const selected = entries.find((entry) => entry.id === sectionKey) ?? null
  // The entry every control acts on: the form being typed while there is one, the
  // selected row otherwise. "Nothing selected" stays **two** states: creation mode
  // has this form for the band to speak about, a list that came back empty has
  // none.
  const subject = creation ?? selected
  // The row the question was asked for: found by the id it was asked about, so a
  // list that moved underneath cannot answer it against another row.
  const pendingEntry = entries.find((entry) => entry.id === pendingDelete?.id) ?? null

  // The one context every slot verdict reads, so the verbs cannot disagree about
  // the state they are rendered in.
  const context = {
    loaded: draft !== null,
    creating: creation !== null,
    saving: writes.saving,
    confirming: pendingDelete !== null,
  }
  const addSlot = addSlotFor(context)
  const deleteSlot = deleteSlotFor(subject, context)
  // The question is the one **asked** — what the list showed at the click — and
  // never a fresh reading of the row.
  const confirmation = {
    ...deleteConfirmationFor(pendingEntry, context),
    question: pendingDelete?.question ?? '',
  }

  const message = agentMessageFor({
    draft,
    entry: subject,
    saving: writes.saving,
    loading: reading,
    readError,
    refusal: writeRefusal,
  })

  return {
    loaded: draft !== null,
    reading,
    entries,
    sectionKey,
    creation,
    captionFor: tabCaptionFor,
    isBroken: (entry) => saveRefusalFor(draft, entry) !== null,
    addSlot,
    deleteSlot,
    confirmation,
    message,
    caps: draft?.caps ?? {},
    servers: models.data?.servers ?? [],
    sectionRef,
    actions: {
      // Add: the selection clears, the form empties through the rules' own shape,
      // focus lands on Label, and **nothing is written**. The list gains no row —
      // a new agent is not an entry until a save succeeds.
      add: () => {
        if (addSlot.disabled) return
        useAgentsStore.getState().startCreation()
        askFocus({ kind: 'section' })
      },
      // `Close` is the card's only exit and it asks nothing: a form is written as
      // it stops changing, so the only thing leaving could drop is a keystroke
      // still inside the debounce window — and the close flushes that first. A
      // pending delete is abandoned by the close, and dropping it **before** the
      // flush is what lets the flush write the form instead of being held back.
      close: () => {
        useAgentsStore.getState().dismissDelete()
        void autoSave.flush()
        useAgentsStore.getState().closeDialog()
      },
      // Select a row: that agent's form is shown, and the toolbar acts on it.
      // Clicking any row ends creation mode **by design** — nothing was written, so
      // nothing needs confirming. A pending delete is abandoned by the selection
      // moving: the destructive action never survives the row it was asked for
      // changing its mark.
      //
      // No flush here: every form the card holds is watched, so a keystroke in the
      // row being left behind is written by the same pause that would have written
      // it anyway. Flushing on the click would post a creation the click has just
      // thrown away.
      select: (entry) => {
        useAgentsStore.setState({
          creation: null,
          sectionKey: entry.id,
          pendingDelete: null,
        })
      },
      // A new agent's id follows its Label field until the user edits it by hand:
      // the slug is the rules module's, and an id typed here is judged by the same
      // one. `idEdited` is the creation form's provenance, so a manual correction
      // is never overwritten by a later Label change (the id names sessions; it is
      // a choice). A stored row's id is immutable, so its Label never moves it.
      editLabel: (key, label) => {
        const held = useAgentsStore.getState()
        const entry =
          key === CREATION_KEY
            ? held.creation
            : (draft?.entries.find((row) => row.id === key) ?? null)
        if (entry && idEditableFor(entry) && entry.idEdited !== true) {
          held.editEntry(key, { label, id: slugForDraft(draft, label) })
          return
        }
        held.editEntry(key, { label })
      },
      editId: (key, id) => useAgentsStore.getState().editEntry(key, { id, idEdited: true }),
      edit: (key, patch) => useAgentsStore.getState().editEntry(key, patch),
      // Delete: the toolbar's verb, asked by the click and answered by the pair
      // **beside it**. The offer and its refusal reason are the rules' answer for the
      // card's subject, so nothing here reads a flag or names an agent: `readonly`
      // and `deletable` are the whole vocabulary. The question naming the row is the
      // rules' too, captured as it is asked.
      askDelete: () => {
        if (deleteSlot.disabled || !subject) return
        useAgentsStore.getState().askDelete(subject.id, deleteQuestionFor(subject))
        // Focus lands on **Cancel** — the safe answer — so a keyboard user is told
        // what a pointer user reads in the tooltip. The pair is in the DOM by now,
        // because the verdict reads this same state.
        askFocus({ kind: 'testid', testid: 'agents-cancel-delete' })
      },
      // Cancel: hide the pair and change **nothing** else. Nothing was written, so
      // there is nothing to restore — the selection stays, the form stays, and
      // everything typed in it stays.
      cancelDelete: () => {
        useAgentsStore.getState().dismissDelete()
        // Focus returns to the Delete verb, the one control that asked, rather than
        // dropping to the page.
        askFocus({ kind: 'testid', testid: 'agents-delete' })
      },
      confirmDelete: async () => {
        if (confirmation.confirm?.disabled || !pendingEntry) return
        // The successor is read **before** the answer replaces the list, so the
        // card derives no order of its own.
        const successor = successorAfterDelete(entries, pendingEntry)
        useAgentsStore.getState().dismissDelete()
        const answer = await writes
          .submit({ route: 'agents/delete', body: { id: pendingEntry.id } })
          .catch(() => null)
        // A close during the delete drops the forms: a late answer must not
        // repopulate a draft the card has already let go of, nor ask for focus
        // on buttons that are no longer in the DOM.
        if (!useAgentsStore.getState().dialogOpen) return
        if (!answer) {
          // The reason is in the card's message line; focus goes back to the Delete
          // verb, which is still live for the row that was not deleted.
          askFocus({ kind: 'testid', testid: 'agents-delete' })
          return
        }
        // Like a save, the answer re-baselines the whole list without discarding
        // what the user typed in the agents this delete did not touch: `writtenId`
        // is null because no row here was written as a form. The draft read is the
        // one the user holds **now** — typing made while the delete was in flight
        // lives in it, and the snapshot taken before the request would eat it.
        const next = rebaselinedDraft(
          createAgentDraft(answer),
          useAgentsStore.getState().draft,
          null,
        )
        useAgentsStore.setState({
          draft: next,
          sectionKey: successor
            ? (next.entries.find((row) => row.id === successor.id)?.id ?? null)
            : null,
        })
        // The pair's buttons are gone from the DOM by the time a delete lands, so
        // focus is put back deliberately: the successor's row when the delete
        // succeeded, else the Delete verb, else (an empty list leaves that verb
        // inert) the footer's Close — never `<body>`.
        askFocus({ kind: 'successor', id: successor?.id ?? null })
      },
    },
  }
}
