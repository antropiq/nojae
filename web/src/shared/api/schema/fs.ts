// The shapes of the `/api/fs/*` reads and writes.
//
// The backend declares no `response_model`, so this module *is* the contract for
// the Editor's file surface, written from what `src/core/editorfs` answers. Two
// of its distinctions are load-bearing for the stores:
//
//   * the read payload's `text` is **absent** for a binary file — `binary: true`
//     with no text key, so the pane can label the file instead of rendering
//     garbage. A schema that defaulted it to `''` would turn an answer into a
//     blank buffer;
//   * the save route's 409 answers an **object**, not a sentence, because the
//     client has to act on it (reload, or overwrite on purpose) and needs both
//     mtimes to name them.
//
// Optional keys are `.optional()` where the route omits them rather than sending
// null, and `.nullable()` where it sends null — `exactOptionalPropertyTypes`
// keeps those two states apart, which is what the freshness probe's "nothing to
// compare against" branch depends on.

import { z } from 'zod'

/** `GET /api/fs/file` — one whole text, plus the `mtime` both guards compare. */
export const fsFilePayload = z.object({
  /** The normalised path — the one a record is keyed by, never the spelling sent. */
  path: z.string(),
  size: z.number(),
  mtime: z.number(),
  /** The server's language id for the name; an unknown extension is `plaintext`. */
  language: z.string(),
  binary: z.boolean(),
  truncated: z.boolean(),
  encoding: z.string(),
  /** Only past the cap: the byte offset the read stopped at. */
  truncatedAt: z.number().optional(),
  /** Absent exactly when `binary` is true. */
  text: z.string().optional(),
})

/** One answer of `GET /api/fs/stat` — the freshness probe's per-path line. */
export const fsStatEntry = z.object({
  path: z.string(),
  /** A hidden name answers the same as an absent one: an observation of it is absence. */
  exists: z.boolean(),
  mtime: z.number().nullable(),
  size: z.number().nullable(),
  dir: z.boolean(),
})

export const fsStatPayload = z.object({ paths: z.array(fsStatEntry) })

/** `GET /api/fs/diff` — the two sides of one file, not a patch. */
export const fsDiffPayload = z.object({
  path: z.string(),
  language: z.string(),
  /** `modified` / `added` / `untracked` / `deleted` / `renamed` / `conflict` / `clean`. */
  status: z.string(),
  baseline: z.string(),
  repoRoot: z.string(),
  atToplevel: z.boolean(),
  binary: z.boolean(),
  truncated: z.boolean(),
  truncatedAt: z.number().optional(),
  renamedFrom: z.string().optional(),
  /** Absent for a binary answer: there are no sides to render. */
  original: z.string().optional(),
  modified: z.string().optional(),
})

/** The kinds `GET /api/fs/status` answers with — the server's `classify()`.
 *
 * An entry's `kind` stays a plain string rather than an enum: a kind this build
 * does not know is left unmarked, and must not break the whole read, because the
 * marks are a decoration the tree does not depend on. */
export const fsStatusKinds = [
  'modified',
  'added',
  'untracked',
  'deleted',
  'renamed',
  'conflict',
] as const

export type FsStatusKind = (typeof fsStatusKinds)[number]

/** One unstaged path of `GET /api/fs/status`. */
export const fsStatusEntry = z.object({
  path: z.string(),
  kind: z.string(),
  /** Is there a committed side to diff against? Untracked and added files have none. */
  comparable: z.boolean(),
  oldPath: z.string().optional(),
})

export const fsStatusPayload = z.object({
  repo: z.boolean(),
  root: z.string().nullable(),
  atToplevel: z.boolean(),
  entries: z.array(fsStatusEntry),
  truncated: z.boolean(),
})

/** `GET /api/fs/session-files` — the same changed set, split by the bullet it draws.
 *
 * The two groups arrive ready-sorted from the server (new first, each alphabetical),
 * so the control's count and the rows behind it are one answer and the browser
 * never re-orders git's list. `root` is not here: the session list names no
 * repository, it only asks what changed. */
export const fsSessionFilesPayload = z.object({
  repo: z.boolean(),
  atToplevel: z.boolean(),
  truncated: z.boolean(),
  new: z.array(fsStatusEntry),
  modified: z.array(fsStatusEntry),
})

/** One row of `GET /api/fs/tree` — one level per call, folders first. */
export const fsTreeEntry = z.object({
  name: z.string(),
  path: z.string(),
  dir: z.boolean(),
  mtime: z.number(),
  /** Only on a folder row: whether expanding it would show anything. */
  children: z.boolean().optional(),
  /** Only on a file row. */
  size: z.number().optional(),
})

export const fsTreePayload = z.object({
  path: z.string(),
  workspace: z.string(),
  entries: z.array(fsTreeEntry),
  truncated: z.boolean(),
})

/** One match of `GET /api/fs/search`. `line`/`column` are 1-based. */
export const fsSearchMatch = z.object({
  path: z.string(),
  line: z.number(),
  /** The start of the match, so the caret lands on what was searched for. */
  column: z.number(),
  snippet: z.string(),
  matchLength: z.number(),
})

export const fsSearchPayload = z.object({
  scope: z.string(),
  isFile: z.boolean(),
  matches: z.array(fsSearchMatch),
  /** Every match, including the rows the cap dropped. */
  matchCount: z.number(),
  filesScanned: z.number(),
  truncated: z.boolean(),
  skipped: z.object({ oversized: z.number(), binary: z.number() }),
  footerNote: z.string().nullable(),
})

/** `GET /api/fs/files` — the quick-open candidates, one walk per dialog open. */
export const fsFilesPayload = z.object({
  files: z.array(z.string()),
  /** Every candidate the walk reached, including the ones the cap dropped. */
  fileCount: z.number(),
  truncated: z.boolean(),
})

/** `GET /api/workspace/browse` — the picker's one level of an **absolute** folder.
 *
 * Written from what the route answers: folders only, one level, dot-folders and
 * restricted-path children already pruned server-side. `parent` is the folder
 * above — the drive top answers itself as its parent, so a walk-up loop has a
 * fixed point — and `children` says whether opening a row would show anything.
 * Symlinked folders are listed where they land, so `path` is always walkable.
 */
export const workspaceBrowseFolder = z.object({
  name: z.string(),
  path: z.string(),
  /** "Opening it will show something" — the chevron's fact, not a deeper read. */
  children: z.boolean(),
})

export const workspaceBrowsePayload = z.object({
  /** The **resolved** folder the read answered about. */
  folder: z.string(),
  parent: z.string(),
  folders: z.array(workspaceBrowseFolder),
  empty: z.boolean(),
})

/** `POST /api/workspace/mkdir` — the picker's Create folder answers the new folder. */
export const workspaceMkdirPayload = z.object({
  /** The **resolved** path of the folder that was just created. */
  folder: z.string(),
})

/** `PUT /api/fs/file`, `POST /api/fs/create` — the shape a write re-baselines on.
 *
 * `backedUp` is the save route's own word for "the copy this replaced still
 * exists": saves keep backups, and the promise is stated by the answer rather than
 * assumed by the client. A create answers `dir` and no `backedUp`, so each caller
 * reads only the key its own route sends. */
export const fsWritePayload = z.object({
  path: z.string(),
  size: z.number(),
  mtime: z.number(),
  backedUp: z.boolean().optional(),
  dir: z.boolean().optional(),
})

/** The 409 a stale `mtime` token answers: numbers to act on, not prose to read. */
export const fsSaveConflict = z.object({
  reason: z.literal('stale'),
  path: z.string(),
  diskMtime: z.number(),
  bufferMtime: z.number(),
})

/** `DELETE /api/fs/file` — the batch the copy landed in, and what it held. */
export const fsTrashPayload = z.object({
  path: z.string(),
  dir: z.boolean(),
  trashedTo: z.string(),
  entries: z.number(),
})

/** `POST /api/fs/rename` */
export const fsRenamePayload = z.object({
  from: z.string(),
  to: z.string(),
  dir: z.boolean(),
  size: z.number(),
  mtime: z.number(),
})

/** `POST /api/fs/move-batch` — one entry per path that landed. */
export const fsMoveBatchPayload = z.object({
  moved: z.array(z.object({ from: z.string(), to: z.string(), mtime: z.number() })),
  to_parent: z.string(),
})

/** The body `PUT /api/fs/file` takes. `ifUnmodifiedSince` is the read's `mtime`.
 *
 * The token is **absent, not null**: the route treats the two the same, and logs a
 * save that carries none, because the client always has one to send. */
export const fsSaveInput = z.object({
  path: z.string(),
  text: z.string(),
  ifUnmodifiedSince: z.number().optional(),
})

// The three write bodies the tree sends. They mirror the Pydantic models in
// `src/api/routes/inputs.py`, and the field names are the server's: `to_parent`
// travels as spelled, because the route — not the client — joins each basename to
// it, which is what keeps the ancestor-chain gate honest.

/** `POST /api/fs/create` — the whole path of the thing, and what kind. */
export const fsCreateInput = z.object({
  path: z.string().min(1),
  dir: z.boolean(),
})

/** `POST /api/fs/rename` — `to` is a whole target path, so a move is this route. */
export const fsRenameInput = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
})

/** `POST /api/fs/move-batch` — the sources, and the destination folder ("" is the root). */
export const fsMoveBatchInput = z.object({
  paths: z.array(z.string().min(1)).min(1),
  to_parent: z.string(),
})

export type FsFilePayload = z.infer<typeof fsFilePayload>
export type FsStatEntry = z.infer<typeof fsStatEntry>
export type FsStatPayload = z.infer<typeof fsStatPayload>
export type FsDiffPayload = z.infer<typeof fsDiffPayload>
export type FsStatusEntry = z.infer<typeof fsStatusEntry>
export type FsStatusPayload = z.infer<typeof fsStatusPayload>
export type FsSessionFilesPayload = z.infer<typeof fsSessionFilesPayload>
export type FsTreeEntry = z.infer<typeof fsTreeEntry>
export type FsTreePayload = z.infer<typeof fsTreePayload>
export type FsSearchMatch = z.infer<typeof fsSearchMatch>
export type FsSearchPayload = z.infer<typeof fsSearchPayload>
export type FsFilesPayload = z.infer<typeof fsFilesPayload>
export type FsWritePayload = z.infer<typeof fsWritePayload>
export type FsSaveConflict = z.infer<typeof fsSaveConflict>
export type FsTrashPayload = z.infer<typeof fsTrashPayload>
export type FsRenamePayload = z.infer<typeof fsRenamePayload>
export type FsMoveBatchPayload = z.infer<typeof fsMoveBatchPayload>
export type FsSaveInput = z.infer<typeof fsSaveInput>
export type FsCreateInput = z.infer<typeof fsCreateInput>
export type FsRenameInput = z.infer<typeof fsRenameInput>
export type FsMoveBatchInput = z.infer<typeof fsMoveBatchInput>
export type WorkspaceBrowseFolder = z.infer<typeof workspaceBrowseFolder>
export type WorkspaceBrowsePayload = z.infer<typeof workspaceBrowsePayload>
