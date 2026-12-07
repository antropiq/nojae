// The tree's three writes — create, rename, move-batch — as Query mutations.
//
// They are mutations, not fetches in a component: each one names the cache entries
// it just made untrue (`queryKeys.fsTree(folder, path)` for the folders the change
// touched, `queryKeys.fsStatus(folder)` for the git marks), and the QueryClient's
// write rule — sent once, never retried — is the one that stops a held Enter from
// putting the same file down twice.
//
// What a *name* may look like is checked before the request, so the field answers at
// once. Whether a name is **allowed** is the server's rule and arrives as a refusal
// in its own wording: there is no deny-list here, and nothing about `.env` or a
// locked folder is known to this file.
//
// The order of the success path is the load-bearing part, and it is the same in all
// three:
//
//   1. the open buffers re-point **first**, so no tick of the freshness probe ever
//      sees a tab whose path just vanished and offers to reload a file that was only
//      *moved*;
//   2. the tree forgets the rows that are gone (`dropBranch`), which also drops the
//      cached listings a renamed folder leaves keyed under the old name;
//   3. exactly the folders the change touched are re-listed — once each, whatever the
//      batch size — plus one level higher at both ends, where a folder's `children`
//      flag can start lying;
//   4. the new row is made visible, the git marks are re-read once, and the news is
//      said **once**.
//
// On refusal nothing moves: no record re-points, no folder re-lists, the marks stay,
// and the field keeps what was typed, so the fix is an edit.

import { useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { EndpointRefusal, describeRefusal } from '../../../shared/api/client'
import { createFsPath, moveFsBatch, renameFsPath } from '../../../shared/api/fs'
import { tr } from '../../../shared/i18n'
import { queryKeys } from '../../../shared/api/keys'
import type { FsMoveBatchPayload, FsTreeEntry, FsTreePayload } from '../../../shared/api/schema/fs'
import { parentOf } from '../../../shared/domain/editor-buffers'
import {
  renameTargetOf,
  validateMoveDestination,
  validateRenameTarget,
  validateTreeName,
} from '../../../shared/domain/tree-names'
import { useEditorStore } from '../../../store/editor'
import { useNoticesStore } from '../../../store/notices'
import { childPath, useTreeStore, type TreeEditing } from '../../../store/tree'
import { useWorkspaceStore } from '../../../store/workspace'
import type { TreeReads } from './use-tree-reads'

/** What a submitted name or destination answers. */
export interface TreeWriteOutcome {
  ok: boolean
  reason?:
    | 'no-input'
    | 'not-a-create'
    | 'invalid-name'
    | 'no-prompt'
    | 'invalid-destination'
    | 'refused'
    | 'network'
  path?: string
  from?: string
  to?: string
  dir?: boolean
  text?: string
}

export interface TreeMutations {
  /** The one name input, whichever mode raised it. */
  submitName: (pending: TreeEditing) => Promise<TreeWriteOutcome>
  submitCreate: (pending: TreeEditing) => Promise<TreeWriteOutcome>
  submitRename: (pending: TreeEditing) => Promise<TreeWriteOutcome>
  /** The batch the move dialog is holding — one request for the whole set. */
  submitMove: () => Promise<TreeWriteOutcome>
}

/** The server's sentence about a refusal.
 *
 * A taken target answers with the `{reason, path, dir}` object rather than prose, so
 * it is phrased from the reason the server gave — the same shape a save's 409 takes,
 * for the same reason: the object is an answer to read, not a string to show. */
function refusalReason(exc: EndpointRefusal): string {
  const detail = (exc.body as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string' && detail) return detail
  if (
    detail &&
    typeof detail === 'object' &&
    (detail as { reason?: unknown }).reason === 'exists'
  ) {
    const taken = detail as { path?: unknown; dir?: unknown }
    const path = typeof taken.path === 'string' ? taken.path : ''
    return tr(
      taken.dir === true ? 'editor.notices.existsAsFolder' : 'editor.notices.existsAsFile',
      { path },
    )
  }
  return describeRefusal(exc.body, tr('editor.notices.requestRefused', { status: exc.status }))
}

export function useTreeMutations(reads: TreeReads): TreeMutations {
  const client = useQueryClient()
  const folder = () => useWorkspaceStore.getState().workspace
  const notices = () => useNoticesStore.getState()

  // One write at a time, per flow: the input's Enter has no other guard, and a
  // second request for one name would answer as a 409 about the first. A second
  // submit *joins* the running one rather than firing its own.
  const nameInFlight = useRef<Promise<TreeWriteOutcome> | null>(null)
  const moveInFlight = useRef<Promise<TreeWriteOutcome> | null>(null)

  // The listings are the index, and they are the cache: the closure this hook was
  // rendered with holds the rows from *before* the re-list, so "is this row on
  // screen now?" is asked of the cache, not of the render.
  const listingOf = (parent: string): FsTreeEntry[] =>
    client.getQueryData<FsTreePayload>(queryKeys.fsTree(folder(), parent))?.entries ?? []

  const listedAt = (path: string): boolean =>
    !!path && listingOf(parentOf(path)).some((item) => item.path === path)

  // Make a row that just appeared visible, and put the caret on it. A *file* also
  // publishes the selection through `revealSelection`, which marks where it came
  // from so the pane does not replay it as a click; a folder is only expanded and
  // focused, because publishing a folder as a file selection would ask the pane to
  // open a folder.
  const revealRow = async (path: string, isDir: boolean): Promise<void> => {
    const tree = useTreeStore.getState()
    if (isDir) {
      if (listedAt(path)) tree.setFocused(path)
      return
    }
    if (!(await reads.reveal(path))) return
    const entry = listingOf(parentOf(path)).find((item) => item.path === path)
    if (entry) useTreeStore.getState().revealSelection(path, entry)
  }

  const create = useMutation({
    mutationFn: (input: { path: string; dir: boolean }) => createFsPath(folder(), input),
  })
  const rename = useMutation({
    mutationFn: (input: { from: string; to: string }) => renameFsPath(folder(), input),
  })
  const move = useMutation({
    mutationFn: (input: { paths: string[]; toParent: string }) => moveFsBatch(folder(), input),
  })

  // -- create ----------------------------------------------------------------

  async function submitCreate(pending: TreeEditing): Promise<TreeWriteOutcome> {
    // The input in the store is the one that was submitted; if something closed it
    // in the meantime, this answer belongs to nothing.
    if (!pending || useTreeStore.getState().editing !== pending) {
      return { ok: false, reason: 'no-input' }
    }
    // The one name input has two modes: a value typed for a rename is a *move*, and
    // creating a new thing from it would be the wrong request entirely.
    if (pending.mode === 'rename') return { ok: false, reason: 'not-a-create' }
    if (nameInFlight.current) return nameInFlight.current

    const name = (pending.value ?? '').trim()
    const problem = validateTreeName(name, {
      taken: reads.entriesOf(pending.parent).map((entry) => entry.name),
    })
    if (problem) {
      useTreeStore.getState().setEditingError(problem)
      return { ok: false, reason: 'invalid-name', text: problem }
    }

    const path = childPath(pending.parent, name)
    const isDir = pending.isDir
    const parent = pending.parent

    const run = (async (): Promise<TreeWriteOutcome> => {
      try {
        await create.mutateAsync({ path, dir: isDir })
      } catch (exc) {
        if (exc instanceof EndpointRefusal) {
          // The server's sentence, verbatim: the deny-list, the taken name and the
          // missing folder are its rules and its words. The input's line stays the bare
          // reason — it sits inside the row the name is typed into; the notice is the
          // copy that travels, so it names the path.
          const reason = refusalReason(exc)
          useTreeStore.getState().setEditingError(reason)
          notices().notice('error', tr('editor.notices.createRefused', { path, reason }), path)
          return { ok: false, reason: 'refused', path, text: reason }
        }
        const text = tr('editor.notices.createUnreachable', { path })
        useTreeStore.getState().setEditingError(text)
        notices().notice('error', text, path)
        return { ok: false, reason: 'network', path, text }
      }

      // Clear the input before anything re-renders the listing it was typed into.
      useTreeStore.getState().cancelEditing()
      await reads.refreshBranch(parent)
      // One level higher too: if this was the first thing in that folder, the
      // folder's own row above still says "nothing to expand".
      await reads.refreshListingOfParent(path)
      void client.invalidateQueries({ queryKey: queryKeys.fsStatus(folder()) })

      if (isDir) {
        // Expand it (empty now, ready for the next New file inside) and put the
        // roving focus on its row.
        useTreeStore.getState().setExpanded(path, true)
      }
      await revealRow(path, isDir)
      if (!isDir) await useEditorStore.getState().openFile(path)
      // The confirmation names what was made: the row may not show it yet (a
      // listing that has not re-rendered, a branch elsewhere).
      notices().notice('ok', tr('editor.notices.created', { path }), path)
      return { ok: true, path, dir: isDir }
    })()

    nameInFlight.current = run
    try {
      return await run
    } finally {
      nameInFlight.current = null
    }
  }

  // -- rename (which is also a move) -----------------------------------------

  async function submitRename(pending: TreeEditing): Promise<TreeWriteOutcome> {
    if (
      !pending ||
      useTreeStore.getState().editing !== pending ||
      pending.mode !== 'rename' ||
      !pending.path
    ) {
      return { ok: false, reason: 'no-input' }
    }
    if (nameInFlight.current) return nameInFlight.current

    const from = pending.path
    const parent = pending.parent
    const problem = validateRenameTarget(pending.value, { from, parent })
    if (problem) {
      useTreeStore.getState().setEditingError(problem)
      return { ok: false, reason: 'invalid-name', text: problem }
    }
    // A bare name stays in the row's folder; a typed path *is* the move.
    const to = renameTargetOf(String(pending.value), parent)

    const run = (async (): Promise<TreeWriteOutcome> => {
      // The server's answer decides both: its normalised target wins over what was
      // typed, and whether the path was a folder is its fact, not the row's.
      let target: string
      let isDir: boolean
      try {
        const body = await rename.mutateAsync({ from, to })
        target = body.to || to
        isDir = body.dir
      } catch (exc) {
        if (exc instanceof EndpointRefusal) {
          const reason = refusalReason(exc)
          // Both ends in the notice, because the row the user watched shows only one
          // of them; the field's line stays bare under the input that names both.
          useTreeStore.getState().setEditingError(reason)
          notices().notice('error', tr('editor.notices.renameRefused', { from, to, reason }), to)
          return { ok: false, reason: 'refused', from, to, text: reason }
        }
        const text = tr('editor.notices.renameUnreachable', { path: from })
        useTreeStore.getState().setEditingError(text)
        notices().notice('error', text, from)
        return { ok: false, reason: 'network', from, to, text }
      }

      useTreeStore.getState().cancelEditing()

      // The buffers first, for the reason stated at the top of this file.
      useEditorStore.getState().repointPath(from, target)

      // Whether the user had this folder *open* is read before the drop, because the
      // drop is what erases that answer. Re-expansion is this flow's job, not
      // `dropBranch`'s.
      const wasOpen = !!useTreeStore.getState().expanded[from]
      useTreeStore.getState().dropBranch(from)
      await Promise.all([parentOf(from), parentOf(target)].map((path) => reads.refreshBranch(path)))
      // One level higher at *both* ends: the folder moved into may have been an
      // empty branch (its row needs the arrow back), the one left may now be empty
      // (its row needs the arrow gone).
      await reads.refreshListingOfParent(from)
      await reads.refreshListingOfParent(target)

      if (isDir && wasOpen) useTreeStore.getState().setExpanded(target, true)
      await revealRow(target, isDir)

      void client.invalidateQueries({ queryKey: queryKeys.fsStatus(folder()) })
      notices().notice('ok', tr('editor.notices.renamed', { from, to: target }), target)
      return { ok: true, from, to: target, dir: isDir }
    })()

    nameInFlight.current = run
    try {
      return await run
    } finally {
      nameInFlight.current = null
    }
  }

  // -- the batch move --------------------------------------------------------

  async function submitMove(): Promise<TreeWriteOutcome> {
    const pending = useTreeStore.getState().movePrompt
    if (!pending) return { ok: false, reason: 'no-prompt' }
    if (moveInFlight.current) return moveInFlight.current

    const paths = [...pending.paths]
    const typed = (pending.value ?? '').trim()
    const problem = validateMoveDestination(typed, { parent: pending.parent })
    if (problem) {
      useTreeStore.getState().setMoveError(problem)
      return { ok: false, reason: 'invalid-destination', text: problem }
    }

    const run = (async (): Promise<TreeWriteOutcome> => {
      useTreeStore.getState().setMoveBusy(true)
      let body: FsMoveBatchPayload
      try {
        body = await move.mutateAsync({ paths, toParent: typed })
      } catch (exc) {
        const tree = useTreeStore.getState()
        tree.setMoveBusy(false)
        if (exc instanceof EndpointRefusal) {
          // The policy's words, "the folder is not there", "already there". The
          // notice names both ends the user typed; the field's line stays the bare
          // reason, under an input that names both ends already.
          const reason = refusalReason(exc)
          tree.setMoveError(reason)
          notices().notice(
            'error',
            tr('editor.notices.moveRefused', { count: paths.length, to: typed, reason }),
            typed,
          )
          return { ok: false, reason: 'refused', text: reason }
        }
        const text = tr('editor.notices.moveUnreachable', { count: paths.length })
        tree.setMoveError(text)
        notices().notice('error', text, paths[0] ?? null)
        return { ok: false, reason: 'network', text }
      }

      const moved = body.moved
      const toParent = body.to_parent || typed

      // The buffers first, then the tree forgets the row each one used to have.
      for (const item of moved) {
        useEditorStore.getState().repointPath(item.from, item.to)
        useTreeStore.getState().dropBranch(item.from)
      }

      // The listings the batch changed: the folder each file left and the one it
      // arrived in — normally exactly **two**, whichever way N goes. A re-list per
      // file is the drift this flow promises not to have.
      const folders = new Set<string>([toParent])
      for (const item of moved) folders.add(parentOf(item.from))
      await Promise.all([...folders].map((path) => reads.refreshBranch(path)))

      // And one level higher at *both* ends: the folder the files moved into may
      // have been listed as an empty branch (its row needs the arrow back), and the
      // one they left may now be empty. One path per end settles it: every `from`
      // shares one parent and every `to` shares `toParent`.
      const bothEnds = [moved[0]?.from, moved[moved.length - 1]?.to].filter(
        (path): path is string => !!path,
      )
      for (const path of bothEnds) await reads.refreshListingOfParent(path)

      // The prompt goes before anything else: a modal over a tree that is being
      // re-listed underneath it is the worst of both. The batch is spent — its rows
      // are elsewhere now, and marks pointing at paths no listing shows is how a
      // batch outlives its own rows.
      useTreeStore.getState().cancelMove()
      useTreeStore.getState().clearMarks()
      void client.invalidateQueries({ queryKey: queryKeys.fsStatus(folder()) })

      // **One** notice for the whole batch: N confirmations would bury the tab strip.
      notices().notice(
        'ok',
        moved.length === 1
          ? tr('editor.notices.movedOne', { to: toParent })
          : tr('editor.notices.movedMany', { count: moved.length, to: toParent }),
        toParent,
      )
      // The destination is opened so the user sees where the rows went, then the last
      // moved row is revealed — the row the eye is sent to.
      useTreeStore.getState().setExpanded(toParent, true)
      const last = moved[moved.length - 1]
      if (last) await revealRow(last.to, false)

      return { ok: true, to: toParent }
    })()

    moveInFlight.current = run
    try {
      return await run
    } finally {
      moveInFlight.current = null
    }
  }

  // The one name input, two modes: `mode` says which flow owns the answer, so the
  // two cannot disagree about what is being typed.
  const submitName = (pending: TreeEditing): Promise<TreeWriteOutcome> =>
    pending.mode === 'rename' ? submitRename(pending) : submitCreate(pending)

  return { submitName, submitCreate, submitRename, submitMove }
}
