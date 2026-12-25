// The tab's own memory: which folder this tab works on.
//
// The browser already owns the whole *view* per tab — buffers, tree expansion,
// scroll, transcript. This store gives the tab the one thing it did not own: the
// **answer** to "which folder", so two tabs can work on two folders. Nothing here
// sets the process's folder any more.
//
// **Storage is `sessionStorage`, not `localStorage`.** `localStorage` is
// browser-wide, so a folder remembered there is inherited by every tab.
// `sessionStorage` is per tab — a reload is the same tab and keeps its folder, a
// new tab starts without one and lands on the installation folder the server
// reports, and a closed tab forgets its folder. None of this belongs in a settings
// store either: that one is the **installation's**, and a tab's folder is neither
// configuration nor shared.
//
// Two rules the rest of the app depends on:
//
// * **`workspace` is the one value every request is built from.** It holds the
//   canonical text the server answered, never what was typed, so the field and
//   the requests cannot drift apart.
// * **The folder travels as part of the query key** (`shared/api/keys.ts`), the
//   typed version of the old `withWorkspace(url)`: a read cannot forget the folder
//   it is about, and a move invalidates exactly the right cache and nothing else.
//
// The address bar is **never** touched: no query string, no hash, no
// `history.replaceState`. Two tabs showing the same address may be on two
// different folders.
//
// And no cross-tab machinery: no `storage` listener, no broadcast channel, no
// polling. Two tabs on one folder are last-write-wins with a stale tree until the
// user refreshes, which is the accepted behaviour.

import { create } from 'zustand'

import {
  apiGet,
  describeTransportError,
  EndpointRefusal,
  isIdentityRefusal,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import { queryKeys, workspaceKeyPrefixes } from '../shared/api/keys'
import {
  workspacePayload,
  type ReservedFileState,
  type WorkspacePayload,
} from '../shared/api/schema/workspace'
import { describePolicy } from '../shared/domain/path-location-policy'
import { queryClient } from '../app/query-client'

// The two keys of **tab** state, named in one place. Neither is configuration:
// nothing here belongs in a settings store, and the server keeps no memory
// between requests. `AGENT_STORAGE_KEY` is the agent this tab answers as — the
// agent slice reads and writes it through this name rather than a second base
// name, so the tab's two pieces of identity sit side by side.
export const WORKSPACE_STORAGE_KEY = 'nojae:workspace'
export const AGENT_STORAGE_KEY = 'nojae:agent'

/** The bar's one line under the field: what to say it with, and how loud. */
export type LocationNote = {
  tone: 'error' | 'warn'
  role: 'alert' | 'status'
  text: string
}

/** The facts that line is made of, so a caller selects them one at a time. */
export type LocationNoteFacts = Pick<WorkspaceState, 'error' | 'poolRefusal' | 'policyNote'>

interface WorkspaceState {
  /** The folder this tab works on: the **canonical** text the server answered. */
  workspace: string
  /** The installation folder, as the last read reported it. */
  installation: string
  loading: boolean // the boot read is in flight
  saving: boolean // a Set is in flight
  /** The server's own sentence, shown verbatim. */
  error: string | null
  /** The workspace's read-write policy file, as the read reported it. */
  policy: ReservedFileState | null
  /** The workspace's MCP declaration file, as the read reported it. The block is
   * kept as it came: absence and damage are two facts, and what each one means is
   * the panel's to say, not this store's. */
  mcpSettings: ReservedFileState | null
  /** The bar's one line when that report is a warning. A `failed` seed is a note, never an error. */
  policyNote: string | null
  /** The pool's own sentence when it refused to admit this workspace (the ceiling), verbatim. */
  poolRefusal: string | null
  /** This tab has been told which folder it is on — or has said why it cannot be. */
  booted: boolean
  /** Record the pool's sentence when a hub route refused this workspace (HTTP 429). */
  reportPoolRefusal: (sentence: string | null) => void
  /** A move's verdict for the surface that asked: the server's sentence on a
   * refusal, null on success. The dialog reads its own line from here. */
  lastMove: { ok: boolean; sentence: string | null } | null
}

// -- the tab's storage, tolerant on both ends ----------------------------------
//
// A missing key, cleared storage, a private-mode throw and a value that is not a
// string all mean the same thing: no remembered workspace.

function readStored(key: string): string {
  try {
    const value = window.sessionStorage.getItem(key)
    return typeof value === 'string' ? value : ''
  } catch {
    return ''
  }
}

function writeStored(key: string, value: string): void {
  try {
    if (value) window.sessionStorage.setItem(key, value)
    else window.sessionStorage.removeItem(key)
  } catch {
    // Storage disabled: the tab still works, it just forgets on reload.
  }
}

export const useWorkspaceStore = create<WorkspaceState>()((set) => ({
  // Hydrated from the tab's memory, so a reload shows its folder instead of an
  // empty box while the boot read is in flight.
  workspace: readStored(WORKSPACE_STORAGE_KEY),
  installation: '',
  loading: false,
  saving: false,
  error: null,
  policy: null,
  mcpSettings: null,
  policyNote: null,
  poolRefusal: null,
  booted: false,
  lastMove: null,

  reportPoolRefusal: (sentence) =>
    set({ poolRefusal: typeof sentence === 'string' && sentence ? sentence : null }),
}))

/**
 * The field's one note, as a plain verdict — error, then the pool's ceiling, then
 * the policy note.
 *
 * The precedence is the point: a refusal (a 422 the server raised, or the pool's
 * 429) outranks the policy note. One line only, because the bar has room for one.
 */
export function locationNote(facts: LocationNoteFacts): LocationNote | null {
  if (facts.error) return { tone: 'error', role: 'alert', text: facts.error }
  if (facts.poolRefusal) return { tone: 'error', role: 'alert', text: facts.poolRefusal }
  if (facts.policyNote) return { tone: 'warn', role: 'status', text: facts.policyNote }
  return null
}

// -- the two reads -------------------------------------------------------------

// What a read had to say about the reserved folder's policy file: the block, and
// the app bar's one line when that report is a warning. Cleared on every attempt,
// so a note from a read that has since worked cannot linger.
function policyWrites(
  block: ReservedFileState | null,
): Pick<WorkspaceState, 'policy' | 'policyNote'> {
  const described = describePolicy(block)
  return {
    policy: block,
    policyNote: described && described.tone === 'warn' ? described.text : null,
  }
}

// Adopt the server's answer: the canonical folder, the field and the tab's memory.
// A successful read means the ceiling did not refuse it, so a stale pool refusal
// goes with the move.
function adopt(body: WorkspacePayload): void {
  writeStored(WORKSPACE_STORAGE_KEY, body.workspace)
  useWorkspaceStore.setState({
    workspace: body.workspace,
    installation: body.default,
    poolRefusal: null,
    // The MCP declaration's report is adopted as it came: this store holds the
    // block, and the panel derives what it means.
    mcpSettings: body.mcpSettings ?? null,
    ...policyWrites(body.policy),
  })
}

/**
 * The boot read: the stored folder if there is one, otherwise the folder the
 * server boots on — the installation, which is where a new tab lands and from
 * which the user points it.
 *
 * A stored folder that no longer resolves is **reported and left in place**: the
 * tab opens on it, the sentence says why, and the first request that needs the
 * folder is refused the same way. Nothing is repaired silently — a remembered
 * folder is convenience, not a guarantee.
 *
 * The read is a Query read under `queryKeys.workspace(stored)`, so the folder it
 * names is part of the answer's identity, and the QueryClient applies the
 * transport-only retry the app owns.
 */
export async function loadWorkspace(): Promise<void> {
  const store = useWorkspaceStore
  const stored = readStored(WORKSPACE_STORAGE_KEY)
  store.setState({ loading: true, error: null })
  try {
    const body = await queryClient.fetchQuery({
      queryKey: queryKeys.workspace(stored),
      queryFn: async () =>
        parseResponse(workspacePayload, await apiGet(withWorkspace('/api/workspace', stored))),
      // A folder is asked about once per boot: an answer about a folder that has
      // since gone away must never be served as if it were still live.
      staleTime: 0,
    })
    // What is adopted is the folder the read **answered about**, so the policy
    // block on screen belongs to the folder the tab is now on — never a report
    // about a folder that was not asked about. With no stored folder that is the
    // server's own boot folder, which is not necessarily the `default` it names.
    adopt(body)
  } catch (exc) {
    // An identity refusal is the seam's to act on, not this line's to paint:
    // the sign-in is the surface, and the sentence is dropped, not queued.
    if (isIdentityRefusal(exc)) return
    if (exc instanceof EndpointRefusal) {
      if (stored) {
        // Left in place, not substituted: the tab stays on the folder it
        // remembers and says what the server said about it.
        store.setState({ workspace: stored, error: exc.message })
      } else {
        store.setState({ error: exc.message })
      }
    } else {
      store.setState({ error: describeTransportError(exc) })
    }
  } finally {
    // A folder that has gone away still boots the tab: the installation-scoped
    // reads answered already, and the workspace-scoped ones are refused the same
    // way any other request naming that folder is.
    store.setState({ loading: false, booted: true })
  }
}

/**
 * The one gesture: point **this tab** at a folder.
 *
 * Asks `GET /api/workspace` about the named folder and adopts the server's
 * canonical answer on success, so `workspace`, the label and tab memory hold one
 * value. On a refusal the previous folder stays exactly where it was and the
 * server's sentence is recorded — a refusal is an answer, never a silent
 * substitution.
 *
 * It is a **write** in the app's sense, so it makes one attempt and its answer
 * enters no cache: the read is about a folder the tab has not adopted, and a
 * refused folder must not be able to answer a later request.
 *
 * Returns the adopted payload (or null). A move invalidates the workspace-scoped
 * key group and nothing else — the tree re-roots and the hub panels re-read
 * through their own queries. The settings store (servers, models, agents, bullets)
 * is the installation's and stays untouched.
 *
 * `target` is the folder to move to, as the browse dialog hands it over. Asking
 * about the folder the tab already holds is a no-op, as is an empty target. Every
 * outcome is recorded in `lastMove`, the verdict for whichever surface asked —
 * the dialog reads its own line from there.
 */
export async function setWorkspace(target: string): Promise<WorkspacePayload | null> {
  const store = useWorkspaceStore
  const { saving, workspace } = store.getState()
  if (saving) return null
  const next = (target || '').trim()
  if (!next || next === workspace) return null

  store.setState({ saving: true, error: null, policyNote: null })
  try {
    const body = parseResponse(
      workspacePayload,
      await apiGet(withWorkspace('/api/workspace', next)),
    )
    adopt(body)
    invalidateWorkspaceScoped()
    store.setState({ lastMove: { ok: true, sentence: null } })
    return body
  } catch (exc) {
    const sentence =
      exc instanceof EndpointRefusal ? exc.message : describeTransportError(exc)
    // `workspace` — what every request is built from — does not move; a refusal
    // is an answer, never a silent substitution.
    store.setState({ lastMove: { ok: false, sentence } })
    return null
  } finally {
    store.setState({ saving: false })
  }
}

/**
 * What a folder change lets go of: the workspace-scoped key group, and nothing
 * else. This is what replaced the old re-root registry — a holder no longer
 * cleans up after a move, because its query simply names a folder this tab is not
 * on any more.
 *
 * The group is marked stale rather than refetched: every holder of a
 * workspace-scoped read selects the folder from this store, so a move gives it a
 * **new key**, which fetches on its own. Refetching the old keys would be a
 * request about a folder this tab has just left — the stale answer the feature
 * exists to prevent.
 */
export function invalidateWorkspaceScoped(): void {
  for (const prefix of workspaceKeyPrefixes) {
    void queryClient.invalidateQueries({ queryKey: prefix, refetchType: 'none' })
  }
}
