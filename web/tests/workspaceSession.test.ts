import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { cleanup, renderHook, waitFor } from '@testing-library/react'

import {
  AGENT_STORAGE_KEY,
  TOOLS_RESTARTING,
  WORKSPACE_STORAGE_KEY,
  loadWorkspace,
  locationNote,
  setToolsRestarting,
  setWorkspace,
  useWorkspaceStore,
} from '../src/store/workspace'
import { withWorkspace } from '../src/shared/api/client'
import { queryKeys, workspaceKeyPrefixes } from '../src/shared/api/keys'
import type { ReservedFileState } from '../src/shared/api/schema/workspace'
import { queryClient } from '../src/app/query-client'

// ---------------------------------------------------------------------------
// The tab's own memory of its folder.
//
// Four promises, and each is a way the feature could silently regress:
//
// * the storage is **`sessionStorage`** — a reload keeps the folder, a new tab
//   does not inherit one, a closed tab forgets it. A `localStorage` here would
//   make the folder browser-wide, which is the exact bug the feature fixes;
// * **the folder is part of the query key**, and the field's name is spelled in
//   `shared/api/` only — the typed replacement for `withWorkspace(url)`;
// * a **refusal is an answer**: the previous folder stays and the server's
//   sentence is shown — never a silent substitution of another folder;
// * the **boot read** takes the stored folder, or the installation folder the
//   server reports, and a stored folder that no longer resolves is reported and
//   left in place.
//
// The server's own rules (what makes a folder a workspace, the refusals) are
// asserted in tests/test_api.py and tests/test_workspace_seam.py; nothing here
// re-litigates them, because the client holds no validation rule of its own.
// ---------------------------------------------------------------------------

const INSTALL = '/srv/app'

const state = () => useWorkspaceStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function workspacePayload({
  workspace = INSTALL,
  policy = null as ReservedFileState | null,
  hubs = {
    mcp: { installed: true, built: false },
    lsp: { installed: true, built: false },
  },
} = {}) {
  return {
    workspace,
    default: INSTALL,
    policy,
    mcpSettings: { state: 'absent', path: '', error: null },
    lspSettings: { state: 'absent', path: '', error: null },
    lspSettingsTemplate: { state: 'absent', path: '', error: null },
    hubs,
  }
}

// Records every URL the store asks for, and answers `/api/workspace` with
// `answer` — a payload, or a `[body, status]` pair for a refusal.
function stubWorkspaceRead(answer?: unknown | [unknown, number]): string[] {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      urls.push(String(url))
      if (Array.isArray(answer)) return jsonResponse(answer[0], false, answer[1])
      return jsonResponse(answer ?? workspacePayload())
    }),
  )
  return urls
}

function reset() {
  // The whole slice, so a field a case did not mention cannot leak into the next.
  useWorkspaceStore.setState({
    workspace: '',
    field: '',
    installation: '',
    loading: false,
    saving: false,
    error: null,
    policy: null,
    policyNote: null,
    toolsRestarting: false,
    poolRefusal: null,
    booted: false,
  })
  // Through the setter, not a direct write: it also drops any pending
  // self-clearing timer a previous test armed.
  setToolsRestarting(false)
  window.sessionStorage.clear()
  window.localStorage.clear()
  // One cache per case: the boot read is keyed by the folder it names, and a
  // cached answer from a previous case would not be a read at all.
  queryClient.clear()
}

beforeEach(() => {
  reset()
})

// The app's own cache, so a holder here sees the invalidations the store makes.
function providerWrapper({ children }: { children?: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children)
}

afterEach(() => {
  // A hook left mounted keeps its query: the next case's folder change would move
  // its key and it would fetch on its own, showing up as an extra request.
  cleanup()
  setToolsRestarting(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queryClient.clear()
})

describe('the tab remembers its folder in sessionStorage', () => {
  it('writes the adopted folder to sessionStorage, never to localStorage', async () => {
    stubWorkspaceRead(workspacePayload({ workspace: '/srv/proj' }))
    state().setField('/srv/proj')

    await setWorkspace()

    expect(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe('/srv/proj')
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull()
  })

  it('names the two tab keys beside each other', () => {
    // The tab's two pieces of identity, named in one place: the folder it works
    // on and the agent it answers as. The agent slice reads and writes the second
    // through this name, so neither can end up in a settings store.
    expect(WORKSPACE_STORAGE_KEY).toBe('nojae:workspace')
    expect(AGENT_STORAGE_KEY).toBe('nojae:agent')
  })

  it('survives storage that throws', async () => {
    stubWorkspaceRead(workspacePayload({ workspace: '/srv/proj' }))
    const spy = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new Error('private mode')
    })
    state().setField('/srv/proj')

    await expect(setWorkspace()).resolves.toBeTruthy()
    expect(state().workspace).toBe('/srv/proj')
    spy.mockRestore()
  })

  // The storage's tolerance is observable in what the boot read asks for: a
  // value the tab cannot use means **no field on the request**, which is the same
  // answer as a missing key — never a guess of a folder.
  it.each([
    [
      'a value that is not a string',
      (): unknown => ({
        getItem: () => ({ not: 'a string' }),
        setItem: () => {},
        removeItem: () => {},
      }),
    ],
    [
      'storage that throws on read',
      (): unknown => ({
        getItem: () => {
          throw new Error('storage blocked')
        },
        setItem: () => {},
        removeItem: () => {},
      }),
    ],
  ])('treats %s as no remembered workspace', async (_label, brokenStorage) => {
    const urls = stubWorkspaceRead(workspacePayload())
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', {
      value: brokenStorage(),
      configurable: true,
    })
    try {
      await loadWorkspace()
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original)
    }

    expect(urls).toEqual(['/api/workspace'])
    expect(state().workspace).toBe(INSTALL)
  })
})

describe('the folder travels as part of the query key', () => {
  it('is spelled once, and added once', () => {
    expect(withWorkspace('/api/fs/tree', '/srv/pro j')).toBe(
      '/api/fs/tree?workspace=%2Fsrv%2Fpro%20j',
    )
    expect(withWorkspace('/api/fs/tree?path=src', '/srv/pro j')).toBe(
      '/api/fs/tree?path=src&workspace=%2Fsrv%2Fpro%20j',
    )
  })

  it('adds nothing for a tab that has no folder yet', () => {
    expect(withWorkspace('/api/fs/tree?path=src', '')).toBe('/api/fs/tree?path=src')
    expect(withWorkspace('/api/workspace', '')).toBe('/api/workspace')
  })

  it('carries a folder whose name is not latin-1', () => {
    const root = '/srv/日本語'
    expect(withWorkspace('/api/chat', root)).toBe(`/api/chat?workspace=${encodeURIComponent(root)}`)
  })

  it('keys the boot read by the folder it asks about', async () => {
    const urls = stubWorkspaceRead(workspacePayload({ workspace: '/srv/remembered' }))
    window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, '/srv/remembered')

    await loadWorkspace()

    expect(urls).toEqual([`/api/workspace?workspace=${encodeURIComponent('/srv/remembered')}`])
    // The key carries the same folder, so two tabs' boot reads cannot share an
    // answer and a move invalidates exactly this one.
    expect(queryKeys.workspace('/srv/remembered')).toEqual(['workspace', '/srv/remembered'])
    expect(
      workspaceKeyPrefixes.some((prefix) =>
        prefix.every((part, i) => queryKeys.workspace('/srv/remembered')[i] === part),
      ),
    ).toBe(true)
  })

  it('never touches the address bar', async () => {
    const replace = vi.spyOn(window.history, 'replaceState')
    const push = vi.spyOn(window.history, 'pushState')
    stubWorkspaceRead(workspacePayload({ workspace: '/srv/proj' }))
    state().setField('/srv/proj')
    await setWorkspace()
    await loadWorkspace()

    expect(replace).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('')
  })
})

describe('the boot read', () => {
  it('lands a new tab on the folder the server boots on', async () => {
    const urls = stubWorkspaceRead(workspacePayload({ workspace: INSTALL }))

    await loadWorkspace()

    // No stored folder, so no field on the request, and the answer is the
    // installation — which is what a new tab lands on.
    expect(urls).toEqual(['/api/workspace'])
    expect(state().workspace).toBe(INSTALL)
    expect(state().field).toBe(INSTALL)
    expect(state().installation).toBe(INSTALL)
    expect(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe(INSTALL)
    expect(state().booted).toBe(true)
  })

  it('adopts the folder the read answered about, never another one', async () => {
    // A request naming no folder is answered about the server's boot folder,
    // which is not necessarily `default`. The value adopted is the one the
    // **policy block belongs to**, so the note under the field can never describe
    // a folder the tab is not on.
    const boot = '/srv/boot-folder'
    stubWorkspaceRead({
      ...workspacePayload({
        workspace: boot,
        policy: { state: 'existing', path: `${boot}/.nojae/read-write-policy.json`, error: null },
      }),
      default: INSTALL,
    })

    await loadWorkspace()

    expect(state().workspace).toBe(boot)
    expect(state().policy?.path).toBe(`${boot}/.nojae/read-write-policy.json`)
  })

  it('asks about the stored folder and keeps it', async () => {
    window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, '/srv/remembered')
    const urls = stubWorkspaceRead(workspacePayload({ workspace: '/srv/remembered' }))

    await loadWorkspace()

    expect(urls).toEqual([`/api/workspace?workspace=${encodeURIComponent('/srv/remembered')}`])
    expect(state().workspace).toBe('/srv/remembered')
    expect(state().error).toBeNull()
  })

  it('reports a stored folder that no longer resolves, and leaves it in place', async () => {
    window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, '/srv/gone')
    stubWorkspaceRead([{ detail: 'Working location is not an existing directory: /srv/gone' }, 422])

    await loadWorkspace()

    // A remembered folder is convenience, not a guarantee. The tab opens on it and
    // says what the server said; nothing is repaired silently.
    expect(state().workspace).toBe('/srv/gone')
    expect(state().field).toBe('/srv/gone')
    expect(state().error).toBe('Working location is not an existing directory: /srv/gone')
    // Reported, not repaired: the tab is still booted, so the installation-scoped
    // surface it already has stays usable.
    expect(state().booted).toBe(true)
  })

  it('shows the server sentence verbatim', async () => {
    stubWorkspaceRead([{ detail: 'Working location is on the deny-list: /etc' }, 422])

    await loadWorkspace()

    expect(state().error).toBe('Working location is on the deny-list: /etc')
  })

  it('turns a transport failure into the network sentence', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    await loadWorkspace()

    expect(state().error).toContain('could not reach the server')
    expect(state().loading).toBe(false)
  })
})

describe('the one gesture: point this tab at the field', () => {
  it('adopts the server canonicalisation, not what was typed', async () => {
    stubWorkspaceRead(workspacePayload({ workspace: '/srv/proj' }))
    useWorkspaceStore.setState({ workspace: '/srv/old' })
    state().setField('/srv/proj/')

    const body = await setWorkspace()

    expect(state().workspace).toBe('/srv/proj')
    expect(state().field).toBe('/srv/proj')
    expect(body?.workspace).toBe('/srv/proj')
    expect(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe('/srv/proj')
  })

  it('asks about the typed folder, not the one the tab holds', async () => {
    const urls = stubWorkspaceRead(workspacePayload({ workspace: '/srv/proj' }))
    useWorkspaceStore.setState({ workspace: '/srv/old' })
    state().setField('/srv/proj')

    await setWorkspace()

    expect(urls).toEqual([`/api/workspace?workspace=${encodeURIComponent('/srv/proj')}`])
  })

  it('keeps the previous folder when the typed one is refused', async () => {
    stubWorkspaceRead([{ detail: 'Working location is not an existing directory: /srv/nope' }, 422])
    useWorkspaceStore.setState({ workspace: '/srv/good' })
    state().setField('/srv/nope')

    const body = await setWorkspace()

    // A refusal is an answer, never a silent substitution: the folder every
    // request is built from did not move, and the typed text is still there to
    // fix.
    expect(body).toBeNull()
    expect(state().workspace).toBe('/srv/good')
    expect(state().field).toBe('/srv/nope')
    expect(state().error).toBe('Working location is not an existing directory: /srv/nope')
    expect(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull()
  })

  it('makes no request when the field holds the current folder', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    useWorkspaceStore.setState({ workspace: '/srv/proj' })
    state().setField('/srv/proj  ')

    expect(await setWorkspace()).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('makes no second request while one is in flight', async () => {
    let release!: (value: Response) => void
    const pending = new Promise<Response>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pending),
    )
    useWorkspaceStore.setState({ workspace: '/srv/old', field: '/srv/proj' })

    const first = setWorkspace()
    expect(state().saving).toBe(true)
    const second = await setWorkspace()
    expect(second).toBeNull()

    release(jsonResponse(workspacePayload({ workspace: '/srv/proj' })))
    await first
    expect(state().workspace).toBe('/srv/proj')
  })

  it('keeps the policy block as a note, never as an error', async () => {
    stubWorkspaceRead(
      workspacePayload({
        workspace: '/srv/proj',
        policy: {
          state: 'failed',
          path: '/srv/proj/.nojae/read-write-policy.json',
          error: 'Read-only file system',
        },
      }),
    )
    state().setField('/srv/proj')

    await setWorkspace()

    expect(state().error).toBeNull()
    expect(state().policyNote).toContain('could not create its policy file')
    expect(state().policyNote).toContain('Read-only file system')
  })

  it('clears a stale note on the next attempt', async () => {
    stubWorkspaceRead(
      workspacePayload({
        workspace: '/srv/proj',
        policy: { state: 'failed', path: '/x', error: 'nope' },
      }),
    )
    state().setField('/srv/proj')
    await setWorkspace()
    expect(state().policyNote).not.toBeNull()

    useWorkspaceStore.setState({ workspace: '/srv/old', field: '/srv/proj' })
    stubWorkspaceRead(
      workspacePayload({
        workspace: '/srv/proj',
        policy: { state: 'created', path: '/x', error: null },
      }),
    )
    await setWorkspace()
    expect(state().policyNote).toBeNull()
  })

  it('survives a payload with no policy block at all', async () => {
    stubWorkspaceRead({ ...workspacePayload(), policy: null })
    state().setField('/srv/proj')

    await setWorkspace()

    expect(state().policy).toBeNull()
    expect(state().policyNote).toBeNull()
  })

  // Moving **this tab** to another folder invalidates nothing that belongs to the
  // installation. The agent list, the model list and the helper bullets are the
  // settings store's, so the move leaves them byte-identical *and* does not even
  // ask for them again — a re-read would be the app treating a folder as a reason
  // for the catalogue to change.
  it('a folder change invalidates the workspace group, and nothing else', async () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async () => undefined)

    stubWorkspaceRead(workspacePayload({ workspace: '/srv/other' }))
    state().setField('/srv/other')
    await setWorkspace()

    expect(state().workspace).toBe('/srv/other')
    // Exactly the workspace-scoped prefixes, each named once.
    const groups = spy.mock.calls.map(([filters]) => [...(filters?.queryKey ?? [])])
    expect(groups).toEqual(workspaceKeyPrefixes.map((prefix) => [...prefix]))
    // And no catalogue route was asked: the read is about the folder, nothing else.
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url).split('?')[0])
    expect(asked).toEqual(['/api/workspace'])
    spy.mockRestore()
  })
})

describe('the boot order', () => {
  // The old shell awaited `loadWorkspace()` before its hub reads. In the target a
  // workspace-scoped read keys itself on the folder and stays `enabled` until the
  // tab has one — the same order, enforced without a call sequence. Issued early,
  // such a read names no folder and answers about the server's own.
  it('holds a workspace-scoped read back until the tab has a folder', async () => {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        asked.push(String(url))
        if (String(url).startsWith('/api/workspace')) return jsonResponse(workspacePayload())
        return jsonResponse({ path: '', entries: [], truncated: false })
      }),
    )

    const { result } = renderHook(
      () => {
        const root = useWorkspaceStore((s) => s.workspace)
        const booted = useWorkspaceStore((s) => s.booted)
        return useQuery({
          queryKey: queryKeys.fsTree(root),
          queryFn: async () => {
            const res = await fetch(withWorkspace('/api/fs/tree', root))
            return (await res.json()) as { entries: unknown[] }
          },
          enabled: booted,
        })
      },
      { wrapper: providerWrapper },
    )

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(asked).toEqual([])
    expect(result.current.fetchStatus).toBe('idle')

    // The boot read answers, the store marks the tab booted, and the holder's own
    // key now names a folder — so it is asked, and asked *about* that folder.
    await loadWorkspace()
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(asked).toEqual([
      '/api/workspace',
      `/api/fs/tree?workspace=${encodeURIComponent(INSTALL)}`,
    ])
  })

  it('the installation-scoped reads need no folder, so they answer first', async () => {
    const gone = 'Working location is not an existing directory: /srv/gone'
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        asked.push(String(url))
        if (String(url).startsWith('/api/workspace'))
          return jsonResponse({ detail: gone }, false, 422)
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      }),
    )
    window.sessionStorage.setItem(WORKSPACE_STORAGE_KEY, '/srv/gone')

    await queryClient.fetchQuery({
      queryKey: queryKeys.config(),
      queryFn: async () => (await fetch('/api/config')).json(),
    })
    await loadWorkspace()

    // A broken folder costs the tab its folder, not its catalogue: the
    // installation-scoped read answered, and the refusal is the server's sentence.
    expect(asked).toEqual([
      '/api/config',
      `/api/workspace?workspace=${encodeURIComponent('/srv/gone')}`,
    ])
    expect(state().error).toBe(gone)
    expect(state().booted).toBe(true)
  })
})

describe('the restarting status is a transient, not an edge', () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  // The flag used to be a last-writer-wins boolean with no expiry, so a
  // `built: true` that landed last in the boot admission race (or a
  // let-go-and-rebuild after the idle window) stuck until a full reload.
  // "Restarting" is transient by definition — the admission is bounded by the
  // managers' connect-retry windows — so the flag must clear itself once that
  // window has passed, with no payload and no user action at all.
  it('clears itself once the restart window has passed, with no payload at all', async () => {
    TOOLS_RESTARTING.ttlMs = 25
    try {
      setToolsRestarting(true)
      expect(state().toolsRestarting).toBe(true)

      await sleep(80)
      expect(state().toolsRestarting).toBe(false)
    } finally {
      TOOLS_RESTARTING.ttlMs = 100_000
    }
  })

  it('clears early when a live answer arrives before the window has passed', async () => {
    TOOLS_RESTARTING.ttlMs = 2_000
    try {
      setToolsRestarting(true)
      await sleep(30)
      expect(state().toolsRestarting).toBe(true)

      // A later `built: false` payload is the "up again" half.
      state().noteHubPayload({ built: false })
      expect(state().toolsRestarting).toBe(false)
    } finally {
      TOOLS_RESTARTING.ttlMs = 100_000
    }
  })

  // The pending timer belongs to the restart it was armed for. A write replaces
  // it, so the old expiry cannot clear a newer restart that was still inside its
  // own window.
  it('a newer restart is not cleared by an older expiry', async () => {
    TOOLS_RESTARTING.ttlMs = 30
    try {
      setToolsRestarting(true) // first restart: 30 ms window
      await sleep(10)

      // A live answer, then a let-go-and-rebuild inside the first window.
      setToolsRestarting(false)
      TOOLS_RESTARTING.ttlMs = 200
      setToolsRestarting(true)

      // The first restart's expiry has passed; the newer one is still live.
      await sleep(80)
      expect(state().toolsRestarting).toBe(true)

      await sleep(300)
      expect(state().toolsRestarting).toBe(false)
    } finally {
      TOOLS_RESTARTING.ttlMs = 100_000
    }
  })

  it('a folder with no live set is the let-go case, not an empty catalogue', () => {
    useWorkspaceStore.setState({ workspace: '/srv/proj' })
    state().noteWorkspaceHubs({
      mcp: { installed: false, built: false },
      lsp: { installed: false, built: false },
      pool: {
        workspaces: [{ root: '/srv/other', state: 'live' }],
        limit: 4,
        atLimit: false,
        sentence: null,
      },
    })
    expect(state().toolsRestarting).toBe(true)

    // The same payload with this root live answers "up", and the line goes.
    state().noteWorkspaceHubs({
      mcp: { installed: true, built: false },
      lsp: { installed: true, built: false },
      pool: {
        workspaces: [{ root: '/srv/proj', state: 'live' }],
        limit: 4,
        atLimit: false,
        sentence: null,
      },
    })
    expect(state().toolsRestarting).toBe(false)
  })

  it('the pool sentence outranks the status, and a successful read clears it', () => {
    state().reportPoolRefusal('Too many workspaces are open: close one and try again.')
    expect(locationNote(state())).toEqual({
      tone: 'error',
      role: 'alert',
      text: 'Too many workspaces are open: close one and try again.',
    })

    setToolsRestarting(true)
    expect(locationNote(state())?.text).toBe(
      'Too many workspaces are open: close one and try again.',
    )

    // A hub route that answered at all means the ceiling did not refuse here.
    state().noteHubPayload({ built: true })
    expect(locationNote(state())).toEqual({
      tone: 'status',
      role: 'status',
      text: "this workspace's tools are restarting",
    })
  })
})
