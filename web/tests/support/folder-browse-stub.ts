// A stub of `GET /api/workspace/browse` — the picker's one level.
//
// Two things a browsing suite needs and must not spell twice: a fake server
// filesystem (a map of absolute folder → answer, one entry per level the walk
// reaches) and the record of the URLs the dialog asked for, so a suite can assert
// *what was read* — one level per request, or which folder was walked up to.
//
// The folders are the app's own fake ones, never machine paths.

import { vi } from 'vitest'

export interface BrowseFolder {
  name: string
  path: string
  children: boolean
}

/** A folder as the listing spells it. `path` is the row's own address. */
export function browseFolder(path: string, children = true): BrowseFolder {
  const name = path.replace(/\/+$/, '').split('/').pop() ?? path
  return { name, path, children }
}

/** The folder above one, or the drive top. */
export function parentOf(folder: string): string {
  if (folder === '/') return '/'
  return folder.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/'
}

/** One level, spelled as the route answers it — the shape the client reads. */
export function browseLevel(folder: string, folders: BrowseFolder[]) {
  return { folder, parent: parentOf(folder), folders, empty: folders.length === 0 }
}

/** A read's answer, or the server's refusal of it. */
export function answers(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as Response
}

/** The workspace read's answer for a folder: the canonical text it adopted. */
export function workspaceAnswer(workspace: string, installation: string): Response {
  return answers({ workspace, default: installation, policy: null })
}

export interface BrowseStubOptions {
  /** Every folder the walk can reach, keyed by the absolute path asked for. */
  levels?: Record<string, ReturnType<typeof browseLevel>>
  /** Folders the server refuses while browsing, with its own sentence. */
  refused?: Record<string, string>
  /** Any other route the surface makes: the bar's reads, the move gesture.
   * Returning `undefined` leaves the route answered with an empty body. */
  other?: (route: string, url: string) => Response | undefined | Promise<Response | undefined>
}

export interface BrowseStub {
  /** Every URL the surface fetched, in order. */
  readonly urls: string[]
  /** Every `POST /api/workspace/mkdir` body, in order. */
  readonly mkdirs: { folder: string; name: string }[]
}

/**
 * Answer `/api/workspace/browse` from `levels`, and hand the caller the record of
 * what was read. `POST /api/workspace/mkdir` lands the new folder in `levels`
 * unless `other` answers the route first, and every creation is recorded. Every
 * other route falls through to `other`, and to an empty answer when the suite
 * named none.
 */
export function stubFolderBrowse(options: BrowseStubOptions = {}): BrowseStub {
  const urls: string[] = []
  const mkdirs: { folder: string; name: string }[] = []
  const levels = { ...(options.levels ?? {}) }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      urls.push(key)
      const route = key.split('?')[0] ?? ''
      if (route === '/api/workspace/browse') {
        const folder = new URL(key, 'http://localhost').searchParams.get('folder') ?? ''
        const sentence = options.refused?.[folder]
        if (sentence) return answers({ detail: sentence }, 422)
        const answer = levels[folder]
        if (answer) return answers(answer)
        return answers({ detail: `Directory does not exist: ${folder}` }, 404)
      }
      if (route === '/api/workspace/mkdir') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { folder: string; name: string }
        mkdirs.push(body)
        const custom = await options.other?.(route, key)
        if (custom) return custom
        const level = levels[body.folder]
        if (!level) return answers({ detail: `Directory does not exist: ${body.folder}` }, 404)
        if (level.folders.some((entry) => entry.name === body.name)) {
          return answers({ detail: `Folder already exists: ${body.name}` }, 409)
        }
        const created = browseLevel(body.folder, [
          ...level.folders,
          browseFolder(`${body.folder.replace(/\/+$/, '')}/${body.name}`),
        ])
        levels[body.folder] = created
        return answers({ folder: `${body.folder.replace(/\/+$/, '')}/${body.name}` })
      }
      return options.other?.(route, key) ?? answers({})
    }),
  )
  return { urls, mkdirs }
}
