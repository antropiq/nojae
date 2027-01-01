// The Editor's open buffers: the state behind the Editor tab's code pane.
//
// One store like every other screen's: the open buffers, the active tab and what the
// pane should say live *here*, so a view switch (`display: none`) keeps them and
// Monaco only renders and disposes a view (invariant 8).
//
// This file is the buffers and the tabs. The guarded save, the freshness probe and
// the conflict that answers them are `store/editor-writes.ts`, composed into the
// same store below — one store, because the records those actions mutate are the
// ones the tab strip renders.
//
// `dirty` lives on the record, not on Monaco: the pane reuses one editor model across
// every buffer, so Monaco's own flag would be lost on a tab switch. Comparing `text`
// against the `baseline` it was read with survives that switch.
//
// The tree's `selected` and this `active` are deliberately separate: they diverge
// exactly when a click is refused (binary, over the size cap), which is when one
// shared value would lie about what is on screen.
//
// The scroll line and the caret each tab remembers are Monaco's own serialized view
// state, filed here by tab key: the surface that produces them is a component that
// mounts and unmounts, and the memory outlives it.
//
// The record shapes, the key/label rules and the payload-to-record mapping are in
// `shared/domain/editor-buffers.ts`; the requests are in `shared/api/fs.ts`.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import { tr } from '../shared/i18n'
import { describeRefusal, EndpointRefusal } from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import {
  fsRawImageUrl,
  isServedImagePath,
  readFsDiff,
  readFsFile,
  trashFsPath,
} from '../shared/api/fs'
import type { FsStatEntry } from '../shared/api/schema/fs'
import {
  diffKeyFor,
  diffRecordFrom,
  dirtyCountOf,
  fileRecordFrom,
  fileRecordsUnder,
  humanSize,
  imageKeyFor,
  imageRecordFrom,
  keyFor,
  labelFor,
  nameOf,
  previewKeyFor,
  previewRecordFrom,
  recordsUnder,
  underPath,
  type BufferRecord,
  type CloseOutcome,
  type DeleteOutcome,
  type DiffRecord,
  type FileRecord,
  type ImageRecord,
  type PaneMessage,
  type PreviewRecord,
  type SaveOutcome,
  type TreeRow,
} from '../shared/domain/editor-buffers'
import { renderMarkdown } from '../shared/render/markdown'
import { nextPreviewImageToken, rewritePreviewImages } from '../shared/render/preview-images'
import { editorWritesSlice } from './editor-writes'
import type { EditorSliceGet, EditorSliceSet, EditorSnapshot, EditorStore } from './editor-types'
import { noticeForPath, useNoticesStore } from './notices'
import { useWorkspaceStore } from './workspace'

export type {
  BufferKind,
  BufferRecord,
  CloseOutcome,
  ConflictKind,
  ConflictOnScreen,
  DeleteOutcome,
  DiffRecord,
  FileRecord,
  ImageRecord,
  PaneMessage,
  PreviewRecord,
  SaveOutcome,
  TreeRow,
} from '../shared/domain/editor-buffers'
export type { EditorBuffersSlice, EditorSnapshot, EditorStore } from './editor-types'

// How long a buffer may be trusted before the pane asks again. The component that
// mounts the pane owns the tick (one poll owner); this is its interval. Mirrors the
// patchable caps in `editorfs.constants`, so a test can shorten it.
export const FRESHNESS_POLL_MS = 5000

// The tick itself, owned by the module that owns the interval (invariant 3). The
// pane says when the answer can be read; this is the one timer, so a second mount
// of the Editor subtree can never run a second poll.
let probeTimer: ReturnType<typeof setInterval> | null = null

/** Start the freshness tick, and ask once at once. Idempotent. */
export function startFreshnessProbe(intervalMs: number = FRESHNESS_POLL_MS): void {
  if (probeTimer !== null) return
  probeTimer = setInterval(() => void useEditorStore.getState().probeOpenFiles(), intervalMs)
  void useEditorStore.getState().probeOpenFiles()
}

/** Stop it. A background poll of a pane nobody is looking at is a request cost with
 * no reader. */
export function stopFreshnessProbe(): void {
  if (probeTimer === null) return
  clearInterval(probeTimer)
  probeTimer = null
}

// How long the server keeps a trashed path, quoted in the delete confirmation. The
// mirror of `editorfs.constants.TRASH_RETENTION_DAYS`: the *question* is asked before
// the request exists, so the promise has to be statable client-side. The server's
// answer names the folder it actually used.
export const TRASH_RETENTION_DAYS = 30

// Where a delete files the copy: the workspace's reserved folder, the mirror of
// `editorfs.constants.TRASH_SUBDIR`, same "asked before the request exists" reasoning
// as TRASH_RETENTION_DAYS. The label is only a *folder name*: the exact batch is the
// route's `trashedTo`, and `.nojae` is hidden from the tree, so the pane can never
// open either one. `/api/policy` publishes the real reserved name if this mirror ever
// needs to stop being one.
export const TRASH_FOLDER = '.nojae/trash'

export const useEditorStore = create<EditorStore>()((set: EditorSliceSet, get: EditorSliceGet) => {
  // The folder every fs request of this tab names, read at call time. A move needs no
  // handler here: the paths are relative to it, and the store forgets its buffers when
  // it happens.
  const workspace = () => useWorkspaceStore.getState().workspace
  const notices = () => useNoticesStore.getState()

  function patch(next: Partial<EditorSnapshot>): void {
    set(next)
  }

  // The one record writer. It re-reads the record by key at write time, so a mutation
  // can never be built on a reference an earlier step has already replaced.
  function mutate(key: string, change: (record: BufferRecord) => BufferRecord): void {
    set((state) =>
      state.open.some((item) => item.key === key)
        ? { open: state.open.map((item) => (item.key === key ? change(item) : item)) }
        : {},
    )
  }

  function fileChange(key: string, change: (record: FileRecord) => FileRecord): void {
    mutate(key, (item) => (item.kind === 'file' ? change(item) : item))
  }

  function recordForKey(key: string): BufferRecord | null {
    return get().open.find((item) => item.key === key) ?? null
  }

  function fileRecordFor(key: string): FileRecord | null {
    const record = recordForKey(key)
    return record?.kind === 'file' ? record : null
  }

  // The *file* buffer for a path, or null. Diff and preview tabs are deliberately not
  // found here: the tree's "Close" item means "close that file's buffer", and such a
  // tab must not make that promise true.
  function recordFor(path: string): FileRecord | null {
    return fileRecordFor(path)
  }

  function diffRecordFor(path: string): DiffRecord | null {
    const record = recordForKey(diffKeyFor(path))
    return record?.kind === 'diff' ? record : null
  }

  function previewRecordFor(path: string): PreviewRecord | null {
    const record = recordForKey(previewKeyFor(path))
    return record?.kind === 'preview' ? record : null
  }

  function imageRecordFor(path: string): ImageRecord | null {
    const record = recordForKey(imageKeyFor(path))
    return record?.kind === 'image' ? record : null
  }

  // Render for a preview record: the app's one renderer, then the file-preview
  // image rewrite — the one step that anchors relative image references on the
  // previewed file. The chat and the tool previews never pass through here.
  function renderPreviewHtml(text: string, path: string): string {
    const html = renderMarkdown(text, { mermaid: true })
    return rewritePreviewImages(html, workspace(), path, nextPreviewImageToken())
  }

  // -- opening a buffer -------------------------------------------------------

  // The read route's answers in the pane's own words: 422 deny/escape, 413 over the
  // cap, 404 gone, 400 a directory all carry a server-written reason, which reads as
  // "this file is protected", not as a broken tab.
  function refusalMessage(path: string, exc: unknown): PaneMessage {
    if (exc instanceof EndpointRefusal) {
      return {
        path,
        tone: 'error',
        text: describeRefusal(exc.body, tr('editor.notices.couldNotOpen', { status: exc.status })),
      }
    }
    return {
      path,
      tone: 'error',
      text: tr('editor.notices.apiUnreachable', { error: String(exc) }),
    }
  }

  // A binary answer is not an error — the file is fine, it is just not text. No tab
  // chip: there is nothing to render and nothing to keep open.
  function binaryMessage(path: string, size: number | null | undefined): PaneMessage {
    return { path, tone: 'info', text: tr('editor.notices.binary', { size: humanSize(size) }) }
  }

  // Fetch and append-or-focus. A path that is already open is *focused*, not refetched:
  // a refetch would jump the scroll position for no benefit, and the freshness question
  // belongs to the stat probe rather than to every click.
  //
  // A served image extension routes to the byte tab instead: an image is not text,
  // so the text read behind it would only answer `binary` — and the tree's click,
  // quick-open, definition jump and WorkBench handoff all come through here.
  async function openFile(path: string): Promise<FileRecord | ImageRecord | null> {
    if (!path) return null
    if (isServedImagePath(path)) return get().openImage(path)
    const existing = recordFor(path)
    if (existing) {
      patch({ active: path, message: null })
      get().syncConflict()
      return existing
    }
    patch({ loading: true, message: null })
    try {
      const body = await readFsFile(workspace(), path)
      if (body.binary) {
        patch({ message: binaryMessage(path, body.size) })
        return null
      }
      const record = fileRecordFrom(body, path)
      set((state) => ({ open: [...state.open, record], active: record.key }))
      get().syncConflict()
      return record
    } catch (exc) {
      patch({ message: refusalMessage(path, exc) })
      return null
    } finally {
      patch({ loading: false })
    }
  }

  // Fetch and append-or-focus the *diff* of a path, on the tab keyed `diff:<path>`. The
  // pane offers this only for a file git reports as comparable, so there is always a
  // committed side; the server's answer is what the tab renders, never a local guess.
  async function openDiff(path: string): Promise<DiffRecord | null> {
    if (!path) return null
    const key = diffKeyFor(path)
    const existing = recordForKey(key)
    if (existing) {
      patch({ active: key, message: null })
      return existing as DiffRecord
    }
    patch({ loading: true, message: null })
    try {
      const body = await readFsDiff(workspace(), path)
      if (body.binary) {
        // The same honest answer as a file click: a diff of two opaque blobs is not
        // something to render, and the message says why.
        patch({ message: { path, tone: 'info', text: tr('editor.notices.binaryDiff') } })
        return null
      }
      const record = diffRecordFrom(body, path)
      set((state) => ({ open: [...state.open, record], active: key }))
      return record
    } catch (exc) {
      patch({
        message:
          exc instanceof EndpointRefusal
            ? {
                path,
                tone: 'error',
                text: describeRefusal(
                  exc.body,
                  tr('editor.notices.couldNotReadDiff', { status: exc.status }),
                ),
              }
            : {
                path,
                tone: 'error',
                text: tr('editor.notices.apiUnreachable', { error: String(exc) }),
              },
      })
      return null
    } finally {
      patch({ loading: false })
    }
  }

  // Fetch and show a markdown file *rendered*, through the app's one renderer: a
  // sibling surface in the same pane, because the bundled monaco ESM build ships no
  // markdown preview widget and rendering through anything else would fork the app's
  // markdown rules.
  //
  // The record owns a **snapshot**: `text` and `html` are computed once, from the one
  // read that opened the tab. That buys no re-render on keystrokes and no debounce, and
  // it is why a preview is deliberately outside the freshness probe — the refresh is
  // the user's instead, so re-picking **Preview** on an existing tab *re-reads and
  // re-renders* it and resets the panel's scroll position (a rendered DOM has no model
  // to restore it from).
  //
  // Deliberately *not* reachable as a tree selection: the menu's Preview item calls
  // this directly, because publishing a selection would make the pane open the Monaco
  // buffer beside it.
  async function openPreview(path: string): Promise<PreviewRecord | null> {
    if (!path) return null
    const existing = previewRecordFor(path)
    if (existing) {
      patch({ active: existing.key, message: null })
      // …then read again: focus *and* refresh, the user's own staleness answer.
      return refreshPreview(existing)
    }
    patch({ loading: true, message: null })
    try {
      const body = await readFsFile(workspace(), path)
      if (body.binary) {
        patch({ message: binaryMessage(path, body.size) })
        return null
      }
      const record = previewRecordFrom(body, path, renderPreviewHtml(body.text ?? '', path))
      set((state) => ({ open: [...state.open, record], active: record.key }))
      return record
    } catch (exc) {
      patch({ message: refusalMessage(path, exc) })
      return null
    } finally {
      patch({ loading: false })
    }
  }

  // Re-read the file behind an open preview and re-render it. A read that fails or
  // turns out binary leaves the *existing* render standing: half a preview is worse
  // than a stale one, and a refusal is a message line, not the disappearance of what
  // the user was reading.
  async function refreshPreview(record: PreviewRecord): Promise<PreviewRecord> {
    try {
      const body = await readFsFile(workspace(), record.path)
      if (body.binary) {
        patch({ message: binaryMessage(record.path, body.size) })
        return record
      }
      const next = previewRecordFrom(
        body,
        record.path,
        renderPreviewHtml(body.text ?? '', record.path),
      )
      mutate(next.key, () => next)
      return next
    } catch (exc) {
      patch({ message: refusalMessage(record.path, exc) })
      return record
    }
  }

  // Open a workspace image as its own tab: the bytes are the server's byte
  // route's job, so there is no fetch and no refusal path here — a route that
  // cannot serve the file (gone, over the image cap, a policy refusal) surfaces
  // on the image element itself as a broken picture. An already-open image is
  // *focused*, not re-read: the token keeps the URL stable while it is open.
  async function openImage(path: string): Promise<ImageRecord | null> {
    if (!path) return null
    const existing = imageRecordFor(path)
    if (existing) {
      patch({ active: existing.key, message: null })
      return existing
    }
    // The token is the cache-buster: baked into the record's URL, so the browser
    // answers it once for as long as the tab is open.
    const record = imageRecordFrom(
      path,
      fsRawImageUrl(workspace(), path, nextPreviewImageToken()),
      0,
    )
    set((state) => ({ open: [...state.open, record], active: record.key }))
    return record
  }

  // -- tabs -------------------------------------------------------------------

  // Close one tab by its key — the shared half of close/focus, so the neighbour rule is
  // written once for every kind.
  function closeTab(key: string): void {
    const index = get().open.findIndex((item) => item.key === key)
    if (index === -1) return
    const record = get().open[index]
    if (!record) return
    const wasFile = record.kind === 'file'
    set((state) => ({ open: state.open.filter((item) => item.key !== key) }))
    // The tab's remembered scroll line and caret go with it: the memory is per open
    // buffer, not a document store, and the path may come back as another file's.
    rememberViewState(key, null)
    // The message belongs to the click that produced it, not to whatever buffer is on
    // screen now. A *conflict* lives on the record, so closing a conflicted buffer
    // answers it — discarding the buffer is a choice the user made on purpose, not
    // something to warn them about twice.
    patch({ message: null })
    // A *file* buffer going away ends the work its write feedback was about, so the
    // notices about that path leave with it. A diff tab is a view, not a buffer: closing
    // it leaves the file (and its unsaved edits) standing, so it dismisses nothing.
    if (wasFile) notices().dismissForPath(record.path)
    if (get().active !== key) return
    // Focus the neighbour, the way a browser closes a tab: the one to the left when
    // there was one, otherwise the new first tab, otherwise empty.
    const remaining = get().open
    const next = remaining[index - 1] ?? remaining[0] ?? null
    patch({ active: next ? next.key : null })
    get().syncConflict()
  }

  // Every close gesture — the chip's ×, the middle-click, Ctrl+W, the tree's "Close" —
  // goes through here rather than `closeTab` directly, because a dirty buffer's edits
  // live only in this page: there is no trash can behind a closed tab, so this prompt
  // is the last line of defence. A clean buffer and any diff tab close on the spot.
  function requestCloseTab(key: string): CloseOutcome {
    const record = recordForKey(key)
    if (!record) return { closed: false, reason: 'no-buffer' }
    if (record.kind === 'file' && record.saving) return { closed: false, reason: 'in-flight' }
    if (record.kind === 'file' && record.dirty) {
      patch({ closePrompt: { key: record.key, name: record.name } })
      return { closed: false, reason: 'confirm' }
    }
    closeTab(key)
    return { closed: true }
  }

  // Cancel is the default answer of that dialog: a destructive default in a confirm is a
  // bug. Nothing moves.
  function cancelClose(): void {
    patch({ closePrompt: null })
  }

  // Discard, said plainly because it is what it is: the buffer is dropped and with it
  // the only copy of the edits.
  function discardClose(): void {
    const prompt = get().closePrompt
    patch({ closePrompt: null })
    if (prompt) closeTab(prompt.key)
  }

  // Save, and close only if the save actually landed. When it did not — a reply
  // streaming, the disk having moved — the buffer stays open and the refusal is shown
  // instead: closing would throw the work away, which is the one thing this dialog
  // exists to prevent.
  async function saveAndClose(): Promise<SaveOutcome | null> {
    const prompt = get().closePrompt
    if (!prompt) return null
    const result = await get().saveFile(prompt.key)
    patch({ closePrompt: null })
    if (!result.ok) return result
    closeTab(prompt.key)
    return result
  }

  // Close the *file* buffer for a path (a diff tab of the same path is a different tab
  // and stays open).
  //
  // A preview tab of that path stays open too, and that is the promise, not an
  // oversight: the tree's `Close` means "that file's buffer" — the same promise a diff
  // refuses to make. A rendered snapshot has no buffer to close, and it is dismissed by
  // its own ×.
  function closeFile(path: string): void {
    requestCloseTab(path)
  }

  function closeDiff(path: string): void {
    closeTab(diffKeyFor(path))
  }

  function focusTab(key: string): void {
    if (!recordForKey(key)) return
    // The conflict on screen follows the buffer on screen: another tab's conflict is not
    // a dialog about what is being read now.
    patch({ active: key })
    get().syncConflict()
    // Switching to an open buffer is a new intent: a refusal or a binary note from an
    // earlier click stops being relevant to what is on screen.
    patch({ message: null })
  }

  function focusFile(path: string): void {
    focusTab(path)
  }

  // Apply an edit from Monaco to the active buffer. Only reached in read_write mode.
  // The baseline is untouched, so `dirty` is exactly "differs from what was read" — an
  // edit that types its way back to the original clears the dot.
  //
  // `text` is what the Monaco model reports, line endings included: the model takes its
  // EOL from the file it was loaded with and a save sends this string back verbatim, so
  // the server never has to normalise anything.
  function updateText(path: string, text: string): void {
    const record = recordFor(path)
    if (!record || record.text === text) return
    fileChange(record.key, (item) => ({
      ...item,
      text,
      size: text.length,
      dirty: text !== item.baseline,
      // The counter the pane's diagnostics refresh debounces on: a monotonically rising
      // number of *real edits* of this buffer. It rises only here, and only when the
      // text really changed — the guard above makes that true.
      editedAt: item.editedAt + 1,
    }))
  }

  // -- the per-tab view state --------------------------------------------------

  // Scroll line and caret belong to Monaco's view model, which `setModel` throws away
  // with the model it held. Monaco publishes exactly the pair `saveViewState` /
  // `restoreViewState` for this and the value is a plain serialisable object, so the
  // store files it under the tab key and hands it back when that buffer comes on
  // screen. Nothing here re-derives a scroll offset: the only facts kept are Monaco's
  // own.
  function viewStateFor(key: string): unknown {
    return get().viewStates[key] ?? null
  }

  function rememberViewState(key: string, state: unknown): void {
    set((current) => {
      const viewStates = { ...current.viewStates }
      if (state === null || state === undefined) delete viewStates[key]
      else viewStates[key] = state
      return { viewStates }
    })
  }

  // -- delete: the tree asks, this layer answers -------------------------------

  // The route's rules are the server's (see DELETE /api/fs/file); what lives here is the
  // client's half of the promise: *nothing* is deleted on one gesture, and when a
  // delete lands, no tab is left pointing at a path in the trash. Every open record
  // whose path is the deleted one *or sits under it* closes — its file has no future,
  // so a confirm for each would only negotiate with a fact. One exception, and it is
  // information rather than an extra dialog: the single dialog says how many dirty
  // buffers will be lost, unsaved edits being the one thing the trash cannot bring back.

  // Ask. `rows` are the tree rows ({ path, name, dir }) the gesture covers — the
  // marked set when the focused row is part of it, otherwise the row the user
  // looked at. Every one is what the dialog names, so a multi-selection deletes as
  // a set rather than as its first row.
  function requestDelete(rows: TreeRow | readonly TreeRow[]) {
    const list = (Array.isArray(rows) ? rows : [rows]).filter((row) => row?.path)
    if (!list.length) return { deleted: false, reason: 'no-path' }
    const open = get().open
    patch({
      deletePrompt: {
        paths: list.map((row) => ({
          path: row.path as string,
          name: row.name ?? nameOf(row.path as string),
          dir: !!row.dir,
        })),
        dirtyBuffers: [
          ...new Set(
            list.flatMap((row) =>
              fileRecordsUnder(open, row.path as string)
                .filter((item) => item.dirty)
                .map((item) => item.key),
            ),
          ),
        ].length,
      },
    })
    return { deleted: false, reason: 'confirm' }
  }

  // Cancel is the default answer of that dialog too — the destructive one is the second
  // button, so Esc, the backdrop and Enter-on-first-focus all keep the file.
  function cancelDelete(): void {
    patch({ deletePrompt: null })
  }

  // The one function that deletes; the dialog's Delete button and nothing else calls
  // it. Whether the path was a file or a folder is the server's answer (`dir` in the
  // payload), never a guess from the row — it may predate a change on disk.
  //
  // State first, like every other mutation here: earlier refusals about this path are
  // dismissed before the request, so the stack never shows the *previous* delete as news
  // about this one. On success the records under the path close, the tree's cached
  // listings and the git marks are invalidated through their query keys, and the
  // confirmation names the trash folder the server used plus the retention the dialog
  // promised. On refusal nothing moves and the server's sentence is the notice.
  async function trashPath(path: string): Promise<DeleteOutcome> {
    if (!path) return { ok: false, reason: 'no-path' }
    notices().dismissForPath(path)
    let refusal: EndpointRefusal | null = null
    let body: Awaited<ReturnType<typeof trashFsPath>> | null = null
    try {
      body = await trashFsPath(workspace(), path)
    } catch (exc) {
      if (exc instanceof EndpointRefusal) refusal = exc
    }

    if (refusal) {
      // The connector's words, the deny-list's words, "not there", "a symlink": all are
      // the server's sentences, shown as it wrote them, prefixed by what was attempted.
      const text = tr('editor.notices.deleteRefused', {
        path,
        reason: describeRefusal(
          refusal.body,
          tr('editor.notices.requestRefused', { status: refusal.status }),
        ),
      })
      notices().notice('error', text, path)
      return { ok: false, reason: 'refused', path, text }
    }
    if (!body) {
      const text = tr('editor.notices.deleteUnreachable', { path })
      notices().notice('error', text, path)
      return { ok: false, reason: 'network', text }
    }

    // A trashed *folder* leaves its cached listings, everything below them and their
    // expanded flags behind — that is the tree's own bookkeeping (`dropBranch`), not
    // this layer's. What the buffers need is the git marks asked for again, and only
    // the listings the row left are re-fetched by the caller that owns the tree.
    for (const record of recordsUnder(get().open, path)) closeTab(record.key)
    void queryClient.invalidateQueries({ queryKey: queryKeys.fsStatus(workspace()) })

    const trashedTo = body.trashedTo ?? ''
    notices().notice(
      'ok',
      tr('editor.notices.deleted', { path }) +
        (trashedTo
          ? tr('editor.notices.deletedKept', { where: trashedTo, days: TRASH_RETENTION_DAYS })
          : ''),
      path,
    )
    return { ok: true, path, dir: !!body.dir, entries: body.entries ?? 0, trashedTo }
  }

  // The dialog's destructive answer, as a *set*: one request per path, in order, so
  // a multi-selection deletes as one gesture. The first refusal stops the set — the
  // rest of the paths are not deleted behind an answer the user has not seen — and
  // the paths that landed are named in the answer so the caller can do its tree
  // bookkeeping per path.
  async function trashPaths(paths: readonly string[]): Promise<DeleteOutcome> {
    const settled = paths.filter((item) => !!item)
    if (!settled.length) return { ok: false, reason: 'no-path' }
    let entries = 0
    let trashedTo = ''
    for (const path of settled) {
      const result = await trashPath(path)
      if (!result.ok) {
        const outcome: DeleteOutcome = {
          ok: false,
          path,
          trashed: settled.slice(0, settled.indexOf(path)),
        }
        if (result.reason) outcome.reason = result.reason
        if (result.text) outcome.text = result.text
        return outcome
      }
      entries += result.entries ?? 0
      trashedTo = result.trashedTo ?? trashedTo
    }
    return { ok: true, path: settled[0] as string, paths: settled, dir: false, entries, trashedTo }
  }

  // The dialog's destructive answer. The prompt is cleared before the request so the
  // dialog is gone while the tree re-lists — a modal over a changing tree is the worst
  // of both.
  async function confirmDelete(): Promise<DeleteOutcome> {
    const prompt = get().deletePrompt
    patch({ deletePrompt: null })
    if (!prompt) return { ok: false, reason: 'no-prompt' }
    return trashPaths(prompt.paths.map((row) => row.path))
  }

  // -- rename: re-pointing everything that holds a path -------------------------

  // The route's rules are the server's (see POST /api/fs/rename); what lives here is the
  // app's own view of the moved path. Two things hold a path in this layer — the open
  // records and the active tab key — and a rename that updates only the row on disk
  // leaves both lying. (The tree's cached listings and the git marks are query keys and
  // re-key themselves.) `from` matches a record exactly or as a folder prefix
  // (`from + '/'`), the subtree rule a delete also uses — a *folder* rename needs it,
  // since the buffers under it each name the full path themselves.
  //
  // Nothing else on a record moves: a rename does not touch content, so `text`,
  // `baseline`, `dirty` and — the load-bearing one — `mtime` stay as they were. That is
  // why this is a re-key, not a close-and-reopen.
  function repointPath(from: string, to: string): number {
    if (!from || !to || from === to) return 0
    const renamed = get().open.filter((item) => underPath(item.path, from))
    // Read *before* the rewrite below: `active` is an old key, and after the loop
    // that key exists nowhere, so what it named has to be resolved while the keys
    // still say what the old keys said.
    const activeKey = get().active
    const active = activeKey === null ? null : recordForKey(activeKey)
    // The active record's new address, derived the same way the records' is — by
    // (kind, path), not by carrying a stale reference whose key was replaced.
    const activeNewKey = active
      ? keyFor(
          active.kind,
          underPath(active.path, from) ? to + active.path.slice(from.length) : active.path,
        )
      : null
    for (const record of renamed) {
      const newPath = to + record.path.slice(from.length)
      // A file's key is its path; a diff's is `diff:` + it and a preview's is
      // `preview:` + it. Both are *derived* (keyFor/labelFor), so a record of any
      // kind re-keys and re-names with its tab kind intact — an inline
      // `kind === 'diff' ? … : …` here would leave a renamed preview keyed at the
      // old path while its `path` moved, and the pane would lose it.
      mutate(record.key, (item) => ({
        ...item,
        path: newPath,
        key: keyFor(item.kind, newPath),
        name: labelFor(item.kind, newPath),
      }))
    }
    // `active` is a *key*, so it travels with the record it names — otherwise the
    // pane loses the buffer it is showing while the strip still lists it.
    if (activeKey !== null) {
      patch({
        active:
          activeNewKey && get().open.some((item) => item.key === activeNewKey)
            ? activeNewKey
            : null,
      })
    }

    // The notice stack is about paths too, and a path that has moved stops being the
    // address of anything: a *refusal* is about a buffer the user still holds, so it
    // re-points at the new path; a *confirmation* of a past mutation names the path it
    // happened at, and the move just un-named it, so it goes away rather than lying.
    notices().repointNotices(from, to)
    get().syncConflict()
    return renamed.length
  }

  // The Editor tab's open paths are relative to the working location, so a new root
  // makes every one of them name nothing: `src/a.py` here and `src/a.py` there are two
  // different files, and a tab that keeps showing one while the tree browses the other
  // is the bug this prevents. So all tabs close with the old root, and with them the
  // state pointing at them: the conflict on screen, the close confirm, the probe's
  // complaint and the remembered carets.
  //
  // A dirty buffer is the one real cost, and it is *reported* rather than negotiated:
  // `requestCloseTab` offers to save one tab at a time, and neither answer exists any
  // more — the path it would save to belongs to the folder just left. The loss gets one
  // line naming how many buffers carried work only this page held.
  //
  // A delete confirmation is cleared rather than left open: its Delete button would now
  // destroy a *different* folder's file that no one asked about.
  function forgetWorkspaceBuffers({ workspace: movedTo = '' }: { workspace?: string } = {}): void {
    const dirty = dirtyCountOf(get().open)
    // A copy, because `closeTab` shrinks `open` while this walks it.
    for (const record of [...get().open]) closeTab(record.key)
    patch({
      closePrompt: null,
      deletePrompt: null,
      message: null,
      probeError: null,
      viewStates: {},
    })
    if (dirty > 0) {
      // After the closes on purpose: `closeTab` dismisses the notices about a path that
      // stopped being work in progress, and this one has to survive them. No path is
      // attached — it is about the tabs, which are gone.
      notices().notice(
        'warn',
        tr('editor.notices.workspaceSwitched', {
          to: movedTo ? tr('editor.notices.workspaceSwitchedTo', { where: movedTo }) : '',
          tabs:
            dirty === 1
              ? tr('editor.notices.oneTab')
              : tr('editor.notices.tabsClosed', { count: dirty }),
        }),
      )
    }
  }

  function clearMessage(): void {
    patch({ message: null })
  }

  return {
    open: [],
    active: null,
    loading: false,
    message: null,
    probeError: null,
    closePrompt: null,
    deletePrompt: null,
    conflict: null,
    conflictDismissedAt: 0,
    viewStates: {},

    openFile,
    openDiff,
    openPreview,
    openImage,
    closeFile,
    closeDiff,
    closeTab,
    requestCloseTab,
    cancelClose,
    discardClose,
    saveAndClose,
    requestDelete,
    cancelDelete,
    confirmDelete,
    trashPath,
    trashPaths,
    buffersUnder: (path: string) => fileRecordsUnder(get().open, path),
    repointPath,
    focusFile,
    focusTab,
    updateText,
    recordFor,
    recordForKey,
    diffRecordFor,
    previewRecordFor,
    diffKeyFor,
    previewKeyFor,
    viewStateFor,
    rememberViewState,
    refusalFor: (path: string) => noticeForPath(useNoticesStore.getState().notices, path),
    clearMessage,
    forgetWorkspaceBuffers,

    // The write slice: the guarded save, the freshness probe, the conflict.
    ...editorWritesSlice(set, get),
  }
})

// The active *file* buffer's record, or null. A diff tab and a preview tab are records
// but not *buffers*: they hold no live text a server could analyse. Read from the
// active tab rather than from a DOM event, because a chip click, a tree click, an arrow
// key on the strip and a close that reveals its neighbour all move that one value.
//
// Exported because the status bar and the diagnostics readouts both ask "which buffer is
// on screen", and a second spelling of that question is how a field starts describing
// the tab that was just closed.
export function activeBufferOf(
  snapshot: Pick<EditorSnapshot, 'active' | 'open'>,
): FileRecord | null {
  if (!snapshot.active) return null
  const record = snapshot.open.find((item) => item.key === snapshot.active)
  return record && record.kind === 'file' ? record : null
}

/** The path of the buffer on screen, or null. */
export function activeBufferPathOf(
  snapshot: Pick<EditorSnapshot, 'active' | 'open'>,
): string | null {
  return activeBufferOf(snapshot)?.path ?? null
}

/** The refusal a path currently carries, for a badge that has to explain a dead Ctrl+S
 * where the user is looking. */
export function refusalFor(path: string): ReturnType<typeof noticeForPath> {
  return noticeForPath(useNoticesStore.getState().notices, path)
}

// The one holder of workspace-relative *store* state that a query-key change cannot
// forget for it: the open buffers are not a cache, they are the user's unsaved work.
// A move gives every read a new key and the tree re-roots itself, but a tab naming
// `src/a.py` would go on showing one folder's file while the tree browsed another's.
// So this store subscribes to the folder and closes its own tabs — the replacement
// for the old keyed re-root registry, with no `register*` call that can be forgotten.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  const movedTo = state.workspace
  lastWorkspace = movedTo
  useEditorStore.getState().forgetWorkspaceBuffers({ workspace: movedTo })
})

// A reload or a closed tab with a dirty buffer loses work that exists nowhere else,
// so the browser asks first. The separation from the terminal's own `pagehide`
// teardown is the point: this listener may be cancelled by the user choosing to
// stay, and staying must *not* have torn down a shell.
//
// Registered once per module rather than per component: the pane is a lazy subtree
// that mounts and unmounts, and the question outlives any one view of it.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (dirtyCountOf(useEditorStore.getState().open) === 0) return
    // The standard shape: preventDefault plus a returnValue, which is what makes
    // the browsers that honour it show their own "Leave this site?" prompt.
    event.preventDefault()
  })
}

export { underPath, dirtyCountOf, parentOf, humanSize } from '../shared/domain/editor-buffers'

export type { FsStatEntry }
