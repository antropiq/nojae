// The Servers section's wiring: the verdicts are read from one context, and the
// components render the answers.
//
// One place builds the context, so the five controls cannot be shown under five
// different readings of the same moment. The band's message is built here too,
// because the band is the **dialog's** one message area and its priority order spans
// all three sections.

import { useQuery } from '@tanstack/react-query'

import { configQuery, healthQuery } from '../../../shared/api/queries'
import {
  connectionCaps,
  connectionServers,
  connectionUnassigned,
  modelsOf,
  selectedServerOf,
  serversQuery,
  useSettingsStore,
} from '../../../store/settings'
import type { HubKind } from '../../../store/hubs'
import type { ConnectionCaps, ConnectionServer } from '../../../shared/api/schema/config'
import {
  addRowSlotFor,
  addSlotFor,
  deleteConfirmationFor,
  deleteSlotFor,
  detailBodyFor,
  detailPageFor,
  detailTabsFor,
  draftKey,
  fetchSlotFor,
  listingRowsFor,
  messageFor,
  saveRefusalFor,
  slotContext,
  visibleDetailTabsFor,
  type BandMessage,
  type ModelDraft,
  type ServerDraft,
  type Slot,
} from '../../../shared/domain/connection-rules'
import { useConnectionWrites } from './use-connection-writes'
import { useHubSections, type HubSections } from './use-hub-sections'
import { useSettingsAutoSave } from './use-settings-auto-save'
import { useAgentsStore } from '../../../store/agents'
import { useWorkspaceStore } from '../../../store/workspace'

/** The list *Fetch models* answered for the row the form is editing. */
function fetchedIdsFor(draft: ServerDraft | null, filed: Record<string, string[]>): string[] {
  if (!draft) return []
  return filed[draftKey(draft)] ?? []
}

/** The refusal *Fetch models* answered for that row, or null when it listed it (or
 * was never asked). Keyed like the list: a server that could not be dialled is a fact
 * about that row, not about whatever row is on screen. */
function fetchedErrorFor(draft: ServerDraft | null, filed: Record<string, string>): string | null {
  if (!draft) return null
  return filed[draftKey(draft)] ?? null
}

/** Has this row ever been listed? The listing table distinguishes "nothing asked yet"
 * from "asked, and the server answered with no names" — the second is a fact worth
 * saying, the first is not. */
function hasFetchedListing(draft: ServerDraft | null, filed: Record<string, string[]>): boolean {
  if (!draft) return false
  return Object.prototype.hasOwnProperty.call(filed, draftKey(draft))
}

/** The listing table's one line of its own: the server **was** listed and answered
 * with nothing. Only the server page can show a listing, so only the server page can
 * be empty — and "nothing asked yet" is not a finding. */
function listingIsEmptyFor({
  serverDraft,
  modelDraft,
  listingInFlight,
  fetchedModelIds,
}: {
  serverDraft: ServerDraft | null
  modelDraft: ModelDraft | null
  listingInFlight: boolean
  fetchedModelIds: Record<string, string[]>
}): boolean {
  if (!serverDraft || modelDraft) return false
  if (listingInFlight) return false
  if (!hasFetchedListing(serverDraft, fetchedModelIds)) return false
  return fetchedIdsFor(serverDraft, fetchedModelIds).length === 0
}

export interface ServersSection {
  page: 'model' | 'server' | null
  servers: readonly ConnectionServer[]
  /** The stored row the selection names — the parent a model write addresses. */
  server: ConnectionServer | null
  serverDraft: ServerDraft | null
  modelDraft: ModelDraft | null
  caps: ConnectionCaps | null
  /** A read is replacing the tree. The rows on screen are the store's either way. */
  reading: boolean
  addSlot: Slot
  deleteSlot: Slot
  confirmation: ReturnType<typeof deleteConfirmationFor>
  fetchSlot: Slot
  tabs: ReturnType<typeof detailTabsFor>
  /** The tabs a keyboard tour may walk — the hidden ones are unreachable by a pointer
   * too, so an arrow key must not land the focus on one. */
  visibleTabs: ReturnType<typeof visibleDetailTabsFor>
  activeTab: string
  body: string
  rows: ReturnType<typeof listingRowsFor>
  rowSlotFor: (row: { name: string; added: boolean }) => Slot
  message: BandMessage
  hubSections: HubSections
  /** The band's one actionable verb. The Agents card is the Agents dialog's own
   * task, so this is only the seam: leaving this dialog is a close, and the close is
   * the verb that writes what was typed. */
  onRequestAgentModes: () => void
  actions: {
    add: () => void
    /** `Close` is the footer's only verb, and it writes nothing of its own — but it
     * does not *allow* a keystroke still inside the debounce window to be dropped, so
     * the owed write is made first, while the dialog still counts as open. */
    close: () => void
    /** Selecting a row replaces a form, so the gesture writes what it is about to
     * drop first. */
    selectServer: (id: number) => void
    selectModel: (id: number) => void
    askDelete: () => void
    cancelDelete: () => void
    confirmDelete: () => Promise<void>
    fetchModels: () => void
    addFromListing: (row: { name: string; added: boolean }) => Promise<void>
    tick: (kind: HubKind, id: string, on: boolean) => Promise<void>
    selectDetailTab: (id: string) => void
  }
}

export function useServersSection(): ServersSection {
  const read = useQuery(serversQuery())
  const config = useQuery(configQuery())
  // The boot-flags section's read, held here because the band is the dialog's one
  // message area: a section's failure has to reach the band, and the band is built
  // in this one place.
  const health = useQuery(healthQuery())

  const section = useSettingsStore((state) => state.section)
  const detailTab = useSettingsStore((state) => state.detailTab)
  const serverDraft = useSettingsStore((state) => state.serverDraft)
  const modelDraft = useSettingsStore((state) => state.modelDraft)
  const selectedServerId = useSettingsStore((state) => state.selectedServerId)
  const fetchedModelIds = useSettingsStore((state) => state.fetchedModelIds)
  const fetchedModelsErrors = useSettingsStore((state) => state.fetchedModelsErrors)
  const listingKey = useSettingsStore((state) => state.listingKey)
  const pendingDelete = useSettingsStore((state) => state.pendingDelete)
  const writeError = useSettingsStore((state) => state.writeError)

  const hubSections = useHubSections()
  // The declaration file's state is the workspace read's answer, adopted once per
  // boot and per move; the panel derives what it means.
  const mcpSettings = useWorkspaceStore((state) => state.mcpSettings)
  const writes = useConnectionWrites()
  const autoSave = useSettingsAutoSave(writes)

  const servers = connectionServers()
  const caps = connectionCaps()
  const unassigned = connectionUnassigned()
  const server = selectedServerOf(servers, selectedServerId)

  const page = modelDraft ? 'model' : serverDraft ? 'server' : null
  const listingInFlight =
    page === 'server' &&
    listingKey !== null &&
    serverDraft !== null &&
    listingKey === draftKey(serverDraft)

  // `loaded` answers only "has a read ever answered?": the rows on screen are the
  // store's, and a read in flight does not make that untrue. `reading` is the
  // separate reason a verb is inert while the tree is being replaced.
  const context = slotContext({
    loaded: read.data !== undefined || servers.length > 0,
    reading: read.isFetching,
    saving: writes.saving,
    listing: listingInFlight,
    confirming: pendingDelete !== null,
    question: pendingDelete?.question ?? '',
    page,
    serverSaved: serverDraft?.id != null,
    urlFilled: !!serverDraft?.url.trim(),
    rowSaved: page === 'model' ? modelDraft?.id != null : serverDraft?.id != null,
  })

  const addSlot = addSlotFor(context)
  const deleteSlot = deleteSlotFor(context)
  const confirmation = deleteConfirmationFor(context)
  const fetchSlot = fetchSlotFor(context)

  const tabs = detailTabsFor(page)
  const activeTab = detailPageFor(page, detailTab)
  const body = detailBodyFor(page, activeTab)

  const refusal = saveRefusalFor({
    page,
    draft: (modelDraft ?? serverDraft) as ServerDraft | ModelDraft | null,
    caps,
  })

  const rows = listingRowsFor(fetchedIdsFor(serverDraft, fetchedModelIds), server)

  const message = messageFor({
    section,
    page,
    saving: writes.saving,
    listing: listingInFlight,
    // A failed config read is an answer about the store too: the route refuses an
    // unusable one with 422 and its own sentence naming the path, and that sentence
    // is the store-level state — the same reading the app bar's line uses. The
    // dialog adds no words of its own to it.
    storeState:
      config.data?.store ??
      (config.error ? { usable: false, sentence: config.error.message } : null),
    serversError: read.error ? read.error.message : null,
    settingsError: writeError,
    fetchError: page === 'server' ? fetchedErrorFor(serverDraft, fetchedModelsErrors) : null,
    deleteConsequence: pendingDelete?.consequence ?? null,
    listingEmpty: listingIsEmptyFor({
      serverDraft,
      modelDraft,
      listingInFlight,
      fetchedModelIds,
    }),
    refusal,
    // The catalogue's own count, and only once the read has answered: "no model is
    // configured" is a finding about a store that **did** answer.
    ...(config.data ? { modelCount: config.data.models.length } : {}),
    unassigned,
    bootError: health.error ? health.error.message : null,
    mcpInstalled: hubSections.mcp.installed,
    mcpError: hubSections.mcp.error,
    mcpExternalsError: hubSections.mcp.fileError,
    mcpLoading: hubSections.mcp.loading,
    // The declaration file's state, from the workspace read: absence and damage are
    // two facts, and only a row that is not app-owned is the user's.
    mcpFileState: mcpSettings?.state ?? null,
    mcpHasUserRows: hubSections.mcp.rows.some((row) => !row.appOwned),
    lspInstalled: hubSections.lsp.installed,
    lspError: hubSections.lsp.error,
    lspServersError: hubSections.lsp.fileError,
    lspLoading: hubSections.lsp.loading,
    lspEmpty: hubSections.lsp.installed === true && hubSections.lsp.rows.length === 0,
  })

  const settings = () => useSettingsStore.getState()

  return {
    page,
    servers,
    server,
    serverDraft,
    modelDraft,
    caps,
    reading: read.isFetching,
    addSlot,
    deleteSlot,
    confirmation,
    fetchSlot,
    tabs,
    visibleTabs: visibleDetailTabsFor(page),
    activeTab,
    body,
    rows,
    rowSlotFor: (row) => addRowSlotFor({ added: row.added, context }),
    message,
    hubSections,
    // The band's one actionable verb: the cross-store line asks for a model to be
    // assigned, and the place that happens is the Agents dialog. Leaving this dialog
    // is a close — the verb that writes what was typed — and the card opens on the
    // agent the composer is answering as. The close writes the form first, and a
    // pending delete is dropped before the flush so it cannot hold the write back.
    onRequestAgentModes: () => {
      settings().dismissDelete()
      void autoSave.flush()
      settings().closeDialog()
      useAgentsStore.getState().openDialog()
    },
    actions: {
      add: () => {
        if (addSlot.disabled) return
        // A gesture that **replaces a form** writes it first: a click on another row
        // half a second after a keystroke must not leave that keystroke in the form
        // that is being thrown away.
        void autoSave.flush()
        if (page === 'model') settings().addModelRow()
        else settings().addServerRow()
      },
      close: () => {
        // A pending delete is abandoned by the close, and dropping it **before** the
        // flush is what lets the flush write the form instead of being held back.
        settings().dismissDelete()
        void autoSave.flush()
        settings().closeDialog()
      },
      selectServer: (id) => {
        void autoSave.flush()
        settings().selectServer(id)
      },
      selectModel: (id) => {
        void autoSave.flush()
        settings().selectModel(id)
      },
      askDelete: () => {
        if (deleteSlot.disabled) return
        settings().askDelete(page === 'model' ? 'model' : 'server')
      },
      cancelDelete: () => settings().dismissDelete(),
      confirmDelete: async () => {
        if (confirmation.confirm?.disabled) return
        const subject = settings().pendingDelete
        if (!subject) return
        await writes
          .submit({
            route: subject.kind === 'server' ? 'servers/delete' : 'models/delete',
            body: { id: subject.id },
          })
          .catch(() => undefined)
        settings().dismissDelete()
      },
      fetchModels: () => {
        if (fetchSlot.disabled) return
        void settings().fetchServerModels()
      },
      // The listing's `+`: **a write**, not a pre-fill. One click posts the name, the
      // parent's id and nothing else — the six samplers stay null columns, so the
      // model runs on the endpoint's own defaults until someone edits them. The write
      // answers the whole tree, so no merge is needed: expand the parent, select the
      // new model, ask for its row to be focused, and open its Settings page, where
      // the name field already holds the name just added.
      addFromListing: async (row) => {
        if (addRowSlotFor({ added: row.added, context }).disabled) return
        const parent = selectedServerOf(connectionServers(), settings().selectedServerId)
        if (!parent) return
        await writes
          .submit({
            route: 'models/add',
            body: { name: row.name, serverId: parent.id },
            addressed: { kind: 'model', name: row.name, id: null },
          })
          .catch(() => undefined)
        const added = modelsOf(selectedServerOf(connectionServers(), parent.id)).find(
          (model) => model.name.trim() === row.name.trim(),
        )
        if (!added) return
        if (!settings().expandedServers.includes(parent.id)) {
          settings().toggleServerExpanded(parent.id)
        }
        settings().selectModel(added.id)
        settings().setDetailTab('settings')
        useSettingsStore.setState({ focusTreeRowId: added.id })
      },
      tick: (kind, id, on) => autoSave.tick(kind, id, on),
      selectDetailTab: (id) => settings().setDetailTab(id === 'prompt' ? 'prompt' : 'settings'),
    },
  }
}
