// The state behind the Editor tab's search dialog, and the one queue that carries a
// clicked hit to the code pane.
//
// The dialog's *visibility* is local view state (the Editor layout holds it); what lives
// here is the query, the scope, the flags and the answer, so closing the popup,
// switching to the WorkBench and back, or re-raising the dialog shows the same query,
// the same scope and the same table **without another request**. That retention is the
// whole design. The cost is a stale hit, accepted on purpose: clicking one produces the
// pane's existing refused-open answer (the server's reason, echoed with the path), so no
// staleness machinery is needed here.
//
// The answer is server state, so it is not copied in here: it stays in the Query cache
// under `queryKeys.fsSearch(folder, scope, query, caseSensitive, regex)` — the flags are
// part of the key, so the same words asked case-sensitively and case-insensitively are
// two answers, and a new working location re-keys the answer away. `asked` names the
// request the table on screen belongs to, and `run()` is one `fetchQuery` of that key —
// never a hand-rolled request, because the QueryClient owns the transport-only retry
// rule and a second budget here would be the doubling that corrupts a batch lot's
// accounting.
//
// A re-search leaves the previous table on screen while it runs — clearing it would flash
// an empty table at the person comparing two queries — and a refusal leaves it there too:
// an invalid pattern shows the inline error *and* keeps the table the user was reading.
// `status` and `error` are therefore readings of the *current* request, and say nothing
// about the answer that is still drawn.
//
// The scan answers for **the same file set the tree lists**: the server applies the
// policy, so there is no client-side deny-list and no second path policy here.
//
// `openHit` is the only way a hit reaches a buffer, and it goes through the tree's
// *selection* — the read model stays a read model. `pendingReveal` is the one queue
// between this store and the pane; the pane consumes it, and the clamp decision stays
// `clampReveal`'s alone.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import { describeRefusal, EndpointRefusal } from '../shared/api/client'
import { fsSearchQuery } from '../shared/api/fs'
import { tr } from '../shared/i18n'
import { queryKeys } from '../shared/api/keys'
import type { FsSearchMatch, FsSearchPayload, FsTreeEntry } from '../shared/api/schema/fs'
import { nameOf, parentOf, type TreeRow } from '../shared/domain/editor-buffers'
import { scopeFor } from '../shared/domain/search-scope'
import { useTreeStore } from './tree'
import { useWorkspaceStore } from './workspace'

/** The row the dialog searches, as `shared/domain/search-scope` spells it: `kind` and
 * `label` answer the dialog's read-only "Search in:" line, and only `path` goes on the
 * wire. */
export interface SearchScopeState {
  kind: 'file' | 'folder' | 'workspace'
  label: string
  path: string
  isFile: boolean
}

/** What the request in flight made of the answer. */
export type SearchStatus = 'idle' | 'running' | 'done' | 'error'

/** The inline line under the field. `status: 0` means the request never reached the
 * server — a refusal and an unreachable API are two different things a user must not
 * have to tell apart by guessing. */
export interface SearchError {
  status: number
  detail: string
}

/** Where a clicked hit wants the caret, and which buffer it belongs to. The pane applies
 * it once its model holds that file: a reveal applied before then is erased by the model
 * swap that brings the buffer in. */
export interface PendingReveal {
  path: string
  line: number
  column: number
}

/** The request the table on screen answers. Kept apart from the field's text: typing the
 * next query must not blank the answer it is being compared against. */
export interface SearchAnswer {
  scope: string
  query: string
  caseSensitive: boolean
  regex: boolean
}

export interface SearchState {
  query: string
  caseSensitive: boolean
  regex: boolean
  /** The scope of the dialog that is up, or null until a row is the subject. */
  scope: SearchScopeState | null
  status: SearchStatus
  error: SearchError | null
  asked: SearchAnswer | null
  /** The reveal a clicked hit queued and the pane has not spent yet. */
  pendingReveal: PendingReveal | null
  /** Raise the search on the row the gesture was made on — the `commandTarget()` shape,
   * so a folder's subtree, one file's content and the whole workspace are the three cases
   * `shared/domain/search-scope` already answers. With no row there is no subject, so the
   * command declines rather than inventing a scope — the same answer every other tree
   * command gives. It clears nothing: the last answer is the reason this state is here. */
  openFor: (target: TreeRow | null | undefined, rootLabel: () => string) => boolean
  setQuery: (value: string) => void
  setCaseSensitive: (value: boolean) => void
  setRegex: (value: boolean) => void
  /** Ask for one search: one request for the key this state describes. */
  run: () => Promise<void>
  /** A row click, in this order: queue the reveal, then publish the path as the tree's
   * selection, which is what opens or focuses the buffer. */
  openHit: (hit: FsSearchMatch | null | undefined) => void
  /** The reveal the pane takes when its buffer is the hit's file. Reading it empties the
   * queue, so a re-render cannot apply an old reveal twice. */
  takeReveal: (path: string) => PendingReveal | null
  /** A new working location: every path in the payload is relative to a root that no
   * longer exists, so showing them under the new root's label is a lie. */
  forgetSearch: () => void
}

// The search in flight, stamped on send and checked on arrival. Two `run()` calls in a
// row is the ordinary case (the user presses Enter twice), and a table painted for text
// that is no longer in the field is the bug this token prevents.
let generation = 0

/** The key one answer is filed under. */
function searchKeyOf(answer: SearchAnswer) {
  return queryKeys.fsSearch(
    useWorkspaceStore.getState().workspace,
    answer.scope,
    answer.query,
    answer.caseSensitive,
    answer.regex,
  )
}

/** The payload the table on screen is made of — the cache entry of the request that
 * produced it, verbatim, or null before the first one. */
export function searchResultOf(state: Pick<SearchState, 'asked'>): FsSearchPayload | null {
  if (!state.asked) return null
  return queryClient.getQueryData<FsSearchPayload>(searchKeyOf(state.asked)) ?? null
}

/** The one sentence about what the scan could not give, read straight off the payload:
 * the caps are backend numbers, so the dialog has no arithmetic of its own to be right
 * about. */
export function footerNoteOf(result: FsSearchPayload | null): string {
  return result?.footerNote ?? ''
}

/** The two failure kinds, kept apart: a refusal carries the server's own sentence (for a
 * bad pattern, `re`'s message, caret position and all), and a request that never arrived
 * is named as never having arrived. */
function searchFailure(exc: unknown): SearchError {
  if (exc instanceof EndpointRefusal) {
    return {
      status: exc.status,
      detail: describeRefusal(exc.body, tr('editor.notices.searchRefused', { status: exc.status })),
    }
  }
  return { status: 0, detail: tr('editor.notices.apiUnreachable', { error: String(exc) }) }
}

/** The row a hit names, as the tree would draw it — read from the cached listing of the
 * folder that holds it, or null when the tree has never listed that folder. */
function rowForPath(path: string): FsTreeEntry | null {
  const listing = queryClient.getQueryData<{ entries: FsTreeEntry[] }>(
    queryKeys.fsTree(useWorkspaceStore.getState().workspace, parentOf(path)),
  )
  return listing?.entries.find((item) => item.path === path) ?? null
}

export const useSearchStore = create<SearchState>()((set, get) => ({
  query: '',
  caseSensitive: false,
  regex: false,
  scope: null,
  status: 'idle',
  error: null,
  asked: null,
  pendingReveal: null,

  setQuery: (query) => set({ query }),
  setCaseSensitive: (caseSensitive) => set({ caseSensitive }),
  setRegex: (regex) => set({ regex }),

  openFor: (target, rootLabel) => {
    const scope = scopeFor(target, rootLabel)
    if (!scope) return false
    set({ scope })
    return true
  },

  // One search, one request — and the request is the query's own fetcher, so the URL, the
  // key and the retry rule stay spelled in one place.
  //
  // An empty needle is not a search, and the last answer is the one still on screen, so
  // this is 'idle' rather than an error or a 'done' with nothing in it. The server's 400
  // says the same thing; one rule, one owner, so no sentence is invented here.
  run: async () => {
    const state = get()
    if (!state.scope) return
    if (!state.query.trim()) {
      set({ status: 'idle', error: null })
      return
    }

    const asked: SearchAnswer = {
      scope: state.scope.path,
      query: state.query,
      caseSensitive: state.caseSensitive,
      regex: state.regex,
    }
    const askedAt = ++generation
    set({ status: 'running', error: null })
    // `fetchQuery` re-reads the key (its `staleTime` is the default 0) and joins a request
    // already in flight for it, so a re-search of the same words costs one scan and leaves
    // the previous table standing until the answer replaces it.
    try {
      await queryClient.fetchQuery(
        fsSearchQuery(
          useWorkspaceStore.getState().workspace,
          asked.scope,
          asked.query,
          asked.caseSensitive,
          asked.regex,
        ),
      )
      // A late answer belongs to an older query: the table always belongs to the text in
      // the field, never to whichever request happened to answer last.
      if (askedAt !== generation) return
      set({ status: 'done', error: null, asked })
    } catch (exc) {
      if (askedAt !== generation) return
      set({
        status: 'error',
        error: searchFailure(exc),
        // `asked` deliberately untouched: a failed search does not destroy the last good
        // answer.
      })
    }
  },

  // The tree is lazy, so a workspace-wide search almost always hits a collapsed branch,
  // where the listings answer no entry at all — the naive form would silently open
  // nothing for the common case. So the row is synthesised from the path, exactly as the
  // tree's Enter and Delete chords do: `dir: false` routes it to "select a file" rather
  // than "toggle a folder", and `name` is real because `select()` copies it into the
  // selection. A listing that *is* loaded is preferred: its size and mtime are what the
  // pane's guards read.
  //
  // The tree's own `reveal` is *not* the opener: it publishes with `source: 'tab'`, which
  // the pane skips as the echo of a buffer that caused it, so it highlights a row without
  // ever opening one. Highlighting happens by itself once the buffer is active.
  openHit: (hit) => {
    if (!hit?.path) return
    set({ pendingReveal: { path: hit.path, line: hit.line, column: hit.column } })
    useTreeStore.getState().select(
      rowForPath(hit.path) ?? { path: hit.path, name: nameOf(hit.path), dir: false, mtime: 0 },
      // The context is only read for a `Shift` range, and this is no gesture at all:
      // no modifiers, so a plain click's answer — clear the marks, select the file.
      { visible: [], entryFor: () => null },
    )
  },

  takeReveal: (path) => {
    const queued = get().pendingReveal
    if (!queued || queued.path !== path) return null
    set({ pendingReveal: null })
    return queued
  },

  forgetSearch: () => {
    generation += 1 // an answer in flight belongs to the root that was just left
    set({
      query: '',
      caseSensitive: false,
      regex: false,
      scope: null,
      status: 'idle',
      error: null,
      asked: null,
      pendingReveal: null,
    })
  },
}))

// The tree is the one holder of workspace-relative view state a query-key change cannot
// forget for it; the search's scope label is the same kind of state — one snapshotted
// from the folder that was left would keep naming it under the new one. So this store
// subscribes to the folder and clears its own fields.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  lastWorkspace = state.workspace
  useSearchStore.getState().forgetSearch()
})
