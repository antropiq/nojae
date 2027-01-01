// The Settings dialog's Servers section: the install's servers and models, the two
// forms that edit them, and the state that decides what a verb may do.
//
// **The rows are server state.** They live in the Query cache under
// `queryKeys.servers()` — an *installation-scoped* key, so a tab moving to another
// folder neither re-reads them nor leaves them stale. What this slice holds is the
// other half: which row the dialog is looking at, the two copies of it the form
// edits, the fetched listings, and the one delete question waiting to be answered.
//
// The baseline for "has anything changed?" is always the cache entry — the store's
// answer, adopted wholesale by every read and every write — never what was typed.
// That is what makes the auto-save self-clearing: a write re-baselines, so the same
// bytes are never posted twice.
//
// The writes are Query mutations (`features/settings/ServersModels/use-connection-writes.ts`):
// sent once, never retried, each one invalidating the install-scoped reads it made
// untrue. That invalidation — not a manual reload — is what keeps the composer's
// dropdown and the occupancy badge live the moment a server or a model changes.
//
// The hub sections' **activation** is the workspace's declaration write and lives in
// `store/hubs.ts`; the WorkBench's hub toggles are the conversation's allowlist and
// are never persisted. The two never meet here.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import { apiGet, parseResponse } from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import {
  connectionPayload,
  modelListingPayload,
  type ConnectionCaps,
  type ConnectionModel,
  type ConnectionPayload,
  type ConnectionServer,
  type ConnectionUnassigned,
  type ModelListingPayload,
} from '../shared/api/schema/config'
import type { QueryDeclaration } from '../shared/api/queries'
import {
  deleteAsks,
  draftKey,
  modelRowDraft,
  sameField,
  serverRowDraft,
  type ModelDraft,
  type ServerDraft,
} from '../shared/domain/connection-rules'

/** The section the band speaks for. It is the dialog's own state (a strip nothing
 * deep-links), so the slice holds it rather than the component: the band is one
 * message area, and one section's failure must not be printed while another is on
 * screen. `boot` lists the flags this run was started with, which are the only
 * settings a restart is needed for; `language` is the app's language choice. */
export type SettingsSection = 'servers' | 'mcp' | 'lsp' | 'boot' | 'language'

/** The row a delete question was asked about, and the two sentences it was asked
 * with: the short question the toolbar holds beside its answers, and the band's —
 * what the delete takes with it, which is too long for a toolbar. */
export interface PendingDelete {
  kind: 'server' | 'model'
  id: number
  question: string
  consequence: string | null
}

export interface SettingsState {
  /** The dialog is up. It is the slice's, not the component's, because the auto-save
   * has to know whether a keystroke still belongs to a form on screen. */
  open: boolean
  section: SettingsSection
  /** The detail column's tab, as asked. It is *read* through `detailPageFor`, which
   * falls back to Settings for a server. */
  detailTab: 'settings' | 'prompt'

  selectedServerId: number | null
  selectedModelId: number | null
  serverDraft: ServerDraft | null
  modelDraft: ModelDraft | null
  expandedServers: number[]

  /** The listings *Fetch models* answered, filed per endpoint (see `draftKey`). */
  fetchedModelIds: Record<string, string[]>
  fetchedModelsErrors: Record<string, string>
  /** The key of the listing in flight, or null. */
  listingKey: string | null

  pendingDelete: PendingDelete | null
  /** A model added from the listing asks for its tree row to take the focus. */
  focusTreeRowId: number | null
  /** The ids the two hub sections' switches hold, seeded from the declaration. */
  mcpActivated: string[]
  lspActivated: string[]
  /** An activation write is in flight for this kind. The ticks the store holds are
   * not in the declaration yet, so a read answering must not re-derive them away —
   * the write loop is still owed them. */
  hubWriting: Record<'mcp' | 'lsp', boolean>
  /** The one sentence a refused write left behind. A read's failure is not here: it
   * is the query's own error, and the two are different facts. */
  writeError: string | null

  setWriteError: (sentence: string | null) => void
  /** Re-derive one section's ticks from the declaration the read answered. */
  seedActivated: (kind: 'mcp' | 'lsp', rows: readonly { id: string; active: boolean }[]) => void
  toggleActivated: (kind: 'mcp' | 'lsp', id: string, on: boolean) => void
  setHubWriting: (kind: 'mcp' | 'lsp', writing: boolean) => void
  openDialog: () => void
  /** Leaving writes nothing of its own — the auto-save has written everything by the
   * time `Close` is clicked — but it drops the copies and the pending question. */
  closeDialog: () => void
  setSection: (section: SettingsSection) => void
  setDetailTab: (tab: 'settings' | 'prompt') => void

  selectServer: (id: number | null) => void
  selectModel: (id: number | null) => void
  addServerRow: () => void
  addModelRow: () => void
  toggleServerExpanded: (id: number) => void
  /** The two forms, whichever page is drawn: both pages are one draft, so a
   * keystroke on the page that is hidden is still a keystroke. */
  editServerDraft: (patch: Partial<ServerDraft>) => void
  editModelDraft: (patch: Partial<ModelDraft>) => void

  askDelete: (kind: 'server' | 'model') => void
  dismissDelete: () => void
  /** Drop the two forms without touching the store. */
  resetForms: () => void

  /** The listing of one endpoint, through Query, so the transport-only retry is the
   * QueryClient's and a refusal is an answer rather than a gap. */
  fetchServerModels: () => Promise<void>
  /** Forget a row's listing and error: they are facts about an endpoint, and SQLite
   * reuses a freed id. */
  dropServerCaches: (id: number | null, what?: { listing?: boolean; errors?: boolean }) => void
  /** Point the forms at the row a write stored, without re-filling them. `expectedId`
   * is the id the write addressed: a draft that is not the one that was posted (a
   * re-open, a re-selection) owns nothing here. */
  adoptDraft: (
    kind: 'server' | 'model',
    saved: ConnectionServer | ConnectionModel,
    posted: Record<string, unknown>,
    expectedId: number | null,
  ) => void
  /** A read or a write's answer re-adopts the tree; a row that stopped existing
   * cannot stay selected. */
  adoptServers: (body: ConnectionPayload) => void
}

// -- the reads ---------------------------------------------------------------

/** `GET /api/servers` — the Servers section's whole payload, and the answer shape of
 * all six writes. One key, one fetcher, so the dialog and a write's invalidation
 * cannot spell it differently. */
export function serversQuery(): QueryDeclaration<ConnectionPayload> {
  return {
    queryKey: queryKeys.servers(),
    queryFn: async () => parseResponse(connectionPayload, await apiGet('/api/servers')),
  }
}

/** `GET /api/models?serverUrl=…` — the live listing of one endpoint. It is asked for
 * by a button, about a URL that may have just been retyped, so the key carries the
 * endpoint rather than the row's id alone. The API key travels in the
 * `nojae-model-api-key` header, not in the query string, so it never lands in a
 * log or the browser's history. */
export function modelListingQuery(
  serverUrl: string,
  apiKey: string,
): QueryDeclaration<ModelListingPayload> {
  return {
    queryKey: queryKeys.models(serverUrl, apiKey),
    queryFn: async () => {
      const params = new URLSearchParams({ serverUrl })
      const headers: Record<string, string> = {}
      if (apiKey) headers['nojae-model-api-key'] = apiKey
      return parseResponse(
        modelListingPayload,
        await apiGet(`/api/models?${params}`, { headers }),
      )
    },
  }
}

/** The tree the dialog renders — the cache entry, verbatim, or the empty tree while
 * nothing has answered. */
export function connectionServers(): ConnectionServer[] {
  return queryClient.getQueryData<ConnectionPayload>(queryKeys.servers())?.servers ?? []
}

/** The caps the form's bounds and the server's refusal are both read from. */
export function connectionCaps(): ConnectionCaps | null {
  return queryClient.getQueryData<ConnectionPayload>(queryKeys.servers())?.caps ?? null
}

/** The one cross-store count the band's actionable line reads. */
export function connectionUnassigned(): ConnectionUnassigned | null {
  return queryClient.getQueryData<ConnectionPayload>(queryKeys.servers())?.unassigned ?? null
}

/** The server the selection names, read off the tree rather than the draft: the
 * draft holds what is *typed* and the comparison is against what is *stored*. */
export function selectedServerOf(
  servers: readonly ConnectionServer[],
  id: number | null,
): ConnectionServer | null {
  return servers.find((server) => server.id === id) ?? null
}

export function modelsOf(server: ConnectionServer | null): ConnectionModel[] {
  return server?.models ?? []
}

// -- the caches' hygiene -----------------------------------------------------

// The listing and error caches are facts about an endpoint, not about an id the
// store can reuse. These two helpers make a stale entry impossible: one forgets
// every entry for a row, the other drops entries whose row no longer exists.

function isCacheKeyFor(key: string, id: number): boolean {
  return key === String(id) || key.startsWith(`${id}|`)
}

function withoutKey<T>(cache: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = cache
  return rest
}

function keptEntries<T>(
  cache: Record<string, T>,
  keep: (key: string) => boolean,
): Record<string, T> {
  return Object.fromEntries(Object.entries(cache).filter(([key]) => keep(key)))
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  open: false,
  section: 'servers',
  detailTab: 'settings',

  selectedServerId: null,
  selectedModelId: null,
  serverDraft: null,
  modelDraft: null,
  expandedServers: [],

  fetchedModelIds: {},
  fetchedModelsErrors: {},
  listingKey: null,

  pendingDelete: null,
  focusTreeRowId: null,
  writeError: null,
  mcpActivated: [],
  lspActivated: [],
  hubWriting: { mcp: false, lsp: false },

  setWriteError: (writeError) => set({ writeError }),

  // The hub sections' ticks, seeded from the declaration the read answered and
  // written the moment they are made. They are the **workspace's activation** — the
  // declaration file's `enable` flag — and never the conversation's allowlist, which
  // is `store/hubs.ts`'s and is not persisted.
  seedActivated: (kind, rows) =>
    set(
      kind === 'mcp'
        ? { mcpActivated: rows.filter((row) => row.active).map((row) => row.id) }
        : { lspActivated: rows.filter((row) => row.active).map((row) => row.id) },
    ),

  toggleActivated: (kind, id, on) => {
    const held = kind === 'mcp' ? get().mcpActivated : get().lspActivated
    const next = on ? [...new Set([...held, id])] : held.filter((entry) => entry !== id)
    set(kind === 'mcp' ? { mcpActivated: next } : { lspActivated: next })
  },

  setHubWriting: (kind, writing) =>
    set((state) => ({ hubWriting: { ...state.hubWriting, [kind]: writing } })),

  // Opening the dialog *is* a read of the store: the Servers section's whole payload
  // is `/api/servers`. A read already in flight is joined by the query itself rather
  // than asked a second time. The two hub sections are read by the dialog's own hook
  // (`useHubSections`), which holds the boot-read guard those workspace-scoped reads
  // need — so nothing is fetched from here for them.
  openDialog: () => {
    set({ open: true })
    // The rejection is the query's own to report: the section renders `read.error`
    // in its band, and an unhandled one here would be a second, louder copy of the
    // same fact.
    void queryClient.fetchQuery(serversQuery()).catch(() => undefined)
  },

  closeDialog: () => {
    set({
      open: false,
      // A refusal belongs to the visit it was made in: the bytes are in the store or
      // they are not, and the next open reads them from there.
      writeError: null,
      // The hub ticks are the two forms the same reasoning covers; each section's
      // read re-derives them from the declaration's `active` flags on the next open.
      mcpActivated: [],
      lspActivated: [],
      // A delete that was asked but never answered dies with the dialog: the pair is
      // absent from the DOM when it is closed, so a pending question must not survive
      // to be answered against a state it was not asked in.
      pendingDelete: null,
      // The **in-memory forms go with the close**, so a re-open reads the store
      // afresh rather than resuming a draft the store has already been told about.
      selectedServerId: null,
      selectedModelId: null,
      serverDraft: null,
      modelDraft: null,
    })
  },

  /** A write that landed while the dialog was **closed** — a flush racing a close —
   * must not leave a selection and two forms standing for a dialog that is not on
   * screen: the bytes are in the store, and the next open reads them from there. */
  resetForms: () =>
    set({
      selectedServerId: null,
      selectedModelId: null,
      serverDraft: null,
      modelDraft: null,
    }),

  setSection: (section) => set({ section }),
  setDetailTab: (detailTab) => set({ detailTab: detailTab === 'prompt' ? 'prompt' : 'settings' }),

  // Selecting a row is what puts its copy in the right-hand column. The copy is
  // deliberate: typing in a field must not change what the store holds, and the store
  // is told about it in its own time.
  selectServer: (id) => {
    // A pending question was asked about the row that was selected then; moving the
    // selection abandons it rather than letting the answer name one row and delete
    // another.
    const server = selectedServerOf(connectionServers(), id)
    set({
      pendingDelete: null,
      selectedServerId: id,
      selectedModelId: null,
      modelDraft: null,
      serverDraft: server ? serverRowDraft(server) : null,
    })
  },

  // Selecting a model selects its **server** too: the detail column shows the model,
  // the tree highlights the parent it belongs to, and a model row clicked straight out
  // of the tree is still editable. The detail tab is *not* reset here: a model clicked
  // while the strip is on `System prompt` opens on `System prompt`.
  selectModel: (id) => {
    const servers = connectionServers()
    const parent = servers.find((server) => server.models.some((model) => model.id === id)) ?? null
    const model = parent?.models.find((entry) => entry.id === id) ?? null
    const movesServer = parent !== null && parent.id !== get().selectedServerId
    set({
      pendingDelete: null,
      selectedModelId: id,
      modelDraft: model ? modelRowDraft(model) : null,
      ...(movesServer
        ? { selectedServerId: parent?.id ?? null, serverDraft: serverRowDraft(parent) }
        : {}),
    })
  },

  // A new row: the same draft shape, with no id, so the form and the write are one
  // code path and the difference is only which route it posts to.
  addServerRow: () =>
    set({
      selectedServerId: null,
      selectedModelId: null,
      modelDraft: null,
      serverDraft: serverRowDraft(null),
    }),

  addModelRow: () => set({ selectedModelId: null, modelDraft: modelRowDraft(null) }),

  toggleServerExpanded: (id) => {
    const opened = new Set(get().expandedServers)
    if (opened.has(id)) opened.delete(id)
    else opened.add(id)
    set({ expandedServers: [...opened] })
  },

  editServerDraft: (patch) => {
    const draft = get().serverDraft
    if (draft) set({ serverDraft: { ...draft, ...patch } })
  },

  editModelDraft: (patch) => {
    const draft = get().modelDraft
    if (draft) set({ modelDraft: { ...draft, ...patch } })
  },

  // The inline delete confirmation. Asking captures the subject **now**, with the two
  // sentences it is asked with: the question beside the verbs, and what the delete
  // takes with it for the band. A later selection change must neither re-aim the
  // answer nor leave a stale question on screen.
  askDelete: (kind) => {
    const state = get()
    const parent = selectedServerOf(connectionServers(), state.selectedServerId)
    if (kind === 'server') {
      if (state.serverDraft?.id == null || !parent) return
      const asks = deleteAsks({ kind, name: parent.name, models: parent.models.length })
      set({ pendingDelete: { kind, id: parent.id, ...asks } })
      return
    }
    const model = modelsOf(parent).find((entry) => entry.id === state.selectedModelId) ?? null
    if (state.modelDraft?.id == null || !model) return
    const asks = deleteAsks({ kind, name: model.name })
    set({ pendingDelete: { kind, id: model.id, ...asks } })
  },

  dismissDelete: () => set({ pendingDelete: null }),

  // *Fetch models* dials the URL and key in the draft, so a server whose address was
  // just corrected is listed from what is typed. The previous answer is **not**
  // blanked on the way out: a table that collapsed to nothing for a second and then
  // re-grew is the exact reflow the layout exists to prevent. An empty answer is
  // still an answer, so it does replace the rows once it lands.
  fetchServerModels: async () => {
    const draft = get().serverDraft
    if (!draft || draft.id === null) return
    const url = draft.url.trim()
    const key = draft.apiKey.trim()
    const cacheKey = draftKey(draft)
    // An earlier failure of this row is forgotten the moment it is asked again.
    set({ fetchedModelsErrors: withoutKey(get().fetchedModelsErrors, cacheKey) })
    if (!url) {
      set({ fetchedModelIds: { ...get().fetchedModelIds, [cacheKey]: [] } })
      return
    }
    if (get().listingKey === cacheKey) return
    set({ listingKey: cacheKey })
    try {
      const body = await queryClient.fetchQuery(modelListingQuery(url, key))
      set({
        fetchedModelIds: { ...get().fetchedModelIds, [cacheKey]: body.models },
        fetchedModelsErrors: withoutKey(get().fetchedModelsErrors, cacheKey),
      })
    } catch (exc) {
      // The route's sentence for a refusal, the client's for a dead link: both are
      // already the words the band shows.
      set({
        fetchedModelsErrors: {
          ...get().fetchedModelsErrors,
          [cacheKey]: exc instanceof Error ? exc.message : String(exc),
        },
      })
    } finally {
      set({ listingKey: null })
    }
  },

  dropServerCaches: (id, what = {}) => {
    if (id === null || id === undefined) return
    const keep = (key: string) => !isCacheKeyFor(key, id)
    const patch: Partial<SettingsState> = {}
    if (what.listing !== false) patch.fetchedModelIds = keptEntries(get().fetchedModelIds, keep)
    if (what.errors !== false)
      patch.fetchedModelsErrors = keptEntries(get().fetchedModelsErrors, keep)
    set(patch)
  },

  // A draft, re-baselined on the row the store answered with. It takes the row's id —
  // which is what turns the next keystroke into an update of *this* row rather than a
  // second add of it — and, field by field, the store's own value wherever the form
  // still holds what was posted (so a name the store stripped shows stripped, and a
  // sampler it normalised reads as its answer). A field that has moved on since the
  // POST holds typing that no write carried yet, so it is left exactly as typed: a
  // write must never eat a character typed while it was in flight.
  adoptDraft: (kind, saved, posted, expectedId) => {
    const held = kind === 'model' ? get().modelDraft : get().serverDraft
    if (!held || held.id !== expectedId) return
    const next = { ...held } as Record<string, unknown>
    for (const [field, value] of Object.entries(posted)) {
      if (field in next && sameField(next[field], value)) {
        const stored = (saved as Record<string, unknown>)[field]
        next[field] = stored === undefined || stored === null ? next[field] : stored
      }
    }
    next.id = saved.id
    if (kind === 'model')
      set({ modelDraft: next as unknown as ModelDraft, selectedModelId: saved.id })
    else set({ serverDraft: next as unknown as ServerDraft, selectedServerId: saved.id })
  },

  // The read's whole answer, adopted wholesale. Every write answers the same shape,
  // so the dialog re-baselines on the server's rows instead of splicing the one it
  // sent — which is also what makes a cascade (deleting a server takes its models)
  // visible without the client knowing the rule.
  adoptServers: (body) => {
    const state = get()
    // A listing/error for a row the store no longer has is dead data, and SQLite
    // reuses a freed id: drop it before a new row can inherit it.
    const present = new Set(body.servers.map((server) => server.id))
    const alive = (key: string) => {
      const head = key.split('|')[0]
      if (head === 'new') return true
      const id = Number(head)
      return !Number.isFinite(id) || present.has(id)
    }
    const server = selectedServerOf(body.servers, state.selectedServerId)
    // A row that stopped existing cannot stay selected, and a draft of a row that is
    // gone must not be savable. A **new** row's draft is neither: it addresses
    // nothing, so no write from anywhere can have removed it, and dropping it here
    // would empty the form the user is typing into.
    const isNewRowDraft = state.selectedServerId === null && state.serverDraft !== null
    const keepsServer =
      isNewRowDraft || body.servers.some((row) => row.id === state.selectedServerId)
    const keepsModel =
      state.selectedModelId === null ||
      !!server?.models.some((model) => model.id === state.selectedModelId)
    // The first row of the new tree takes the selection when the chosen one is gone:
    // a delete that left the detail column showing nothing would be a form with no
    // subject, and the toolbar's verbs would have nothing to answer for.
    const nextServer = body.servers[0] ?? null
    set({
      fetchedModelIds: keptEntries(state.fetchedModelIds, alive),
      fetchedModelsErrors: keptEntries(state.fetchedModelsErrors, alive),
      ...(keepsServer
        ? {}
        : {
            selectedServerId: nextServer?.id ?? null,
            selectedModelId: null,
            modelDraft: null,
            serverDraft: nextServer ? serverRowDraft(nextServer) : null,
          }),
      ...(keepsModel ? {} : { selectedModelId: null, modelDraft: null }),
    })
  },
}))
