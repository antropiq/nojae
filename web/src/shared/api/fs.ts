// The `/api/fs/*` reads and writes, spelled once.
//
// Why a module and not call sites in the store: the folder a file request names is
// part of its identity (`queryKeys.fs*`), and the field that carries it is written
// once (`withWorkspace`). A store that built these URLs itself could get the key
// and the request to disagree — a read cached under one folder and answered about
// another. So the pair (key, fetcher) lives here, and the store only asks.
//
// Two kinds live side by side, and the difference is deliberate:
//
//   * the **cached** reads (the tree, the git marks, the quick-open candidates, a
//     search) are Query declarations: they answer a question the screen holds, and a
//     write invalidates exactly the key they name;
//   * the **one-shot** reads (a file's text, a diff, the freshness stat) are plain
//     calls. A buffer is not a cache — the read produces a record the user then
//     edits — and the stat probe must never be served a stored answer, because the
//     whole point of the tick is that the disk may have moved.
//
// Nothing here decides what an answer *means*: a refusal arrives as an
// `EndpointRefusal` carrying the server's own sentence and, for the save guard's
// 409, its object of two mtimes. The retry rule is the client's (transport failures
// only, one attempt inside a query), and a write is sent once.

import { apiGet, apiSend, parseResponse, withWorkspace } from './client'
import { queryKeys } from './keys'
import type { QueryDeclaration } from './queries'
import {
  fsCreateInput,
  fsDiffPayload,
  fsFilePayload,
  fsFilesPayload,
  fsMoveBatchInput,
  fsRenameInput,
  fsSaveInput,
  fsMoveBatchPayload,
  fsRenamePayload,
  fsSearchPayload,
  fsSessionFilesPayload,
  fsStatPayload,
  fsStatusPayload,
  fsTrashPayload,
  fsTreePayload,
  fsWritePayload,
  type FsDiffPayload,
  type FsFilePayload,
  type FsFilesPayload,
  type FsMoveBatchPayload,
  type FsRenamePayload,
  type FsSearchPayload,
  type FsSessionFilesPayload,
  type FsStatEntry,
  type FsStatusPayload,
  type FsTrashPayload,
  type FsTreePayload,
  type FsWritePayload,
  type WorkspaceBrowsePayload,
  workspaceBrowsePayload,
  workspaceMkdirPayload,
} from './schema/fs'

/** The whole text of one workspace-relative file. */
export async function readFsFile(root: string, path: string): Promise<FsFilePayload> {
  return parseResponse(
    fsFilePayload,
    await apiGet(withWorkspace(`/api/fs/file?path=${encodeURIComponent(path)}`, root)),
  )
}

/** The two sides of one file: `original` as of HEAD, `modified` as it sits on disk. */
export async function readFsDiff(root: string, path: string): Promise<FsDiffPayload> {
  return parseResponse(
    fsDiffPayload,
    await apiGet(withWorkspace(`/api/fs/diff?path=${encodeURIComponent(path)}`, root)),
  )
}

/** The freshness probe: `mtime`/`size`/`exists` for the exact paths held open.
 *
 * The key is the sorted path list, so two sets of open buffers never share an
 * answer and the order the strip happens to list them in is not part of it. */
export async function statFsPaths(root: string, paths: readonly string[]): Promise<FsStatEntry[]> {
  const query = paths.map((path) => `path=${encodeURIComponent(path)}`).join('&')
  const body = parseResponse(
    fsStatPayload,
    await apiGet(withWorkspace(`/api/fs/stat?${query}`, root)),
  )
  return body.paths
}

/** One whole buffer back to disk, guarded.
 *
 * `ifUnmodifiedSince` is the `mtime` the read handed out; **omitting** it skips the
 * server's guard, which only a deliberate overwrite may do — and the route logs a
 * token-less save for that reason, so the key is absent rather than null. A 409
 * arrives as an `EndpointRefusal` whose `body.detail` is the `{reason, diskMtime,
 * bufferMtime}` object — an answer to act on, not a sentence to read.
 *
 * The body is checked against `fsSaveInput` before it goes, like the tree's three
 * writes: the shape the route documents is the shape its guard reads. */
export async function saveFsFile(
  root: string,
  input: { path: string; text: string; ifUnmodifiedSince?: number },
): Promise<FsWritePayload> {
  const body = parseResponse(fsSaveInput, input)
  return parseResponse(
    fsWritePayload,
    await apiSend<unknown>(withWorkspace('/api/fs/file', root), body, 'PUT'),
  )
}

/** One file or one whole folder, moved to the trash by the server. */
export async function trashFsPath(root: string, path: string): Promise<FsTrashPayload> {
  const answer = await apiSend<unknown>(
    withWorkspace(`/api/fs/file?path=${encodeURIComponent(path)}`, root),
    undefined,
    'DELETE',
  )
  return parseResponse(fsTrashPayload, answer)
}

// -- the tree's three writes --------------------------------------------------
//
// Each body is validated before it is sent, because the shape the route documents
// is the shape the ancestor-chain gate reads: `create` carries the whole path of
// the thing, `rename` the whole target, and `move-batch` the sources plus the
// destination *folder* — the server joins each basename, so a client that joined
// one could hide a target the gate never saw.

// -- the image bytes route's URL --------------------------------------------

/** Image extensions `/api/fs/raw` serves — the client mirrors the server's
 *  table so a request that could not succeed is never built. */
const SERVED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif',
])

/**
 * Is this workspace path one of the served image extensions?
 *
 * The extension reads off the *name* (the last `/` segment), so a folder named
 * `x.png` never answers yes. Mirrors the server's own rule in
 * `editorfs.files.read_image_file`: a dotfile carries no extension, and the
 * match is case-insensitive.
 */
export function isServedImagePath(path: string | null | undefined): boolean {
  if (!path) return false
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return SERVED_IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

/**
 * The URL one workspace image's bytes are served from (`GET /api/fs/raw`).
 *
 * Same spelling rules as `fsImageRawUrl` — workspace-relative, never
 * scheme-bearing — without the folding step: this names the path itself, not a
 * reference resolved against a file's folder.
 */
export function fsRawImageUrl(root: string, path: string, token?: number): string {
  const url = withWorkspace(`/api/fs/raw?path=${encodeURIComponent(path)}`, root)
  return token === undefined ? url : `${url}&v=${token}`
}

/**
 * The URL a browser must fetch to display one markdown image reference, or
 * `null` to leave the reference as-is.
 *
 * Relative references are anchored on the previewed file's folder and folded
 * (`./`, `..`); anything else — an absolute path, a scheme-bearing reference
 * (`https:`, `data:`, ...), a `..` past the workspace root, a non-image
 * extension — answers `null`. Pure: no store, no fetch.
 */
export function fsImageRawUrl(root: string, filePath: string, reference: string): string | null {
  if (!reference || reference.startsWith('/')) return null
  // A scheme-bearing reference (`https:`, `data:`, a Windows `C:`) is not
  // workspace-relative; leading `//` is caught by the check above.
  if (/^[a-z][a-z0-9+.-]*:/i.test(reference)) return null
  const segments = filePath ? filePath.split('/').slice(0, -1) : []
  for (const segment of reference.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!segments.length) return null // would escape the workspace root
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  const joined = segments.join('/')
  const dot = joined.lastIndexOf('.')
  const extension = dot === -1 ? '' : joined.slice(dot).toLowerCase()
  if (!SERVED_IMAGE_EXTENSIONS.has(extension)) return null
  return withWorkspace(`/api/fs/raw?path=${encodeURIComponent(joined)}`, root)
}

/** `POST /api/fs/create` — one empty file, or one folder. */
export async function createFsPath(
  root: string,
  input: { path: string; dir: boolean },
): Promise<FsWritePayload> {
  const body = parseResponse(fsCreateInput, input)
  return parseResponse(
    fsWritePayload,
    await apiSend<unknown>(withWorkspace('/api/fs/create', root), body),
  )
}

/** `POST /api/fs/rename` — a rename, which is therefore also a move. */
export async function renameFsPath(
  root: string,
  input: { from: string; to: string },
): Promise<FsRenamePayload> {
  const body = parseResponse(fsRenameInput, input)
  return parseResponse(
    fsRenamePayload,
    await apiSend<unknown>(withWorkspace('/api/fs/rename', root), body),
  )
}

/** `POST /api/fs/move-batch` — every source of a batch, in **one** request. */
export async function moveFsBatch(
  root: string,
  input: { paths: string[]; toParent: string },
): Promise<FsMoveBatchPayload> {
  const body = parseResponse(fsMoveBatchInput, {
    paths: input.paths,
    to_parent: input.toParent,
  })
  return parseResponse(
    fsMoveBatchPayload,
    await apiSend<unknown>(withWorkspace('/api/fs/move-batch', root), body),
  )
}

// -- the cached reads: one key, one fetcher ----------------------------------

/** `GET /api/fs/tree` — one directory level, `path` relative to the folder. */
export function fsTreeQuery(root: string, path = ''): QueryDeclaration<FsTreePayload> {
  return {
    queryKey: queryKeys.fsTree(root, path),
    queryFn: async () =>
      parseResponse(
        fsTreePayload,
        await apiGet(withWorkspace(`/api/fs/tree?path=${encodeURIComponent(path)}`, root)),
      ),
  }
}

/** `GET /api/fs/status` — git's unstaged set for the whole tree, one call. */
export function fsStatusQuery(root: string): QueryDeclaration<FsStatusPayload> {
  return {
    queryKey: queryKeys.fsStatus(root),
    queryFn: async () =>
      parseResponse(fsStatusPayload, await apiGet(withWorkspace('/api/fs/status', root))),
  }
}

/** `GET /api/fs/session-files` — the changed set, split new/modified, one call. */
export function fsSessionFilesQuery(root: string): QueryDeclaration<FsSessionFilesPayload> {
  return {
    queryKey: queryKeys.fsSessionFiles(root),
    queryFn: async () =>
      parseResponse(
        fsSessionFilesPayload,
        await apiGet(withWorkspace('/api/fs/session-files', root)),
      ),
  }
}

/** `GET /api/fs/files` — the quick-open candidates, one bounded walk per dialog open. */
export function fsFilesQuery(root: string): QueryDeclaration<FsFilesPayload> {
  return {
    queryKey: queryKeys.fsFiles(root),
    queryFn: async () =>
      parseResponse(fsFilesPayload, await apiGet(withWorkspace('/api/fs/files', root))),
  }
}

/** `GET /api/fs/search` — one query inside one scope. The flags are part of the key:
 * the same words asked case-sensitively and case-insensitively are two answers. */
export function fsSearchQuery(
  root: string,
  scope: string,
  query: string,
  caseSensitive = false,
  regex = false,
): QueryDeclaration<FsSearchPayload> {
  return {
    queryKey: queryKeys.fsSearch(root, scope, query, caseSensitive, regex),
    queryFn: async () => {
      const params = new URLSearchParams({ path: scope, q: query })
      params.set('caseSensitive', String(caseSensitive))
      params.set('regex', String(regex))
      return parseResponse(
        fsSearchPayload,
        await apiGet(withWorkspace(`/api/fs/search?${params}`, root)),
      )
    },
  }
}

// -- the folder picker's one level -------------------------------------------
//
// A read of `/api/workspace/browse`: it names an **arbitrary** folder, not the
// tab's, so it is installation-scoped like the other `/api/workspace` calls — no
// workspace field goes on the request — and its key carries the *browsed* folder,
// so two different folders never share an answer and a folder move leaves none
// behind.

/** `GET /api/workspace/browse` — one absolute folder's immediate sub-folders. */
export function folderBrowseQuery(folder: string): QueryDeclaration<WorkspaceBrowsePayload> {
  return {
    queryKey: queryKeys.folderBrowse(folder),
    queryFn: async () =>
      parseResponse(
        workspaceBrowsePayload,
        await apiGet(`/api/workspace/browse?folder=${encodeURIComponent(folder)}`),
      ),
  }
}

/** `POST /api/workspace/mkdir` — one new sub-folder, the picker's Create gesture.
 *
 * Installation-scoped like the browse read: the browsed folder travels in the
 * body, never as a workspace field. A write, so it is sent once and answers the
 * new folder's canonical path — or throws the server's sentence on a refusal.
 */
export async function createFolder(parent: string, name: string): Promise<{ folder: string }> {
  return parseResponse(
    workspaceMkdirPayload,
    await apiSend('/api/workspace/mkdir', { folder: parent, name }),
  )
}
