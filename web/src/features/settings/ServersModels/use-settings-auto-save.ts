// The auto-save: a form is written when it **stops changing**, so the dialog needs
// no `Save`.
//
// The draft is the record of what is typed and the store's rows are the record of
// what is written, and a write is owed whenever the two disagree
// (`settingsAutoSaveTarget`). A form the store would refuse is **not** written: the
// reason goes to the band as it always did, and the next keystroke that completes the
// form is what gets posted. Nothing here decides *which* row a write addresses — the
// target answer does, so the server a model is being added under can never be
// skipped.
//
// The debounce is the only timer, and the flush is the only way a gesture that
// replaces a form (moving the selection, `Close`) writes what it is about to drop
// first — so a click that lands half a second after a keystroke still writes the
// keystroke.
//
// A hub tick is a different shape of the same promise: the tick *is* the whole
// decision, so it is written as it is made, with no debounce. Two passes at most
// cover a tick made while the first write was in flight, which is the only way a fast
// double-tick cannot end with the file saying something else than the screen.

import { useCallback, useEffect, useRef } from 'react'

import { queryClient } from '../../../app/query-client'
import { EndpointRefusal } from '../../../shared/api/client'
import { queryKeys } from '../../../shared/api/keys'
import type { LspPayload, McpPayload } from '../../../shared/api/schema/hubs'
import {
  AUTOSAVE_DELAY_MS,
  hubSelectionDiffers,
  modelWritePayload,
  saveRefusalFor,
  settingsAutoSaveTarget,
  type ModelDraft,
  type ServerDraft,
} from '../../../shared/domain/connection-rules'
import type { ConnectionWrite, ConnectionWrites } from './use-connection-writes'
import { connectionCaps, connectionServers, useSettingsStore } from '../../../store/settings'
import { useHubStore, type HubKind } from '../../../store/hubs'
import { useWorkspaceStore } from '../../../store/workspace'

/** The write one draft owes. A model write never carries the credential: that is a
 * server column, and a model body that grew one would be a second, unmanaged copy of
 * a secret. */
function writeFor(
  target: 'server' | 'model',
  draft: ServerDraft | ModelDraft,
  serverId: number | null,
): ConnectionWrite {
  if (target === 'server') {
    const server = draft as ServerDraft
    const isNew = server.id === null
    const body: Record<string, unknown> = {
      name: server.name,
      url: server.url,
      apiKey: server.apiKey,
    }
    if (!isNew) body.id = server.id
    return {
      route: isNew ? 'servers/add' : 'servers/save',
      body,
      addressed: { kind: 'server', name: server.name, id: server.id },
    }
  }
  const model = draft as ModelDraft
  const isNew = model.id === null
  // The model's own columns come from the rules module, so the write body and the
  // dirty comparison cannot drift apart.
  const body: Record<string, unknown> = { ...modelWritePayload(model) }
  // A model is never moved between servers: that would silently re-point every agent
  // running on it, and there is no route that asks for it.
  if (isNew) body.serverId = serverId
  else body.id = model.id
  return {
    route: isNew ? 'models/add' : 'models/save',
    body,
    // A new model names the server it is added under, so the answer's lookup finds
    // it there instead of adopting another server's row of the same name.
    addressed: { kind: 'model', name: model.name, id: model.id, serverId: isNew ? serverId : null },
  }
}

/** The ids the two hub sections' switches hold — the workspace's activation, which
 * is a different set from the conversation's allowlist and is the only one written. */
function activatedIds(kind: HubKind): string[] {
  const settings = useSettingsStore.getState()
  return kind === 'mcp' ? settings.mcpActivated : settings.lspActivated
}

/** The rows the declaration read answered, with the `active` flags it carries — the
 * baseline a tick is compared against. They are the cache entry the dialog renders,
 * so the comparison and the screen cannot disagree. */
function declaredRows(kind: HubKind) {
  const folder = useWorkspaceStore.getState().workspace
  if (kind === 'mcp') {
    return queryClient.getQueryData<McpPayload>(queryKeys.mcp(folder))?.connectors ?? []
  }
  return queryClient.getQueryData<LspPayload>(queryKeys.lsp(folder))?.servers ?? []
}

export interface AutoSave {
  /** Drop the debounce and make every owed write now. */
  flush: () => Promise<void>
  /** One hub tick, written on the spot. */
  tick: (kind: HubKind, id: string, on: boolean) => Promise<void>
}

export function useSettingsAutoSave(writes: ConnectionWrites): AutoSave {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // One write per shape of the form. A write the store answered without taking the
  // bytes it was sent (a row it would not create, so the draft is never re-baselined)
  // must not be posted again on the next tick — that would be a loop. Any further
  // keystroke changes the shape and is owed a write again. A write that never reached
  // the store is owed again, so the next pause posts it rather than `Close` dropping it.
  const lastPosted = useRef<string | null>(null)
  const queued = useRef<Record<HubKind, boolean>>({ mcp: false, lsp: false })
  // The write's in-flight answer and its submit are read at the moment of the write,
  // not from the render that scheduled the timer.
  const live = useRef(writes)
  useEffect(() => {
    live.current = writes
  })

  const autoSaveNow = useCallback((): Promise<void> | null => {
    const current = useSettingsStore.getState()
    // Closed, a write already in flight, or a delete awaiting its answer: in all three
    // the store is not free to be told about this row **right now**, and a delete that
    // vanished because of a keystroke nobody confirmed is a question that was answered
    // by the wrong hand. None of it is lost: the effect below re-schedules once the
    // blocker clears.
    if (!current.open || live.current.saving || current.pendingDelete) return null
    const caps = connectionCaps()
    const target = settingsAutoSaveTarget({
      servers: connectionServers(),
      serverDraft: current.serverDraft,
      modelDraft: current.modelDraft,
      caps,
    })
    if (!target) return null
    const draft = target === 'model' ? current.modelDraft : current.serverDraft
    if (!draft) return null
    if (saveRefusalFor({ page: target, draft, caps })) return null
    const shape = `${target}|${JSON.stringify(draft)}`
    if (shape === lastPosted.current) return null
    return live.current
      .submit(writeFor(target, draft, current.selectedServerId))
      .then(() => {
        lastPosted.current = shape
      })
      .catch((exc: unknown) => {
        // The store answered without taking the bytes: the shape is not owed again —
        // the band says the sentence, and the next keystroke earns a write. A failure
        // that never reached the store leaves the write owed for the next pause.
        if (exc instanceof EndpointRefusal) lastPosted.current = shape
      })
  }, [])

  const schedule = useCallback((): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void autoSaveNow()
    }, AUTOSAVE_DELAY_MS)
  }, [autoSaveNow])

  // The two hub sections' ticks, under the same verb as their old `Save`: the tick is
  // stored, then stored again to the declaration file.
  const writeHub = useCallback(async (kind: HubKind): Promise<void> => {
    // A hub read in flight answers by re-deriving the ticks from the declaration, so
    // a write of what is on screen now would be a race the read wins.
    if (!useSettingsStore.getState().open) return
    // Asked again while a write is in flight: remember the asking and go round once
    // that write has answered, so a tick made mid-write is stored rather than lost.
    // Asking is never queued twice — one more pass covers every tick made since the
    // pass that is running started. The busy flag lives on the store, not a ref here,
    // because the seeding effect in `useHubSections` must see it: a read answering
    // mid-write would otherwise re-derive the queued tick away before this loop's
    // next pass reads it.
    if (useSettingsStore.getState().hubWriting[kind]) {
      queued.current[kind] = true
      return
    }
    useSettingsStore.getState().setHubWriting(kind, true)
    try {
      do {
        queued.current[kind] = false
        if (!hubSelectionDiffers(activatedIds(kind), declaredRows(kind))) break
        const written = await useHubStore.getState().activate(kind, activatedIds(kind))
        // The write did not land: the declaration is unchanged, so the ticks go back
        // to what it says rather than lingering on a switch the file never took.
        if (written === null) {
          useSettingsStore.getState().seedActivated(kind, declaredRows(kind))
        }
        // Another pass reads the ticks again, and a dialog that closed while the pass
        // above was in flight has already dropped them: writing an empty set there
        // would clear the declaration the close said nothing about.
      } while (queued.current[kind] && useSettingsStore.getState().open)
    } finally {
      useSettingsStore.getState().setHubWriting(kind, false)
    }
  }, [])

  const flush = useCallback((): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const tasks: Promise<unknown>[] = []
    if (hubSelectionDiffers(activatedIds('mcp'), declaredRows('mcp'))) tasks.push(writeHub('mcp'))
    if (hubSelectionDiffers(activatedIds('lsp'), declaredRows('lsp'))) tasks.push(writeHub('lsp'))
    const form = autoSaveNow()
    if (form) tasks.push(form)
    return Promise.all(tasks).then(() => undefined)
  }, [autoSaveNow, writeHub])

  // The two forms, whatever page is drawn: both pages are one draft, and a keystroke
  // on the page that is hidden is still a keystroke.
  const serverDraft = useSettingsStore((current) => current.serverDraft)
  const modelDraft = useSettingsStore((current) => current.modelDraft)
  useEffect(() => {
    schedule()
  }, [serverDraft, modelDraft, schedule])

  // A write that was owed but **blocked** — a connection write still in flight, or a
  // delete that had to be answered first — is owed no less once the blocker clears, so
  // clearing it re-runs the schedule. Without this, a keystroke whose debounce fell
  // inside an earlier write's window would never be written at all.
  const inFlight = writes.saving
  const confirming = useSettingsStore((current) => current.pendingDelete !== null)
  useEffect(() => {
    if (inFlight || confirming) return
    schedule()
  }, [inFlight, confirming, schedule])

  // Leave-nothing-behind: a card torn down rather than closed (a tab swap, a hot
  // reload) is the same gesture that must not lose a keystroke, so the owed write is
  // made before the watches that make it go away.
  useEffect(() => {
    return () => {
      void flush()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [flush])

  return {
    flush,
    tick: async (kind, id, on) => {
      useSettingsStore.getState().toggleActivated(kind, id, on)
      await writeHub(kind)
    },
  }
}
