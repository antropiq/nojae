import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { useQuickOpenStore } from '../src/store/quick-open'
import { useTreeStore } from '../src/store/tree'
import { setWorkspace, useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The quick-open store's state, driven through its own functions.
//
// The two rules this suite exists for: the list is re-read **on every open** (the
// opposite retention of the content search — the list must stay honest after renames and
// deletes), and a working-location switch empties query and list, because paths relative
// to a root that no longer exists are a lie.
//
// The server's own rules (the caps, the policy pruning) belong to
// `tests/test_editorfs_quickopen.py`; here the transport is a stubbed `fetch` and the
// payload is the contract read verbatim.
//
// The tree is imported for the selection `pick` publishes into; the tree's own behaviour
// is asserted in its own suite.
// ---------------------------------------------------------------------------

const state = () => useQuickOpenStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function payload(paths: string[], overrides: Record<string, unknown> = {}) {
  return { files: paths, fileCount: paths.length, truncated: false, ...overrides }
}

/** The candidate list the cache holds for one folder — the answer the dialog renders, read
 * where it lives rather than through a copy in the store. */
function listOf(folder: string): string[] | null {
  return queryClient.getQueryData<{ files: string[] }>(queryKeys.fsFiles(folder))?.files ?? null
}

function workspaceBody(root: string) {
  return {
    workspace: root,
    default: root,
    policy: null,
    mcpSettings: { state: 'absent', path: '', error: null },
    lspSettings: { state: 'absent', path: '', error: null },
    lspSettingsTemplate: { state: 'absent', path: '', error: null },
    hubs: { mcp: { installed: true, built: false }, lsp: { installed: true, built: false } },
  }
}

function stubRoutes(answer: (url: string) => Response | Promise<Response>): string[] {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      urls.push(key)
      return answer(key)
    }),
  )
  return urls
}

/** The routes a working-location switch touches: the boot read that answers the new
 * folder, the tree's listing of it, and the git marks. */
function switchRoutes(files?: () => Response | Promise<Response>): string[] {
  return stubRoutes((url) => {
    if (url.startsWith('/api/fs/files'))
      return files ? files() : jsonResponse(payload(['src/a.py']))
    if (url.startsWith('/api/workspace')) return jsonResponse(workspaceBody('/w/other'))
    if (url.startsWith('/api/fs/tree')) {
      return jsonResponse({
        path: '',
        workspace: '/w/other',
        entries: [{ name: 'src', path: 'src', dir: true, children: true, mtime: 1000 }],
        truncated: false,
      })
    }
    if (url.startsWith('/api/fs/status')) {
      return jsonResponse({
        repo: false,
        root: null,
        atToplevel: false,
        entries: [],
        truncated: false,
      })
    }
    return jsonResponse({})
  })
}

beforeEach(() => {
  useQuickOpenStore.setState({ query: '', status: 'idle', error: null, selected: 0 })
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
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  queryClient.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('load: the list is re-read on every open', () => {
  it('one request per open, and the payload is the contract verbatim', async () => {
    const urls = stubRoutes(() => jsonResponse(payload(['src/a.py', 'README.md'])))

    await state().load()

    expect(urls.filter((url) => url.startsWith('/api/fs/files'))).toHaveLength(1)
    expect(urls[0]).toBe('/api/fs/files?workspace=%2Fw%2Fdemo')
    expect(listOf('/w/demo')).toEqual(['src/a.py', 'README.md'])
    expect(state().status).toBe('ready')
    expect(state().error).toBeNull()
  })

  it('a close and a re-open cost a second request — the list stays honest', async () => {
    const urls = stubRoutes(() => jsonResponse(payload(['src/a.py'])))

    await state().load()
    await state().load()

    expect(urls.filter((url) => url.startsWith('/api/fs/files'))).toHaveLength(2)
    expect(listOf('/w/demo')).toEqual(['src/a.py'])
  })

  it('the query is kept across closes — re-opening shows the previous filter', async () => {
    stubRoutes(() => jsonResponse(payload([])))
    state().setQuery('redact')
    await state().load()
    await state().load()

    expect(state().query).toBe('redact')
  })

  it('a failed read is an error, not a silent empty list', async () => {
    stubRoutes(() => jsonResponse({ detail: 'no' }, false, 500))
    await state().load()

    expect(state().status).toBe('error')
    expect(state().error?.status).toBe(500)
    expect(state().error?.detail).toBe('no')
  })

  it('an unreachable API is named as never having arrived', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    await state().load()

    expect(state().status).toBe('error')
    expect(state().error?.status).toBe(0)
  })

  it('the truncated flag is the payload’s, not a client-side count', async () => {
    stubRoutes(() => jsonResponse(payload(['a.py'], { truncated: true, fileCount: 9000 })))
    await state().load()

    expect(
      queryClient.getQueryData<{ truncated: boolean }>(queryKeys.fsFiles('/w/demo'))?.truncated,
    ).toBe(true)
  })

  // The old holder needed its own generation token, because it hand-rolled the fetch.
  // Here the Query cache joins the two opens of one key into one walk, which is the same
  // promise with less work: no answer can land "after" a newer open of the same folder.
  it('two opens in a row are one walk, and both settle on it', async () => {
    let release!: (value: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    const urls = stubRoutes(() => gate)

    const first = state().load()
    const second = state().load()
    expect(state().status).toBe('loading')

    release(jsonResponse(payload(['fresh.py'])))
    await Promise.all([first, second])

    expect(urls.filter((url) => url.startsWith('/api/fs/files'))).toHaveLength(1)
    expect(listOf('/w/demo')).toEqual(['fresh.py'])
    expect(state().status).toBe('ready')
  })
})

describe('pick: the selection, and the caret answer', () => {
  it('publishes the path as the tree’s selection', () => {
    expect(state().pick('src/core/redact.py')).toBe(true)

    expect(useTreeStore.getState().selected?.path).toBe('src/core/redact.py')
    expect(useTreeStore.getState().selected?.name).toBe('redact.py')
  })

  it('a path the lazy tree has no listing of is still selected', () => {
    state().pick('docs/old/notes.md')

    expect(useTreeStore.getState().selected?.path).toBe('docs/old/notes.md')
    expect(useTreeStore.getState().selected?.name).toBe('notes.md')
  })

  it('prefers the loaded listing’s own size and mtime', () => {
    queryClient.setQueryData(queryKeys.fsTree('/w/demo', 'src'), {
      path: 'src',
      workspace: '/w/demo',
      truncated: false,
      entries: [{ name: 'a.py', path: 'src/a.py', dir: false, mtime: 1700, size: 2048 }],
    })

    state().pick('src/a.py')

    expect(useTreeStore.getState().selected).toEqual({
      path: 'src/a.py',
      name: 'a.py',
      size: 2048,
      mtime: 1700,
    })
  })

  it('an empty path is a no-op, never a selection', () => {
    expect(state().pick('')).toBe(false)
    expect(state().pick(null)).toBe(false)

    expect(useTreeStore.getState().selected).toBeNull()
  })
})

describe('a working-location switch empties the quick open', () => {
  it('forgets query, list, status and error', async () => {
    const urls = switchRoutes()
    state().setQuery('redact')
    await state().load()
    useQuickOpenStore.setState({ error: { status: 500, detail: 'no' }, selected: 3 })

    useWorkspaceStore.getState().setField('/w/other')
    await setWorkspace()

    expect(state().query).toBe('')
    expect(listOf('/w/demo')).toEqual(['src/a.py']) // the old folder's cache entry, unread
    expect(listOf('/w/other')).toBeNull()
    expect(state().status).toBe('idle')
    expect(state().error).toBeNull()
    expect(state().selected).toBe(0)

    // A switch re-roots and re-reads; it never asks for a new candidate list.
    expect(urls.filter((url) => url.startsWith('/api/fs/files'))).toHaveLength(1)
  })

  it('an answer that lands after the switch is dropped', async () => {
    let release!: (value: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    switchRoutes(() => gate)

    const inFlight = state().load()
    useWorkspaceStore.getState().setField('/w/other')
    await setWorkspace()
    release(jsonResponse(payload(['stale.py'])))
    await inFlight

    expect(state().status).toBe('idle')
    expect(listOf('/w/other')).toBeNull()
  })
})
