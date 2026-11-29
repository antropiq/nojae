import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'

import { setWorkspace, useWorkspaceStore } from '../src/store/workspace'
import { installationKeyPrefixes, queryKeys, workspaceKeyPrefixes } from '../src/shared/api/keys'
import { withWorkspace } from '../src/shared/api/client'
import { queryClient } from '../src/app/query-client'

// ---------------------------------------------------------------------------
// A working-location switch, seen from the client.
//
// Since the switch became **this tab's** own, the tab holds a folder and every
// workspace-scoped read names it in its query key. That is what replaced the old
// re-root registry: nothing subscribes to a move any more. A holder of
// workspace-relative state selects the folder from the store, so a move gives it a
// new key — the state built on the old folder has no reader left — and the store
// invalidates the whole workspace-scoped group so no stale answer can be served.
//
// The bug the old suite existed for: the tree re-listed the new root while the tab
// strip still showed a file of the previous one, so the pane and the tree
// disagreed about which checkout was open. Every path the app holds is relative to
// the root, so `src/a.py` here and `src/a.py` there are two different files — a
// switch is therefore *not* a refresh. `refetch` re-reads the paths it already
// knows; a key change forgets them.
//
// The server's own rules for the switch (the deny-list, the 409 while a chat reply
// streams, the realpath canonicalisation) are asserted in tests/test_api.py.
// ---------------------------------------------------------------------------

const OLD_ROOT = '/w/newproj'
const NEW_ROOT = '/w/nojae'

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** The folder a recorded URL named, or '' when it named none. */
function workspaceOf(url: unknown): string {
  const search = String(url).split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) {
      return decodeURIComponent(pair.slice('workspace='.length))
    }
  }
  return ''
}

function routeOf(url: unknown): string {
  return String(url).split('?')[0] ?? ''
}

function askedFor(asked: readonly string[], route: string): string[] {
  return asked.filter((url) => routeOf(url) === route)
}

// The roots, because that is what a switch is: the *same* route answers
// differently once the server has moved. `README.md` exists in the old tree only,
// so a listing of the root that was just left can be told from the new one.
function stubRoots(asked: string[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      asked.push(String(url))
      const route = routeOf(url)
      const root = workspaceOf(url)
      if (route === '/api/fs/tree') {
        const entries =
          root === OLD_ROOT
            ? [{ name: 'README.md', path: 'README.md', dir: false, size: 8, mtime: 1000 }]
            : [{ name: 'src', path: 'src', dir: true, children: true, mtime: 2000 }]
        return jsonResponse({ path: '', workspace: root, entries, truncated: false })
      }
      if (route === '/api/fs/status') {
        // The old root is a checkout with a modified file; the new one is not a
        // repo at all. A mark of the root that was left must not survive the move.
        return root === OLD_ROOT
          ? jsonResponse({
              repo: true,
              entries: [{ path: 'README.md', kind: 'modified', comparable: true }],
            })
          : jsonResponse({ repo: false, entries: [] })
      }
      if (route === '/api/config') {
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      }
      if (route === '/api/workspace') {
        return jsonResponse({
          workspace: NEW_ROOT,
          default: '/srv/app',
          policy: null,
          hubs: {
            mcp: { installed: true, built: true },
            lsp: { installed: true, built: true },
            pool: {
              workspaces: [{ root: NEW_ROOT, state: 'live' }],
              limit: 4,
              atLimit: false,
              sentence: null,
            },
          },
        })
      }
      return jsonResponse({})
    }),
  )
}

function reset() {
  useWorkspaceStore.setState({
    workspace: OLD_ROOT,
    field: OLD_ROOT,
    installation: '',
    loading: false,
    saving: false,
    error: null,
    policy: null,
    policyNote: null,
    toolsRestarting: false,
    poolRefusal: null,
    booted: true,
  })
  window.sessionStorage.clear()
  window.localStorage.clear()
  queryClient.clear()
}

beforeEach(reset)

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
})

interface TreeAnswer {
  entries: { path: string }[]
}

interface StatusAnswer {
  repo: boolean
  entries: { path: string }[]
}

// The shape every workspace-scoped holder has in the target: the folder is
// selected from the store and travels into the key, so the read cannot be asked
// about a folder the tab is not on.
function useTree() {
  const root = useWorkspaceStore((s) => s.workspace)
  return useQuery<TreeAnswer>({
    queryKey: queryKeys.fsTree(root),
    queryFn: async () => (await fetch(withWorkspace('/api/fs/tree', root))).json(),
  })
}

function useGitStatus() {
  const root = useWorkspaceStore((s) => s.workspace)
  return useQuery<StatusAnswer>({
    queryKey: queryKeys.fsStatus(root),
    queryFn: async () => (await fetch(withWorkspace('/api/fs/status', root))).json(),
  })
}

// The catalogue holder: its key names no folder, so a move cannot reach it.
function useConfig() {
  return useQuery<{ models: unknown[] }>({
    queryKey: queryKeys.config(),
    queryFn: async () => (await fetch('/api/config')).json(),
  })
}

// The same cache the store invalidates: a holder that rendered against a copy of
// it would never see the move. `createElement` rather than JSX — this suite is a
// `.ts` file, because what it tests is the cache, not a component.
function wrapper({ children }: { children?: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children)
}

describe('a switch re-roots every workspace-scoped read', () => {
  it('the tree is listed for the new folder, and the old listing is let go', async () => {
    const asked: string[] = []
    stubRoots(asked)

    const { result } = renderHook(useTree, { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.entries[0]?.path).toBe('README.md')

    useWorkspaceStore.getState().setField(NEW_ROOT)
    await setWorkspace()

    // The holder's key moved with the store, so it asks again — and the request it
    // makes names the folder this tab moved to.
    await waitFor(() => expect(result.current.data?.entries[0]?.path).toBe('src'))
    const listings = askedFor(asked, '/api/fs/tree')
    expect(workspaceOf(listings[0] as string)).toBe(OLD_ROOT)
    // Nothing after the move asks about the folder that was left.
    for (const url of listings.slice(1)) {
      expect(workspaceOf(url)).toBe(NEW_ROOT)
    }
    // Nothing still reads the old root's listing: the entry is marked invalidated,
    // and the holder has moved to a key that names this tab's folder.
    expect(queryClient.getQueryState(queryKeys.fsTree(OLD_ROOT))?.isInvalidated).toBe(true)
    expect(queryClient.getQueryData(queryKeys.fsTree(NEW_ROOT))).toBeTruthy()
  })

  it('the git marks of the previous work tree go with the tabs', async () => {
    const asked: string[] = []
    stubRoots(asked)

    const { result } = renderHook(useGitStatus, { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.entries[0]?.path).toBe('README.md')

    useWorkspaceStore.getState().setField(NEW_ROOT)
    await setWorkspace()

    // The old answer is gone rather than kept: a row of the new root must not get
    // its marker, or its "View diff…" item, from a file elsewhere.
    await waitFor(() => expect(result.current.data?.repo).toBe(false))
    expect(result.current.data?.entries).toEqual([])
    const statuses = askedFor(asked, '/api/fs/status')
    expect(workspaceOf(statuses[0] as string)).toBe(OLD_ROOT)
    for (const url of statuses.slice(1)) {
      expect(workspaceOf(url)).toBe(NEW_ROOT)
    }
    expect(queryClient.getQueryState(queryKeys.fsStatus(OLD_ROOT))?.isInvalidated).toBe(true)
  })

  it('a late listing of the old root cannot repopulate the new tree', async () => {
    // The switch races the listings it did not start. In the old code the answer
    // landed in one shared tree and had to be thrown away by hand; here an answer
    // can only ever be written under the key that named the folder it was asked
    // about, so the new tree has no slot for it.
    const asked: string[] = []
    stubRoots(asked)

    const late = queryClient.fetchQuery({
      queryKey: queryKeys.fsTree(OLD_ROOT),
      queryFn: async () => {
        const res = await fetch(withWorkspace('/api/fs/tree', OLD_ROOT))
        return (await res.json()) as TreeAnswer
      },
    })

    useWorkspaceStore.getState().setField(NEW_ROOT)
    await setWorkspace()

    // The late answer lands under the key that asked for it — the old folder's.
    expect((await late).entries[0]?.path).toBe('README.md')
    // The folder this tab is on has no such answer: nothing wrote the old root's
    // rows into the new tree.
    expect(queryClient.getQueryData(queryKeys.fsTree(NEW_ROOT))).toBeUndefined()
  })

  it('names this tab folder on every listing it asks for', async () => {
    const asked: string[] = []
    stubRoots(asked)
    useWorkspaceStore.setState({ workspace: '/w/tab-a' })

    for (const path of ['', 'src']) {
      await queryClient.fetchQuery({
        queryKey: queryKeys.fsTree('/w/tab-a', path),
        queryFn: async () =>
          (await fetch(withWorkspace(`/api/fs/tree?path=${path}`, '/w/tab-a'))).json(),
      })
    }

    const listings = askedFor(asked, '/api/fs/tree')
    expect(listings).toHaveLength(2)
    for (const url of listings) {
      expect(workspaceOf(url)).toBe('/w/tab-a')
    }
  })
})

describe('the switch leaves the installation alone', () => {
  it('a catalogue read is not invalidated, so it is not re-read', async () => {
    const asked: string[] = []
    stubRoots(asked)

    const { result } = renderHook(useConfig, { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    useWorkspaceStore.getState().setField(NEW_ROOT)
    await setWorkspace()

    // Nothing re-asks: the models, the servers, the agents and the bullets are the
    // installation's, and a folder is not a reason for them to change.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(askedFor(asked, '/api/config')).toHaveLength(1)
    expect(queryClient.getQueryData(queryKeys.config())).toBeTruthy()
  })

  it('the two key groups stay disjoint, so a move cannot reach one from the other', () => {
    const workspaceKeys = [
      queryKeys.fsTree(NEW_ROOT),
      queryKeys.fsFile(NEW_ROOT, 'a.py'),
      queryKeys.fsStatus(NEW_ROOT),
      queryKeys.batchTasks(NEW_ROOT, 'FE'),
      queryKeys.mcp(NEW_ROOT),
      queryKeys.wizardScan(NEW_ROOT),
      queryKeys.workspace(NEW_ROOT),
    ]
    const installationKeys = [
      queryKeys.health(),
      queryKeys.config(),
      queryKeys.servers(),
      queryKeys.models(),
      queryKeys.agents(),
      queryKeys.promptHelpers(),
      queryKeys.terminal(),
      queryKeys.wizardCatalogue(),
    ]

    for (const key of workspaceKeys) {
      expect(
        workspaceKeyPrefixes.some((prefix) => prefix.every((part, i) => key[i] === part)),
      ).toBe(true)
      expect(
        installationKeyPrefixes.some((prefix) => prefix.every((part, i) => key[i] === part)),
      ).toBe(false)
    }
    for (const key of installationKeys) {
      expect(
        workspaceKeyPrefixes.some((prefix) => prefix.every((part, i) => key[i] === part)),
      ).toBe(false)
    }
  })
})
