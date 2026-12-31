// The conversation-scoped tool hubs: MCP connectors and LSP language servers.
//
// Two different sets of switches live in this app, and the two must never
// converge on one word (the current code is emphatic about it):
//
// * the **Settings** dialog's ticks are the workspace's *activation* — they write
//   the declaration file's `enable` flag and are persisted (`activate()` below is
//   that write, and only that write);
// * this slice's `enabled` map is the **conversation's** allowlist — the
//   Settings-activated connectors snapshotted on entry to a conversation, ON by
//   default, and **never persisted**. It is what a turn sends as `mcpEnabled` /
//   `lspEnabled`.
//
// The lists themselves are server state, so they are read through Query under the
// workspace-scoped `queryKeys.mcp(root)` / `queryKeys.lsp(root)`: a hub is bound
// to a folder at birth, so two tabs on two folders list two different sets, and a
// folder change gives the read a **new key** rather than needing a handler. What
// this store holds is only the conversation's own answer about those rows — which
// are switched on, whether the snapshot arrived, and whether the panel is frozen.
//
// The row lists keep the names `shared/domain/chat-hubs.ts` reads them by
// (`connectors` / `servers`), so a panel can hand its own slice state to
// `hubsSummary` and the two `…HasEntries` verdicts without an adapter.
//
// `locked` is sticky: the first accepted send freezes both panels until Restart
// resets them. A locked conversation keeps its frozen toggle set even across a hub
// restart — the response carries live statuses, and watching those turn green is
// the point of the button.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import {
  apiSend,
  EndpointRefusal,
  isIdentityRefusal,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import { activateHubRows, lspQuery, mcpQuery } from '../shared/api/hubs'
import { queryKeys } from '../shared/api/keys'
import {
  lspPayload,
  mcpPayload,
  type HubRow,
  type LspPayload,
  type McpPayload,
} from '../shared/api/schema/hubs'
import { useChatStore } from './chat'
import { useWorkspaceStore } from './workspace'

export type HubKind = 'mcp' | 'lsp'

/** One row a panel can switch: identified by id, labelled, with its live status. */
export interface HubEntry {
  id: string
  label: string
  status: string
}

interface HubSliceBase {
  /** id -> switched on for this conversation. Never persisted. */
  enabled: Record<string, boolean>
  /** The GET answered, so the panel and the send filter are usable. */
  loaded: boolean
  /** Sticky: the first accepted send locks the toggles. */
  locked: boolean
  /** A restart is in flight (the button stays busy). */
  restarting: boolean
  /** The route's own sentence when it refused this workspace. */
  error: string | null
}

export interface McpSlice extends HubSliceBase {
  connectors: HubEntry[]
}

export interface LspSlice extends HubSliceBase {
  servers: HubEntry[]
}

export interface HubsState {
  mcp: McpSlice
  lsp: LspSlice
}

export interface HubsStore extends HubsState {
  /** Re-read one hub's declaration for this tab's folder and re-seed the toggles. */
  load: (kind: HubKind) => Promise<void>
  /** Both, for an entry point that wants a fresh conversation snapshot. */
  loadAll: () => Promise<void>
  setToggle: (kind: HubKind, id: string, on: boolean) => void
  restart: (kind: HubKind) => Promise<void>
  /** The Settings dialog's activation write: the ids, and nothing else. */
  activate: (kind: HubKind, ids: string[]) => Promise<McpPayload | LspPayload | null>
  /** The first accepted send freezes both panels. */
  lock: () => void
  /** Restart: unfreeze both, then re-snapshot them. */
  unlock: () => void
}

/** The two allowlists one turn carries — and the fields it omits when a read failed. */
export interface HubAllowlists {
  mcpEnabled?: string[]
  lspEnabled?: string[]
}

function emptyMcp(): McpSlice {
  return {
    connectors: [],
    enabled: {},
    loaded: false,
    locked: false,
    restarting: false,
    error: null,
  }
}

function emptyLsp(): LspSlice {
  return { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null }
}

type Setter = (updater: (state: HubsState) => Partial<HubsState>) => void
type Getter = () => HubsStore

/** The rows a panel shows for a kind, whichever half of the state they sit in. */
function rowsOf(body: McpPayload | LspPayload, kind: HubKind): HubRow[] {
  return kind === 'mcp' ? (body as McpPayload).connectors : (body as LspPayload).servers
}

/** Only the entries active in Settings: a switch on one the workspace never activated answers nothing. */
function hubEntries(rows: readonly HubRow[]): HubEntry[] {
  return rows.filter((row) => row.active).map(({ id, label, status }) => ({ id, label, status }))
}

/** Previous on/off choices survive the refresh; an entry that appeared since defaults to ON. */
function reseedEnabled(entries: readonly HubEntry[], previous: Record<string, boolean>) {
  const enabled: Record<string, boolean> = {}
  for (const entry of entries) {
    enabled[entry.id] = entry.id in previous ? (previous[entry.id] ?? true) : true
  }
  return enabled
}

export const useHubStore = create<HubsStore>()((set, get) => ({
  mcp: emptyMcp(),
  lsp: emptyLsp(),

  load: (kind) => loadHub(kind, set, get),

  loadAll: async () => {
    await Promise.all([loadHub('mcp', set, get), loadHub('lsp', set, get)])
  },

  setToggle: (kind, id, on) => {
    const hub = get()[kind]
    // Frozen once the conversation has started, and shut while a reply streams:
    // the allowlist a turn carries is decided before that turn runs.
    if (hub.locked || useChatStore.getState().busy()) return
    // A row the snapshot does not hold cannot be switched.
    if (!(id in hub.enabled)) return
    set((state) => ({
      [kind]: { ...state[kind], enabled: { ...state[kind].enabled, [id]: !!on } },
    }))
  },

  restart: (kind) => restartHub(kind, set, get),

  activate: (kind, ids) => activateHub(kind, ids, set, get),

  lock: () =>
    set((state) => ({
      mcp: { ...state.mcp, locked: true },
      lsp: { ...state.lsp, locked: true },
    })),

  unlock: () => {
    set((state) => ({
      mcp: { ...state.mcp, locked: false },
      lsp: { ...state.lsp, locked: false },
    }))
    void get().loadAll()
  },
}))

// -- the read ----------------------------------------------------------------

/**
 * Snapshot this folder's declared connectors for the conversation.
 *
 * Never touches a locked (already-started) one. On failure the panel stays
 * unusable and a send omits the allowlist, so chat keeps working with every
 * activated connector rather than silently disabling ones the user never got to
 * toggle.
 */
async function loadHub(kind: HubKind, set: Setter, get: Getter): Promise<void> {
  if (get()[kind].locked) return
  const workspace = useWorkspaceStore.getState().workspace
  try {
    // The two declarations are one union to the compiler and two different payloads
    // to the cache, so each branch is taken on its own.
    const body =
      kind === 'mcp'
        ? await queryClient.fetchQuery(mcpQuery(workspace))
        : await queryClient.fetchQuery(lspQuery(workspace))
    // A route that answered at all means the pool did not refuse this workspace,
    // so a stale ceiling sentence goes with it.
    useWorkspaceStore.getState().reportPoolRefusal(null)
    const entries = hubEntries(rowsOf(body, kind))
    set((state) => ({
      [kind]: {
        ...state[kind],
        error: null,
        ...(kind === 'mcp' ? { connectors: entries } : { servers: entries }),
        enabled: reseedEnabled(entries, state[kind].enabled),
        loaded: true,
      },
    }))
  } catch (exc) {
    // An identity refusal is the seam's to act on, not the panel's to paint.
    if (isIdentityRefusal(exc)) {
      set((state) => ({ [kind]: { ...state[kind], error: null, loaded: false } }))
      return
    }
    if (exc instanceof EndpointRefusal) {
      // The route's own sentence, verbatim. A 429 is the pool refusing this
      // workspace, so the app bar says the same thing; a 422 is the folder itself,
      // which the bar already named.
      set((state) => ({ [kind]: { ...state[kind], error: exc.message } }))
      if (exc.status === 429) useWorkspaceStore.getState().reportPoolRefusal(exc.message)
    } else {
      // A read that never got an answer is not one that found nothing: the panel
      // names what broke rather than waiting on a snapshot that is not coming.
      const sentence = exc instanceof Error ? exc.message : String(exc)
      set((state) => ({ [kind]: { ...state[kind], error: sentence } }))
    }
    set((state) => ({
      [kind]: {
        ...state[kind],
        ...(kind === 'mcp' ? { connectors: [] } : { servers: [] }),
        enabled: {},
        loaded: false,
      },
    }))
  }
}

// -- the activation write ---------------------------------------------------

/**
 * The Settings dialog's activation: the ids, and nothing else. The route writes
 * the declaration's `enable` flag for these rows and no other field, so this is
 * the workspace-level answer about which tools run here — never the conversation's
 * allowlist, which is browser state and is not sent anywhere.
 *
 * A write is sent once (no retry), and the hub read is invalidated so the panels
 * re-snapshot against the just-saved activation set. A kept-OFF switch survives; a
 * locked conversation keeps its frozen list, because `loadHub` is a no-op then.
 */
async function activateHub(
  kind: HubKind,
  ids: string[],
  set: Setter,
  get: Getter,
): Promise<McpPayload | LspPayload | null> {
  const workspace = useWorkspaceStore.getState().workspace
  try {
    const body = await activateHubRows(kind, workspace, ids)
    useWorkspaceStore.getState().reportPoolRefusal(null)
    void queryClient.invalidateQueries({
      queryKey: kind === 'mcp' ? queryKeys.mcp(workspace) : queryKeys.lsp(workspace),
    })
    await loadHub(kind, set, get)
    return body
  } catch (exc) {
    // An identity refusal is the seam's to act on, not the panel's to paint.
    if (isIdentityRefusal(exc)) return null
    if (exc instanceof EndpointRefusal) {
      set((state) => ({ [kind]: { ...state[kind], error: exc.message } }))
      if (exc.status === 429) useWorkspaceStore.getState().reportPoolRefusal(exc.message)
    } else {
      // A write that never got an answer is not one that was refused: the panel
      // names what broke rather than leaving the tick silently unsaved.
      const sentence = exc instanceof Error ? exc.message : String(exc)
      set((state) => ({ [kind]: { ...state[kind], error: sentence } }))
    }
    return null
  }
}

// -- the restart ------------------------------------------------------------

/** The rows a panel currently shows, refreshed in place from a hub payload. */
function refreshStatuses(kind: HubKind, body: McpPayload | LspPayload, set: Setter): void {
  const byId = new Map(rowsOf(body, kind).map((row) => [row.id, row]))
  set((state) => ({
    [kind]: {
      ...state[kind],
      ...(kind === 'mcp'
        ? {
            connectors: state.mcp.connectors.map((entry) => {
              const update = byId.get(entry.id)
              return update ? { ...entry, status: update.status } : entry
            }),
          }
        : {
            servers: state.lsp.servers.map((entry) => {
              const update = byId.get(entry.id)
              return update ? { ...entry, status: update.status } : entry
            }),
          }),
    },
  }))
}

/**
 * Restart a hub: tear every session down and rebuild it. The app's own connectors
 * are re-launched from their code definition and the declared ones from a fresh
 * scan of the declaration file, so a hand-edited `.nojae/mcp-settings.json` or
 * `.nojae/lsp-settings.json` takes effect without restarting the web app.
 *
 * Awaited by the server, so on return the refreshed statuses are real. Errors
 * never throw: they land in the hub's own error line, and for a failing entry in
 * its own status — the panel still refreshes, so the user sees which one broke.
 */
async function restartHub(kind: HubKind, set: Setter, get: Getter): Promise<void> {
  if (get()[kind].restarting || useChatStore.getState().busy()) return
  set((state) => ({ [kind]: { ...state[kind], restarting: true } }))
  const workspace = useWorkspaceStore.getState().workspace
  // The refusal's sentence, kept to be re-applied after the reload: the reload
  // clears a stale one, and the panel must still say which restart broke.
  let refusal: string | null = null
  try {
    const parsed = await apiSend<unknown>(withWorkspace(`/api/${kind}/restart`, workspace))
    const body =
      kind === 'mcp' ? parseResponse(mcpPayload, parsed) : parseResponse(lspPayload, parsed)
    useWorkspaceStore.getState().reportPoolRefusal(null)
    // A locked conversation has a frozen toggle set, so the reload below skips it
    // and would leave the status dots stale — and watching those turn green is the
    // point of the button. The response already carries live statuses.
    refreshStatuses(kind, body, set)
  } catch (exc) {
    if (exc instanceof EndpointRefusal) {
      // The panel that asked shows the route's sentence; the bar shows the pool's
      // ceiling when that refused the workspace.
      refusal = exc.message
      if (exc.status === 429) useWorkspaceStore.getState().reportPoolRefusal(exc.message)
    } else {
      refusal = 'Restart failed: the server did not answer'
    }
  } finally {
    set((state) => ({ [kind]: { ...state[kind], restarting: false } }))
    // Re-snapshot either way: a refused restart leaves the hub untouched but still
    // refreshes the panel. A locked conversation keeps its frozen toggles.
    await loadHub(kind, set, get)
    if (refusal) set((state) => ({ [kind]: { ...state[kind], error: refusal } }))
  }
}

// -- the seam the chat store uses -------------------------------------------

/**
 * The two allowlists a turn carries. A hub whose snapshot failed contributes no
 * field, which is the server's "no filter" answer — every activated connector
 * then contributes its tools, rather than the turn silently losing ones the user
 * never had the chance to toggle.
 */
export function hubAllowlists(): HubAllowlists {
  const { mcp, lsp } = useHubStore.getState()
  const on = (enabled: Record<string, boolean>) =>
    Object.keys(enabled).filter((id) => enabled[id] === true)
  return {
    ...(mcp.loaded ? { mcpEnabled: on(mcp.enabled) } : {}),
    ...(lsp.loaded ? { lspEnabled: on(lsp.enabled) } : {}),
  }
}

export function freezeHubs(): void {
  useHubStore.getState().lock()
}

export function unlockHubs(): void {
  useHubStore.getState().unlock()
}
