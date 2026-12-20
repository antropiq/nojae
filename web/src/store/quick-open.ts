// The state behind the Editor tab's fuzzy file finder.
//
// The dialog's *visibility* is local view state (`QuickOpenDialog`); what lives here is
// the query and where the selection sits, so closing the popup and re-opening it cannot
// lose the filter.
//
// The candidate list is server state and stays in the Query cache under
// `queryKeys.fsFiles(folder)` — one bounded walk of the workspace per dialog open, and
// the per-keystroke filtering happens in the browser against that list
// (`shared/domain/fuzzy-match`). No request per keystroke, no debounce, no cancellation
// machinery. Re-opening **invalidates** the key: the list has to stay honest after
// renames, deletes and new files made since the last open, which is the opposite
// retention of the content search. The previous list stays on screen while the re-read
// runs — clearing it would flash an empty dialog at the person re-opening.
//
// `pick(path)` publishes the path as the tree's selection — the existing open-file flow
// opens or focuses the buffer, and its existing refused-open answers (binary, over the
// size cap, renamed or deleted since the listing) are the pane's own words, so no
// staleness machinery lives here.
//
// The finder answers for **the same file set the tree can reach**: the server applies the
// policy and the caps, so there is no client-side deny-list and no second path policy.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import { describeRefusal, EndpointRefusal } from '../shared/api/client'
import { fsFilesQuery } from '../shared/api/fs'
import { tr } from '../shared/i18n'
import { queryKeys } from '../shared/api/keys'
import type { FsTreeEntry } from '../shared/api/schema/fs'
import { nameOf, parentOf } from '../shared/domain/editor-buffers'
import { useTreeStore } from './tree'
import { useWorkspaceStore } from './workspace'

/** 'idle' before the first open, 'loading' while the walk runs, 'ready' once an answer
 * arrived, 'error' when one did not. */
export type QuickOpenStatus = 'idle' | 'loading' | 'ready' | 'error'

/** The inline line under the field. `status: 0` means the request never reached the
 * server — a refusal and an unreachable API are two different things. */
export interface QuickOpenError {
  status: number
  detail: string
}

export interface QuickOpenState {
  /** Kept across closes, cleared on a working-location switch. */
  query: string
  status: QuickOpenStatus
  error: QuickOpenError | null
  /** Index into the *filtered* rows the dialog renders, not into the candidate list:
   * the dialog owns the filtering, this only holds where the selection is. */
  selected: number
  setQuery: (value: string) => void
  setSelected: (index: number) => void
  /** Ask for the candidates again. Called on every open. */
  load: () => Promise<void>
  /** Publish the path as the tree's selection — the opener — and say whether the pane
   * should take the caret back. */
  pick: (path: string | null | undefined) => boolean
  /** A new working location: every path in the list is relative to a root that no
   * longer exists, so the list and the query that filters it both go. */
  forgetQuickOpen: () => void
}

/** The walk in flight, stamped on send and checked on arrival — two opens in a row
 * (Escape, Ctrl+P again) must not let an older answer land over a newer one. The candidate
 * list itself is never held here: it is the cache entry of `queryKeys.fsFiles(folder)`,
 * which the dialog reads and this store re-reads on every open. */
let generation = 0

/** The row a picked path names, as the tree would draw it — read from the cached listing
 * of the folder that holds it, or synthesised when the tree has never listed that
 * folder. */
function rowForPath(path: string): FsTreeEntry | null {
  const listing = queryClient.getQueryData<{ entries: FsTreeEntry[] }>(
    queryKeys.fsTree(useWorkspaceStore.getState().workspace, parentOf(path)),
  )
  return listing?.entries.find((item) => item.path === path) ?? null
}

/** A refusal carries the server's own sentence; a request that never arrived is named as
 * never having arrived. */
function filesFailure(exc: unknown): QuickOpenError {
  if (exc instanceof EndpointRefusal) {
    return {
      status: exc.status,
      detail: describeRefusal(exc.body, tr('editor.notices.listRefused', { status: exc.status })),
    }
  }
  return { status: 0, detail: tr('editor.notices.apiUnreachable', { error: String(exc) }) }
}

export const useQuickOpenStore = create<QuickOpenState>()((set) => ({
  query: '',
  status: 'idle',
  error: null,
  selected: 0,

  setQuery: (query) => set({ query }),
  setSelected: (selected) => set({ selected }),

  load: async () => {
    const askedAt = ++generation
    const folder = useWorkspaceStore.getState().workspace
    set({ status: 'loading', error: null })
    // The key's `staleTime` is the default 0, so this is a **re-read** every time: the
    // walk has to answer for what the folder holds *now*, after renames, deletes and new
    // files made since the last open.
    try {
      await queryClient.fetchQuery(fsFilesQuery(folder))
      if (askedAt !== generation) return
      set({ status: 'ready', error: null })
    } catch (exc) {
      if (askedAt !== generation) return
      set({ status: 'error', error: filesFailure(exc) })
    }
  },

  // The tree is lazy, so the entry is synthesised from the path exactly as the search's
  // `openHit` does: `dir: false` routes it to "select a file", and `name` is real
  // because `select()` copies it into the selection.
  //
  // An empty path is a no-op rather than a selection: there is nothing to open and the
  // dialog must not close on a keystroke that named nothing.
  pick: (path) => {
    if (!path) return false
    useTreeStore
      .getState()
      .select(rowForPath(path) ?? { path, name: nameOf(path), dir: false, mtime: 0 }, {
        visible: [],
        entryFor: () => null,
      })
    return true
  },

  forgetQuickOpen: () => {
    generation += 1 // an answer in flight belongs to the root that was just left
    set({ query: '', status: 'idle', error: null, selected: 0 })
  },
}))

// The same reason the search store has: a candidate list of the folder that was left
// names nothing under the new one, and the query that filters it is noise beside it.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  lastWorkspace = state.workspace
  useQuickOpenStore.getState().forgetQuickOpen()
})
