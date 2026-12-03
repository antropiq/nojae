// The tree's reads: one `GET /api/fs/tree` per directory, on first expand, cached
// by path — plus the two refreshes the navigator promises.
//
// The cache is TanStack Query's, keyed by `queryKeys.fsTree(folder, path)`: the
// folder is in the key (invariant 5), so a new working location gives every entry
// a new key and the old tree is forgotten by re-keying rather than by a registry.
// `staleTime: Infinity` is what makes the cache a *cache*: a folder is listed once,
// and only a refresh — or a mutation invalidating its key — lists it again.
//
// `refresh()` invalidates every listing of this folder, and the ones on screen
// re-fetch themselves; `refreshBranch(path)` re-lists exactly one folder, which is
// what a mutation just made true. A request already in flight is joined, never
// duplicated, so a double click never double-lists.
//
// A failed listing is kept apart from an empty one: the row renders the server's own
// sentence, and "the folder is empty" and "the folder could not be listed" must not
// blur.

import { useCallback, useMemo } from 'react'
import { useQueries, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { fsTreeQuery } from '../../../shared/api/fs'
import { queryKeys } from '../../../shared/api/keys'
import type { FsTreeEntry, FsTreePayload } from '../../../shared/api/schema/fs'
import { parentOf } from '../../../shared/domain/editor-buffers'
import { ROOT, useTreeStore } from '../../../store/tree'
import { renderedPaths } from '../../../shared/domain/tree-rows'

/** A listing is asked for once per folder change. Only a refresh re-lists. */
export const TREE_STALE_TIME_MS = Infinity

/** One folder's listing, as the tree renders it. */
export interface TreeListing {
  entries: FsTreeEntry[]
  truncated: boolean
  loading: boolean
  error: string | null
}

const EMPTY_LISTING: TreeListing = { entries: [], truncated: false, loading: false, error: null }

/** The sentence the tree gives a listing the server refused. The server's own words
 * travel verbatim: a denied path is its answer, not this file's. */
export function listingRefusal(exc: unknown): string {
  const detail = (exc as { body?: { detail?: unknown } } | null)?.body?.detail
  if (typeof detail === 'string' && detail) return detail
  const status = (exc as { status?: number } | null)?.status
  if (typeof status === 'number') return `Could not list the folder (${status})`
  return `Could not reach the API: ${String(exc)}`
}

/** The workspace's basename, so the root row says *which* checkout is being browsed;
 * the absolute path rides in its `title`. */
export function workspaceLabel(workspace: string): string {
  if (!workspace) return 'workspace'
  const trimmed = workspace.replace(/[/\\]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}

/** The root row's synthetic entry: always a folder, always worth expanding. */
export function rootEntry(workspace: string): FsTreeEntry {
  return { name: workspaceLabel(workspace), path: ROOT, dir: true, mtime: 0, children: true }
}

/** The folders whose listing the screen needs: the root, plus every opened folder
 * that sits under another opened one. Unlike the visible rows it skips file rows
 * (the tree endpoint refuses one with 400) and folders under a collapsed branch
 * (not on screen, and their next expand lists them).
 *
 * It is walked over the listings already in hand, so it grows one level at a time as
 * each answer arrives. */
export function openDirPaths(
  expanded: Readonly<Record<string, true>>,
  listedEntries: (path: string) => readonly FsTreeEntry[],
): string[] {
  const out: string[] = [ROOT]
  const walk = (path: string) => {
    if (!expanded[path]) return
    for (const entry of listedEntries(path)) {
      if (entry.dir && expanded[entry.path]) {
        out.push(entry.path)
        walk(entry.path)
      }
    }
  }
  walk(ROOT)
  return out
}

export interface TreeReads {
  /** The rows on screen, in visual order: the root, then each opened branch. The
   * batch ranges are derived from this one list, so they cannot disagree with what
   * is rendered. */
  visiblePaths: string[]
  /** The entry a path refers to, looked up in its parent's listing — the tree has no
   * global path index, the listings *are* the index. The root answers with a
   * synthetic directory row, since it always exists and is always open. */
  entryFor: (path: string) => FsTreeEntry | null
  /** One folder's listing state. */
  listingFor: (path: string) => TreeListing
  /** The entries of one folder. */
  entriesOf: (path: string) => FsTreeEntry[]
  /** The browsed folder's absolute path, as the root listing confirmed it. */
  workspace: string
  /** The workspace's basename. */
  rootLabel: string
  /** The tree's own error line: the first listing that failed, and why. */
  error: string | null
  /** The root's listing is still on its way. */
  loading: boolean
  /** Ask for one folder's listing now. An expand gets this for free from the query
   * the screen declares; this is the imperative half a reveal needs. */
  load: (path?: string) => Promise<void>
  /** One listing, re-fetched: what a mutation just made true about *one* folder. A
   * folder that is not on screen is only marked stale — its next expand asks again. */
  refreshBranch: (path: string) => Promise<void>
  /** One level up from a mutation: the listing that holds the row of the folder the
   * change happened in, but only when that row's `children` flag would otherwise lie
   * about a branch the user may be staring at. */
  refreshListingOfParent: (path: string) => Promise<void>
  /** Forget a path that has left the tree — deleted, or moved out of it — without
   * re-listing anything it no longer has: its own cached listing, its descendants'
   * and their expanded flags go, then the folders that showed it are re-listed. */
  forgetBranch: (path: string) => Promise<void>
  /** Drop every listing of this folder and re-list what is on screen. The opened
   * branches stay open — a refresh is not a collapse. */
  refresh: () => Promise<void>
  /** Fetch and open every branch down to `path`, so its row is on screen. Failure —
   * a denied path, a folder that refuses its listing, a file that disappeared —
   * answers false and leaves the tree as it was. */
  reveal: (path: string) => Promise<boolean>
  /** The reverse link of the tab strip: whichever way the active buffer changes — a
   * chip click, an arrow key on the strip, the neighbour a closed tab leaves — the
   * tree selects that file. It is not a click, so it marks nothing, and it says where
   * it came from so the pane does not replay it as a selection of its own. */
  revealTab: (path: string) => Promise<void>
}

/** Fetch and open every branch down to `path`, so its row is on screen. Failure —
 * a denied path, a folder that refuses its listing, a file that disappeared —
 * answers false and leaves the tree as it was.
 *
 * It is a function over the QueryClient rather than a hook so the code pane can
 * reveal a row without declaring the navigator's listings a second time: the cache
 * entry is the same one, keyed by the same folder. */
export async function revealPath(
  client: QueryClient,
  folder: string,
  path: string,
): Promise<boolean> {
  if (!path || !folder) return false
  const listed = (candidate: string): FsTreeEntry | null =>
    client
      .getQueryData<FsTreePayload>(queryKeys.fsTree(folder, parentOf(candidate)))
      ?.entries.find((item) => item.path === candidate) ?? null

  let current = ROOT
  for (const name of path.split('/')) {
    if (!client.getQueryData(queryKeys.fsTree(folder, current))) {
      await fetchListing(client, folder, current)
    }
    const child = current ? `${current}/${name}` : name
    let entry = listed(child)
    // A cached listing that does not carry the path may simply predate the file
    // (the WorkBench writes files), so that folder is re-listed once before
    // giving up.
    if (!entry) {
      await client.invalidateQueries({ queryKey: queryKeys.fsTree(folder, current) })
      await fetchListing(client, folder, current)
      entry = listed(child)
      if (!entry) return false
    }
    if (child === path) break // the last segment is the file's own row
    // A segment that is not a folder means the listings and the open buffers
    // disagree; there is no branch to open below it.
    if (!entry.dir) return false
    // The branch opens as it is listed: a reveal that left the row inside a
    // collapsed folder would have fetched a listing nothing shows.
    useTreeStore.getState().setExpanded(child, true)
    current = child
  }
  // The row also has to be inside the page that branch draws — a revealed row
  // the tree paged away is a row the user cannot see.
  const parent = parentOf(path)
  const siblings =
    client.getQueryData<FsTreePayload>(queryKeys.fsTree(folder, parent))?.entries ?? []
  useTreeStore.getState().revealRow(
    parent,
    siblings.findIndex((item) => item.path === path),
  )
  return !!listed(path)
}

/** One listing, asked for now. The hook and the reveal share it, so neither can
 * spell the query differently from the other. */
async function fetchListing(client: QueryClient, folder: string, path: string): Promise<void> {
  if (!folder) return
  await client.fetchQuery({
    ...fsTreeQuery(folder, path),
    staleTime: TREE_STALE_TIME_MS,
  })
}

/** The reverse link of the tab strip: focusing a tab reveals that file's row and
 * publishes it as the tree's selection, marked as coming from the tab so the pane
 * does not replay it as a click of its own. */
export async function revealTabPath(
  client: QueryClient,
  folder: string,
  path: string,
): Promise<void> {
  if (!(await revealPath(client, folder, path))) return
  const entry =
    client
      .getQueryData<FsTreePayload>(queryKeys.fsTree(folder, parentOf(path)))
      ?.entries.find((item) => item.path === path) ?? null
  if (entry) useTreeStore.getState().revealSelection(path, entry)
}

export function useTreeReads(
  folder: string,
  expanded: Readonly<Record<string, true>>,
  limits: Readonly<Record<string, number>> = {},
): TreeReads {
  const client = useQueryClient()

  // The cache read that decides *what to ask for*. It is deliberately not the
  // reactive one below: the set of folders worth listing can only be known from the
  // answers already in hand, and each answer re-runs this walk.
  const cachedEntries = useCallback(
    (path: string): FsTreeEntry[] =>
      client.getQueryData<FsTreePayload>(queryKeys.fsTree(folder, path))?.entries ?? [],
    [client, folder],
  )

  const openDirs = useMemo(() => openDirPaths(expanded, cachedEntries), [cachedEntries, expanded])

  // Nothing is asked before the tab knows its folder: issued early, a
  // workspace-scoped read names no folder and answers about the server's own.
  const listings = useQueries({
    queries: openDirs.map((path) => ({
      ...fsTreeQuery(folder, path),
      enabled: folder !== '',
      staleTime: TREE_STALE_TIME_MS,
    })),
  })

  const byPath = useMemo(() => {
    const out = new Map<string, TreeListing>()
    openDirs.forEach((path, index) => {
      const result = listings[index]
      out.set(path, {
        entries: result?.data?.entries ?? [],
        truncated: !!result?.data?.truncated,
        loading: !!result?.isFetching,
        error: result?.error ? listingRefusal(result.error) : null,
      })
    })
    return out
  }, [listings, openDirs])

  const entriesOf = useCallback((path: string) => byPath.get(path)?.entries ?? [], [byPath])

  const listingFor = useCallback((path: string) => byPath.get(path) ?? EMPTY_LISTING, [byPath])

  const workspace =
    client.getQueryData<FsTreePayload>(queryKeys.fsTree(folder, ROOT))?.workspace || folder

  const entryFor = useCallback(
    (path: string): FsTreeEntry | null => {
      if (path === ROOT) return rootEntry(workspace)
      return entriesOf(parentOf(path)).find((item) => item.path === path) ?? null
    },
    [entriesOf, workspace],
  )

  // The rows on screen. A branch shows a page of its listing (`tree-rows`), and
  // this walk uses the same page, so a `Shift` range can never mark a row the tree
  // did not draw.
  const visiblePaths = useMemo(
    () => renderedPaths(expanded, entriesOf, (path) => limits[path] ?? 0),
    [entriesOf, expanded, limits],
  )

  const error = useMemo(() => {
    for (const path of openDirs) {
      const failure = byPath.get(path)?.error
      if (failure) return failure
    }
    return null
  }, [byPath, openDirs])

  const load = useCallback(
    async (path = ROOT) => {
      await fetchListing(client, folder, path)
    },
    [client, folder],
  )

  const refreshBranch = useCallback(
    async (path: string) => {
      await client.invalidateQueries({ queryKey: queryKeys.fsTree(folder, path) })
    },
    [client, folder],
  )

  const refresh = useCallback(async () => {
    await client.invalidateQueries({ queryKey: ['fs', 'tree', folder] })
  }, [client, folder])

  const refreshListingOfParent = useCallback(
    async (path: string) => {
      const parent = parentOf(path)
      if (parent === ROOT) return
      const row = entryFor(parent)
      if (!row || row.children) return
      await refreshBranch(parentOf(parent))
    },
    [entryFor, refreshBranch],
  )

  // A trashed folder leaves its cached listing, everything below it and their
  // expanded flags behind: those keys name the deleted path, so a folder re-created
  // under the same name would otherwise expand into children that are on no disk.
  const forgetBranch = useCallback(
    async (path: string) => {
      if (!path) return
      useTreeStore.getState().dropBranch(path)
      await refreshBranch(parentOf(path))
      // The folder this row lived in may just have gone empty, and the arrow on *its*
      // row is drawn from the listing above.
      await refreshListingOfParent(path)
    },
    [refreshBranch, refreshListingOfParent],
  )

  const reveal = useCallback((path: string) => revealPath(client, folder, path), [client, folder])

  const revealTab = useCallback(
    (path: string) => revealTabPath(client, folder, path),
    [client, folder],
  )

  return {
    visiblePaths,
    entryFor,
    listingFor,
    entriesOf,
    workspace,
    rootLabel: workspaceLabel(workspace),
    error,
    loading: !!listings[0]?.isFetching,
    load,
    refreshBranch,
    refreshListingOfParent,
    forgetBranch,
    refresh,
    reveal,
    revealTab,
  }
}
