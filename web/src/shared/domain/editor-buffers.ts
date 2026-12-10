// The Editor's buffer records, as data: the tab kinds, the path rules they
// share, and the mapping from a `/api/fs` payload to a record.
//
// It is a domain module — pure functions over plain objects, no store and no
// fetch — because the same questions are asked from the store, from the tab strip
// and from the tree: *what is this tab's key?*, *is this path under that one?*,
// *how many buffers hold unsaved work?*. Answering them in one place is what keeps
// a renamed record's key, its label and its path from disagreeing.
//
// The tab strip is keyed by `key`, not by `path`: a file buffer and a diff of that
// same file are two tabs about one path, and must not overwrite each other. For a
// file record `key === path`; for a diff it is `diff:<path>`, a prefix no workspace
// path can have (the server normalises them and they never start with a
// scheme-like token). A preview and an image each have a prefix of their own, so a
// file buffer, its diff, its preview and its image are four tabs about one path
// that can never collide.

import type { FsDiffPayload, FsFilePayload } from '../api/schema/fs'

export type BufferKind = 'file' | 'diff' | 'preview' | 'image'
export type ConflictKind = 'stale' | 'deleted'

/** What the last click answered when it did not produce a buffer.
 *
 * `error` is a refusal (policy, size cap, missing) and `info` an answer that is
 * not an error — "binary file, 2.1 MB". It rides above whatever buffer is on
 * screen and clears on the next focus or close. */
export interface PaneMessage {
  path: string
  tone: 'error' | 'info'
  text: string
}

/** The one conflict on screen: the *active* buffer's, or null.
 *
 * Separate from the per-record flags so the dialog is about what the user is
 * looking at, while a buffer they are not looking at just carries its marker.
 * Unlike `message`, it survives the next click. */
export interface ConflictOnScreen {
  key: string
  kind: ConflictKind
  diskMtime: number | null
  raisedAt: number
}

export interface ConflictDetail {
  diskMtime: number | null
  bufferMtime: number | null
}

/** The fields every record carries, whichever kind it is. */
export interface RecordBase {
  kind: BufferKind
  /** The tab strip's key, derived from (kind, path) by `keyFor`. */
  key: string
  path: string
  name: string
  language: string
  truncated: boolean
  truncatedAt: number | null
}

/** An editable text buffer. */
export interface FileRecord extends RecordBase {
  kind: 'file'
  text: string
  /** The text as it was when this buffer was read (or last reloaded). A buffer is
   * dirty while `text` differs from it; an edit never moves the baseline, a reload
   * does. */
  baseline: string
  dirty: boolean
  /** Compared against /api/fs/stat, and the save guard sends it back as the
   * ifUnmodifiedSince token. */
  mtime: number | null
  size: number
  binary: boolean
  encoding: string
  /** What the freshness probe says against the disk: `stale` when the disk's mtime
   * moved, `deleted` when the path is gone. */
  stale: boolean
  deleted: boolean
  /** A conflict is the *marked* state that needs an answer: the disk moved and this
   * buffer is dirty, so one of the two copies is going to be lost. A clean buffer
   * whose file changed is `stale` but never in conflict. `conflictDetail` carries
   * both mtimes when a 409 raised it, `conflictAt` when it was raised. */
  conflict: ConflictKind | null
  conflictAt: number
  conflictDetail: ConflictDetail | null
  /** In flight to `PUT /api/fs/file`. Also the re-entrancy guard: a held Ctrl+S must
   * not fire a second save of the same buffer. */
  saving: boolean
  /** Bumped by a reload so the pane swaps the document. */
  reloadedAt: number
  /** Bumped by every *confirmed* save of this buffer, whichever affordance asked for
   * it: the record's own completion signal, and what the pane's diagnostics refresh
   * watches. A refused save never touches it — a save that failed is not a
   * completed save. */
  savedAt: number
  /** The count of real edits, rising only when the text really changed. The
   * diagnostics refresh debounces on it, so a burst of keystrokes is one settled
   * moment — never a request per keystroke. */
  editedAt: number
}

/** Two texts for one path — the committed side and the one on disk. */
export interface DiffRecord extends RecordBase {
  kind: 'diff'
  original: string
  modified: string
  /** `modified` | `added` | `untracked` | `deleted` | `renamed` | `conflict` | `clean` */
  status: string
  baseline: string
  renamedFrom: string | null
  /** Which affordance opened it: a conflict's Compare tab is dropped when the
   * conflict is answered, a git diff tab of the same path is the user's own. */
  source: 'git' | 'conflict'
}

/** A markdown file *rendered*: a snapshot, not a live buffer.
 *
 * A preview is not a buffer — no `dirty`, no `baseline`, no `conflict`, no save —
 * and every buffer rule filters `kind === 'file'`, so it is excluded from the dirty
 * count, the close prompt, the save path, the probe and the delete warning for
 * free. Do not widen any of those. */
export interface PreviewRecord extends RecordBase {
  kind: 'preview'
  /** What this render was made of: what the pane's note line quotes, and what a
   * refresh compares its new read against. */
  text: string
  html: string
  size: number
}

/** One workspace image, displayed from the server's byte route: also a
 * snapshot — a view tab, never a buffer, with no `dirty`, no save and no probe. */
export interface ImageRecord extends RecordBase {
  kind: 'image'
  /** `GET /api/fs/raw`'s URL, with the token baked in so the browser answers
   * it once per open tab. */
  url: string
  size: number
}

export type BufferRecord = FileRecord | DiffRecord | PreviewRecord | ImageRecord

/** The tree row a delete or a rename was asked for. */
export interface TreeRow {
  path?: string
  name?: string
  dir?: boolean
}

export type SaveReason =
  'not-savable' | 'truncated' | 'binary' | 'in-flight' | 'network' | 'conflict' | 'refused'

export interface SaveOutcome {
  ok: boolean
  reason?: SaveReason
  path?: string
  text?: string
}

export interface CloseOutcome {
  closed: boolean
  reason?: 'no-buffer' | 'in-flight' | 'confirm'
}

export interface DeleteOutcome {
  ok: boolean
  reason?: 'no-path' | 'network' | 'refused' | 'no-prompt'
  /** The path this outcome is about — the first of a set on success, the refusal on
   * failure. */
  path?: string
  /** The paths a *set* delete covered: every path on success, the ones that landed
   * before a refusal on failure. */
  paths?: string[]
  /** The paths that landed when a refusal stopped the rest of the set. */
  trashed?: string[]
  dir?: boolean
  entries?: number
  trashedTo?: string
  text?: string
}

// -- the path rules -----------------------------------------------------------

/** The parent of a path, spelled the way the server spells it ("" is the root). */
export function parentOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

/** True when `candidate` is the path itself or under it — the prefix rule a delete
 * uses to find every buffer whose file is about to be trashed, and the rule a folder
 * rename uses to re-point the buffers inside it. The trailing '/' is what keeps
 * `src/x.pyw` from matching `src/x.py`.
 *
 * A missing candidate (no open record, no tree selection) is not under anything:
 * callers pass optional chains, so one undefined must not turn a delete into a
 * TypeError. */
export function underPath(candidate: string | null | undefined, path: string): boolean {
  if (typeof candidate !== 'string') return false
  return candidate === path || candidate.startsWith(`${path}/`)
}

export function nameOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

/** A byte count as the pane says it: `binary file, 2.1 MB`. */
export function humanSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const DIFF_PREFIX = 'diff:'
const PREVIEW_PREFIX = 'preview:'
const IMAGE_PREFIX = 'image:'

export function diffKeyFor(path: string): string {
  return `${DIFF_PREFIX}${path}`
}

export function previewKeyFor(path: string): string {
  return `${PREVIEW_PREFIX}${path}`
}

export function imageKeyFor(path: string): string {
  return `${IMAGE_PREFIX}${path}`
}

/** The tab key for one record kind, *derived* from (kind, path): the only place that
 * spells the rule out, so a rename re-keys a record of any kind without a chain of
 * `kind ===` tests a fourth kind would silently fall through. */
export function keyFor(kind: BufferKind, path: string): string {
  if (kind === 'diff') return diffKeyFor(path)
  if (kind === 'preview') return previewKeyFor(path)
  if (kind === 'image') return imageKeyFor(path)
  return path
}

/** The chip's label. It says which file *and* what kind of tab it is, so two chips
 * for one path are never confusable when a long name is ellipsised. */
export function labelFor(kind: BufferKind, path: string): string {
  if (kind === 'diff') return `${nameOf(path)} (diff)`
  if (kind === 'preview') return `${nameOf(path)} (preview)`
  if (kind === 'image') return nameOf(path)
  return nameOf(path)
}

// -- the questions a strip of records answers ---------------------------------

/** How many buffers hold unsaved work: the Save-all button and the tab strip's title
 * ("3 unsaved"). Derived from the records it counts, so it cannot drift from them. */
export function dirtyCountOf(open: readonly BufferRecord[]): number {
  return open.filter((item) => item.kind === 'file' && item.dirty).length
}

/** Every record — file buffer, diff tab, preview or image — whose path is `path`
 * or sits under it. A diff tab counts: its row leaves the git listing and a
 * reveal of it would fail, so its chip would point at nothing. A preview and an
 * image go for the same reason — their file has no future. */
export function recordsUnder(open: readonly BufferRecord[], path: string): BufferRecord[] {
  return open.filter((item) => underPath(item.path, path))
}

/** Only file buffers can hold unsaved work, so that is what the delete warning
 * counts. */
export function fileRecordsUnder(open: readonly BufferRecord[], path: string): FileRecord[] {
  return open.filter(
    (item): item is FileRecord => item.kind === 'file' && underPath(item.path, path),
  )
}

// -- a payload, turned into a record ------------------------------------------

/** A `GET /api/fs/file` answer, turned into an editable buffer.
 *
 * The path the **server** normalised is the one the record is keyed by: a request
 * for `./src/a.py` and one for `src/a.py` are the same buffer. */
export function fileRecordFrom(body: FsFilePayload, asked: string): FileRecord {
  const path = body.path ?? asked
  const text = body.text ?? ''
  return {
    kind: 'file',
    key: path,
    path,
    name: nameOf(path),
    text,
    baseline: text,
    dirty: false,
    mtime: body.mtime ?? null,
    language: body.language ?? 'plaintext',
    size: body.size ?? text.length,
    binary: false,
    truncated: !!body.truncated,
    truncatedAt: body.truncatedAt ?? null,
    encoding: body.encoding ?? 'utf-8',
    stale: false,
    deleted: false,
    conflict: null,
    conflictAt: 0,
    conflictDetail: null,
    saving: false,
    reloadedAt: 0,
    savedAt: 0,
    editedAt: 0,
  }
}

/** A `GET /api/fs/diff` answer, turned into a read-only two-text tab. */
export function diffRecordFrom(body: FsDiffPayload, asked: string): DiffRecord {
  const path = body.path ?? asked
  return {
    kind: 'diff',
    key: diffKeyFor(path),
    path,
    name: labelFor('diff', path),
    original: body.original ?? '',
    modified: body.modified ?? '',
    language: body.language ?? 'plaintext',
    status: body.status ?? 'modified',
    baseline: body.baseline ?? 'head',
    renamedFrom: body.renamedFrom ?? null,
    truncated: !!body.truncated,
    truncatedAt: body.truncatedAt ?? null,
    source: 'git',
  }
}

/** A `GET /api/fs/file` answer plus the html the app's one renderer made of it,
 * turned into a preview tab. The renderer is passed in rather than called here:
 * this module stays pure and the sanitizer stays the caller's. */
export function previewRecordFrom(body: FsFilePayload, asked: string, html: string): PreviewRecord {
  const path = body.path ?? asked
  const text = body.text ?? ''
  return {
    kind: 'preview',
    key: previewKeyFor(path),
    path,
    name: labelFor('preview', path),
    text,
    html,
    language: body.language ?? 'plaintext',
    size: body.size ?? text.length,
    truncated: !!body.truncated,
    truncatedAt: body.truncatedAt ?? null,
  }
}

/** One workspace image's byte route, turned into a view tab. The URL carries
 * the token the caller stamped, so the browser answers it once per open tab. */
export function imageRecordFrom(path: string, url: string, size: number): ImageRecord {
  return {
    kind: 'image',
    key: imageKeyFor(path),
    path,
    name: labelFor('image', path),
    language: 'plaintext',
    url,
    size,
    truncated: false,
    truncatedAt: null,
  }
}

/** A conflict-sourced Compare tab: *my buffer* against the disk as it is now — the
 * opposite polarity of a git diff tab (there the right side is also disk), which is
 * why the record carries `source: 'conflict'` and the pane's note line says which is
 * which. */
export function conflictDiffRecord(
  path: string,
  disk: { text: string; language: string },
  bufferText: string,
): DiffRecord {
  return {
    kind: 'diff',
    key: diffKeyFor(path),
    path,
    name: labelFor('diff', path),
    // Left is disk, right is the buffer.
    original: disk.text,
    modified: bufferText,
    language: disk.language,
    status: 'modified',
    baseline: 'disk',
    source: 'conflict',
    renamedFrom: null,
    truncated: false,
    truncatedAt: null,
  }
}
