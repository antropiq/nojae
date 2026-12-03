// The shared harness for the workspace tree's suites.
//
// The tree is lazy and reads the server through Query, so every case here drives a
// stubbed `fetch` answering `/api/fs/tree` (one listing per folder) and the other
// `/api/fs/*` reads the navigator can reach. The listings are a *function*, so a
// case can let the disk change between two listings — which is the whole story the
// refresh cases tell.

import { vi } from 'vitest'
import { queryClient } from '../../src/app/query-client'
import type { FsTreeEntry } from '../../src/shared/api/schema/fs'
import { parentOf } from '../../src/shared/domain/editor-buffers'
import { useEditorStore } from '../../src/store/editor'
import { useNoticesStore } from '../../src/store/notices'
import { useSessionStore } from '../../src/store/session'
import { useTreeStore } from '../../src/store/tree'
import { useWorkspaceStore } from '../../src/store/workspace'

/** One folder's children, as the server spells them. */
export type FixtureEntry = FsTreeEntry

/** The disk the tree browses: `extra` appears between the two listings. */
export interface Disk {
  extra: boolean
}

export function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** The listings of the demo workspace, read at request time. */
export function demoListings(disk: Disk): (path: string) => FixtureEntry[] {
  return (path: string) => {
    if (path === 'src')
      return [{ name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 }]
    if (path === 'empty') return []
    if (path !== '') return []
    const root: FixtureEntry[] = [
      { name: 'src', path: 'src', dir: true, children: true, mtime: 1000 },
      // A folder the listing says has nothing to expand: the row's `children` flag
      // is the only thing that decides whether a chevron is drawn, so it is the
      // flag a create inside that folder makes wrong.
      { name: 'empty', path: 'empty', dir: true, children: false, mtime: 1000 },
      { name: 'notes.md', path: 'notes.md', dir: false, size: 4, mtime: 1000 },
      { name: 'todo.txt', path: 'todo.txt', dir: false, size: 4, mtime: 1000 },
    ]
    if (disk.extra) {
      root.push({ name: 'agent.py', path: 'agent.py', dir: false, size: 4, mtime: 2000 })
    }
    return root
  }
}

/** One work tree's status answer, as a case spells it. */
export interface StubStatus {
  repo: boolean
  root?: string | null
  atToplevel?: boolean
  truncated?: boolean
  entries: { path: string; kind: string; comparable: boolean }[]
}

/** A git query that *failed*: a status and, optionally, the server's own sentence.
 * Kept apart from a `StubStatus` with no entries, because "the work tree is clean"
 * and "git could not run" are two different answers. */
export interface StubStatusFailure {
  status: number
  detail?: string
}

export interface StubOptions {
  listings?: (path: string) => FixtureEntry[]
  status?: StubStatus | undefined
  statusFailure?: StubStatusFailure | undefined
  workspace?: string
  /** The body of `GET /api/fs/file` for one path, so a case can open a buffer whose
   * text and mtime it controls. */
  file?: (path: string) => { text?: string; mtime?: number; binary?: boolean }
  /** Answers a write (`POST`/`PUT`/`DELETE`). Returning null falls through to the
   * default empty answer, so a case only spells the route it cares about. A promise
   * lets a case hold the answer open, which is how the in-flight rule is tested. */
  write?: (url: string, init?: RequestInit) => Response | Promise<Response> | null
}

export interface RecordedCall {
  url: string
  method: string
  body?: string
}

/** Records every request the tree makes and answers the fs routes. */
export function stubTreeRoutes(options: StubOptions = {}): RecordedCall[] {
  const listings = options.listings ?? (() => [])
  const fallbackWorkspace = options.workspace ?? '/work/machine/demo'
  const calls: RecordedCall[] = []
  const param = (key: string, url: string) =>
    decodeURIComponent(new URL(url, 'http://local').searchParams.get(key) ?? '')

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : undefined
      calls.push(body === undefined ? { url: key, method } : { url: key, method, body })
      if (method !== 'GET') {
        const answer = options.write?.(key, init)
        if (answer) return answer
      }
      if (key.startsWith('/api/fs/status')) {
        if (options.statusFailure) {
          const { status, detail } = options.statusFailure
          return jsonResponse(detail === undefined ? {} : { detail }, false, status)
        }
        return jsonResponse(
          options.status ?? {
            repo: true,
            root: fallbackWorkspace,
            atToplevel: true,
            entries: [],
            truncated: false,
          },
        )
      }
      if (key.startsWith('/api/fs/tree')) {
        const path = param('path', key)
        // The payload names the folder the request was about, which is what the
        // tree adopts as its root label — so a re-keyed request answers with the
        // new folder, not the one the fixture was written for.
        const asked = new URL(key, 'http://local').searchParams.get('workspace')
        return jsonResponse({
          path,
          workspace: asked === null ? fallbackWorkspace : decodeURIComponent(asked),
          entries: listings(path),
          truncated: false,
        })
      }
      if (key.startsWith('/api/fs/file')) {
        const asked = param('path', key)
        const body = options.file?.(asked) ?? {}
        return jsonResponse({
          path: asked,
          text: body.text ?? '# Title\n',
          language: 'markdown',
          size: (body.text ?? '# Title\n').length,
          mtime: body.mtime ?? 1000,
          binary: body.binary ?? false,
          truncated: false,
          encoding: 'utf-8',
        })
      }
      if (key.startsWith('/api/fs/diff')) {
        return jsonResponse({
          path: param('path', key),
          language: 'markdown',
          status: 'modified',
          baseline: 'head',
          repoRoot: fallbackWorkspace,
          atToplevel: true,
          binary: false,
          truncated: false,
          original: 'before\n',
          modified: 'after\n',
        })
      }
      return jsonResponse({})
    }),
  )
  return calls
}

/** How many recorded calls name this route prefix. */
export function callsTo(calls: readonly RecordedCall[], prefix: string): number {
  return calls.filter((call) => call.url.startsWith(prefix)).length
}

/** The recorded calls whose URL is exactly this route, ignoring the workspace field
 * every request carries. */
export function routeCalls(calls: readonly RecordedCall[], route: string): RecordedCall[] {
  return calls.filter((call) => call.url.split('?')[0] === route)
}

/** The body of the first recorded call to this route, parsed. */
export function sentBody(calls: readonly RecordedCall[], route: string): unknown {
  const body = routeCalls(calls, route)[0]?.body
  return body === undefined ? null : JSON.parse(body)
}

/** The entry a path refers to, read straight out of the tree's own cache — the
 * lookup the navigator would hand the store. */
export function cachedEntryFor(path: string): FixtureEntry | null {
  if (path === '') {
    return { name: 'demo', path: '', dir: true, mtime: 0, children: true }
  }
  const body = queryClient.getQueryData<{ entries: FixtureEntry[] }>([
    'fs',
    'tree',
    useWorkspaceStore.getState().workspace,
    parentOf(path),
  ])
  return body?.entries.find((item) => item.path === path) ?? null
}

/** Back to an empty tree over `workspace`, with no buffers and no notices. */
export function resetTree(workspace = ''): void {
  useTreeStore.setState({
    expanded: { '': true },
    limits: {},
    focused: '',
    selected: null,
    marked: [],
    markAnchor: null,
    editing: null,
    movePrompt: null,
  })
  useWorkspaceStore.setState({ workspace, field: workspace, booted: true })
  useEditorStore.setState({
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
  })
  useNoticesStore.getState().clear()
  useSessionStore.getState().setActiveView('editor')
  queryClient.clear()
}
