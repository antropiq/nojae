import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  hubsSummary,
  lspHasEntries,
  mcpHasEntries,
  type HubState,
} from '../src/shared/domain/chat-hubs'
import { hubAllowlists, useHubStore, type HubsState } from '../src/store/hubs'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import { queryKeys } from '../src/shared/api/keys'
import { jsonResponse, mcpPayloadBody, resetChat, stubRoutes } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The two hub answers a conversation needs, and the state behind them.
//
// `shared/domain/chat-hubs.ts` answers one question: does a hub hold anything to
// switch. It answers nothing about geometry — both tool panels are always
// rendered and the Chat left column keeps its two-panel width whatever the answer
// is. A hub with no declared entry is a panel that says so, never a panel that
// leaves the dock, so what is worth pinning in the first group is that the
// *contents* verdict stays separate from the *layout* verdict.
//
// The rest is `store/hubs.ts`: the slice those verdicts read. The lists are server
// state and are read through Query under the workspace-scoped keys, so a folder
// change gives them a new key rather than needing a handler (that invalidation is
// pinned in `workspaceSwitch.test.ts`; here it is the URL the read names). What
// the slice owns is the conversation's own answer about those rows, and the two
// rules that are easy to lose: the toggles are **never persisted**, and the first
// accepted send freezes both panels until Restart resets them.
// ---------------------------------------------------------------------------

// -- the domain verdicts -----------------------------------------------------

type HubFixture = HubState & {
  mcp: { loaded: boolean }
  lsp: { loaded: boolean }
}

function hubState({
  mcpLoaded = true,
  mcp = [],
  lspLoaded = true,
  lsp = [],
}: {
  mcpLoaded?: boolean
  mcp?: { id: string; label: string; on: boolean }[]
  lspLoaded?: boolean
  lsp?: { id: string; label: string; on: boolean }[]
} = {}): HubFixture {
  return {
    mcp: {
      loaded: mcpLoaded,
      connectors: mcp,
      enabled: Object.fromEntries(mcp.map((entry) => [entry.id, entry.on] as const)),
    },
    lsp: {
      loaded: lspLoaded,
      servers: lsp,
      enabled: Object.fromEntries(lsp.map((entry) => [entry.id, entry.on] as const)),
    },
  }
}

const MCP = [{ id: 'console', label: 'Console', on: true }]
const LSP = [{ id: 'pyright', label: 'Pyright', on: false }]

describe('what each hub holds', () => {
  it('reports a hub with no declared entry as empty', () => {
    const state = hubState({})
    expect(mcpHasEntries(state)).toBe(false)
    expect(lspHasEntries(state)).toBe(false)
  })

  it('reports a hub with entries as holding them', () => {
    expect(mcpHasEntries(hubState({ mcp: MCP }))).toBe(true)
    expect(lspHasEntries(hubState({ lsp: LSP }))).toBe(true)
  })

  // The verdict is about the entries the snapshot carries, not about whether the
  // snapshot arrived: a hub whose GET failed holds nothing, and the panel beside
  // it is unaffected either way.
  it('is a per-hub answer, never a shared one', () => {
    const state = hubState({ mcp: MCP, lspLoaded: false })
    expect(mcpHasEntries(state)).toBe(true)
    expect(lspHasEntries(state)).toBe(false)
  })
})

describe('hubsSummary', () => {
  it('counts switched-on entries per hub', () => {
    const state = hubState({
      mcp: [...MCP, { id: 'playwright', label: 'Playwright', on: false }],
      lsp: LSP,
    })
    expect(hubsSummary(state)).toBe('MCP 1/2 · LSP 0/1')
  })

  it('omits a hub with nothing to show', () => {
    expect(hubsSummary(hubState({ mcp: MCP }))).toBe('MCP 1/1')
    expect(hubsSummary(hubState({ lsp: LSP }))).toBe('LSP 0/1')
  })

  it('is empty when neither hub is present', () => {
    expect(hubsSummary(hubState({}))).toBe('')
  })

  it('survives an entry missing from the enable map', () => {
    const state = hubState({ mcp: MCP })
    state.mcp.enabled = {}
    expect(hubsSummary(state)).toBe('MCP 0/1')
  })
})

// -- the conversation-scoped slice -------------------------------------------

const hubs = () => useHubStore.getState()

function resetHubs(): void {
  resetChat()
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useWorkspaceStore.setState({ workspace: '/w/proj' })
}

beforeEach(() => {
  resetHubs()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetHubs()
})

describe('the snapshot seeds the conversation’s toggles', () => {
  it('lists only the connectors active in Settings, all ON by default', async () => {
    stubRoutes()
    await hubs().load('mcp')

    const mcp = hubs().mcp
    expect(mcp.connectors.map((entry) => entry.id)).toEqual(['console', 'fedit'])
    expect(mcp.enabled).toEqual({ console: true, fedit: true })
    expect(mcp.loaded).toBe(true)
    expect(mcp.error).toBeNull()
  })

  // A workspace with no declaration file still has the app's own tools as rows:
  // the snapshot reads them with the labels the route gives, ON by default, and a
  // turn carries all three. Nothing here depends on a file existing.
  it('offers the app’s own rows with their labels, whatever a file holds', async () => {
    const rows = [
      { id: 'console', label: 'Console' },
      { id: 'fedit', label: 'File editor' },
      { id: 'planner', label: 'Planner' },
    ].map((row) => ({ ...row, active: true, status: 'running', error: null, appOwned: true }))
    stubRoutes({ mcp: mcpPayloadBody({ connectors: rows }) })

    await hubs().load('mcp')

    expect(hubs().mcp.connectors.map((entry) => entry.label)).toEqual([
      'Console',
      'File editor',
      'Planner',
    ])
    expect(hubs().mcp.enabled).toEqual({ console: true, fedit: true, planner: true })
    expect(hubAllowlists().mcpEnabled).toEqual(['console', 'fedit', 'planner'])
  })

  it('reads the folder this tab is on, through the workspace-scoped key', async () => {
    const calls = stubRoutes()
    await hubs().load('lsp')

    const read = calls.find((call) => call.url.startsWith('/api/lsp'))
    expect(read?.url).toBe('/api/lsp?workspace=%2Fw%2Fproj')
    expect(queryKeys.lsp('/w/proj')).toEqual(['hubs', 'lsp', '/w/proj'])
  })

  it('keeps previous on/off choices across a refresh, and defaults a new one ON', async () => {
    stubRoutes()
    await hubs().load('mcp')
    hubs().setToggle('mcp', 'fedit', false)

    await hubs().load('mcp')

    expect(hubs().mcp.enabled).toEqual({ console: true, fedit: false })
  })

  it('refuses to touch a locked (already-started) conversation', async () => {
    const calls = stubRoutes()
    hubs().lock()

    await hubs().load('mcp')

    expect(calls.filter((call) => call.url.startsWith('/api/mcp'))).toHaveLength(0)
    expect(hubs().mcp.loaded).toBe(false)
  })

  it('keeps the panel unusable and names the route’s sentence when it refuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/mcp')) {
          return jsonResponse(
            { detail: 'this workspace has too many connectors running' },
            false,
            429,
          )
        }
        return jsonResponse({})
      }),
    )

    await hubs().load('mcp')

    expect(hubs().mcp.loaded).toBe(false)
    expect(hubs().mcp.connectors).toEqual([])
    // The route's own sentence, verbatim.
    expect(hubs().mcp.error).toBe('this workspace has too many connectors running')
    // A 429 is the pool refusing this workspace, so the app bar says the same thing.
    expect(useWorkspaceStore.getState().poolRefusal).toBe(
      'this workspace has too many connectors running',
    )
  })
})

describe('the switches', () => {
  it('answer only about a row the snapshot holds', async () => {
    stubRoutes()
    await hubs().load('mcp')

    hubs().setToggle('mcp', 'console', false)
    expect(hubs().mcp.enabled.console).toBe(false)

    hubs().setToggle('mcp', 'not-declared', true)
    expect('not-declared' in hubs().mcp.enabled).toBe(false)
  })

  it('are shut while a reply streams', async () => {
    stubRoutes()
    await hubs().load('mcp')
    useChatStore.setState({ phase: 'answering' })

    hubs().setToggle('mcp', 'console', false)
    expect(hubs().mcp.enabled.console).toBe(true)
  })

  it('are frozen once the conversation has started', async () => {
    stubRoutes()
    await hubs().load('mcp')
    hubs().lock()

    hubs().setToggle('mcp', 'console', false)
    expect(hubs().mcp.enabled.console).toBe(true)
  })

  // Conversation state, not configuration: a tab that reloads re-snapshots from
  // the declaration file rather than restoring what was switched here.
  it('are never persisted anywhere', async () => {
    stubRoutes()
    await hubs().load('mcp')
    hubs().setToggle('mcp', 'console', false)

    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
  })
})

describe('the allowlist a turn carries', () => {
  it('names only the toggles currently on', async () => {
    stubRoutes()
    await hubs().loadAll()
    hubs().setToggle('mcp', 'fedit', false)

    expect(hubAllowlists()).toEqual({ mcpEnabled: ['console'], lspEnabled: ['pyright'] })
  })

  it('omits a hub whose snapshot failed, so chat keeps every activated connector', async () => {
    stubRoutes()
    await hubs().load('mcp')

    expect(hubAllowlists()).toEqual({ mcpEnabled: ['console', 'fedit'] })
    expect('lspEnabled' in hubAllowlists()).toBe(false)
  })

  it('answers an empty list for a hub that declares nothing', async () => {
    stubRoutes({ mcp: mcpPayloadBody({ connectors: [] }) })
    await hubs().load('mcp')

    expect(hubAllowlists().mcpEnabled).toEqual([])
  })
})

describe('restarting a hub', () => {
  it('posts to the restart route naming this folder, and refreshes the statuses', async () => {
    const calls = stubRoutes({
      mcp: mcpPayloadBody({
        connectors: [
          {
            id: 'console',
            label: 'Console',
            active: true,
            status: 'running',
            error: null,
            appOwned: true,
          },
          {
            id: 'fedit',
            label: 'File edit',
            active: true,
            status: 'running',
            error: null,
            appOwned: true,
          },
        ],
        built: true,
      }),
    })

    await hubs().restart('mcp')

    const restart = calls.find((call) => call.url.startsWith('/api/mcp/restart'))
    expect(restart?.method).toBe('POST')
    expect(restart?.url).toBe('/api/mcp/restart?workspace=%2Fw%2Fproj')
    // The panel's rows turn green from the response's live statuses.
    expect(hubs().mcp.connectors.map((entry) => entry.status)).toEqual(['running', 'running'])
    expect(hubs().mcp.restarting).toBe(false)
  })

  it('keeps a locked conversation’s frozen toggles and still refreshes', async () => {
    stubRoutes()
    await hubs().load('mcp')
    hubs().setToggle('mcp', 'console', false)
    hubs().lock()

    await hubs().restart('mcp')

    expect(hubs().mcp.enabled).toEqual({ console: false, fedit: true })
    expect(hubs().mcp.loaded).toBe(true)
  })

  it('shows the route’s sentence when it refuses, and never throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/mcp/restart')) {
          return jsonResponse({ detail: 'the connector refused to start' }, false, 500)
        }
        if (key.startsWith('/api/mcp')) return jsonResponse(mcpPayloadBody())
        return jsonResponse({})
      }),
    )

    await hubs().restart('mcp')

    expect(hubs().mcp.error).toBe('the connector refused to start')
    expect(hubs().mcp.restarting).toBe(false)
  })

  it('is refused while a reply streams', async () => {
    const calls = stubRoutes()
    useChatStore.setState({ phase: 'answering' })

    await hubs().restart('lsp')

    expect(calls.filter((call) => call.url.includes('restart'))).toHaveLength(0)
  })
})

describe('the Settings dialog’s activation write', () => {
  it('posts the ids to the hub route naming this folder, once', async () => {
    const calls = stubRoutes()

    await hubs().activate('mcp', ['console'])

    const writes = calls.filter((call) => call.method === 'POST' && call.url.startsWith('/api/mcp'))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.url).toBe('/api/mcp?workspace=%2Fw%2Fproj')
    expect(writes[0]?.body).toEqual({ enabled: ['console'] })
  })

  it('re-snapshots the conversation’s toggles against the saved set', async () => {
    // The route answers the activation with the rows it just wrote, so the panel
    // re-reads what the workspace actually activates now.
    let activated = ['console', 'fedit']
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const key = String(url)
        if (key.startsWith('/api/mcp')) {
          if (init?.method === 'POST') {
            activated = (JSON.parse(String(init.body)) as { enabled: string[] }).enabled
          }
          return jsonResponse(
            mcpPayloadBody({
              connectors: [
                {
                  id: 'console',
                  label: 'Console',
                  active: activated.includes('console'),
                  status: 'running',
                  error: null,
                  appOwned: true,
                },
                {
                  id: 'fedit',
                  label: 'File edit',
                  active: activated.includes('fedit'),
                  status: 'running',
                  error: null,
                  appOwned: true,
                },
              ],
            }),
          )
        }
        return jsonResponse({})
      }),
    )
    await hubs().load('mcp')
    expect(hubs().mcp.connectors.map((entry) => entry.id)).toEqual(['console', 'fedit'])

    await hubs().activate('mcp', ['console'])

    // The row the workspace stopped activating leaves the panel; the choice made
    // for the row that stayed survives.
    expect(hubs().mcp.connectors.map((entry) => entry.id)).toEqual(['console'])
    expect(hubs().mcp.enabled).toEqual({ console: true })
  })

  // The two sets stay apart: an activation write changes which tools the workspace
  // runs, and never touches what this conversation allows.
  it('is not the conversation’s allowlist: the write carries no toggle state', async () => {
    stubRoutes()
    await hubs().load('mcp')
    hubs().setToggle('mcp', 'console', false)

    await hubs().activate('mcp', ['console', 'fedit'])

    expect(hubs().mcp.enabled.console).toBe(false)
    expect(hubAllowlists().mcpEnabled).toEqual(['fedit'])
  })

  it('names the server’s sentence when the write is refused, and sends it once', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/mcp')) {
          return jsonResponse({ detail: 'Unknown MCP connectors: nope' }, false, 422)
        }
        return jsonResponse({})
      }),
    )

    await hubs().activate('mcp', ['nope'])

    expect(hubs().mcp.error).toBe('Unknown MCP connectors: nope')
    // A write is sent once: a POST that timed out in transit may have applied.
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/mcp')),
    ).toHaveLength(1)
  })
})

describe('the slice is the shape the hub verdicts read', () => {
  // The panels hand their own slice state to `hubsSummary` and the two
  // `…HasEntries` verdicts, so the row lists keep the names those verdicts read
  // them by. This assignment is the proof: rename `connectors` or `servers` in the
  // slice and it stops compiling.
  it('satisfies the domain’s HubState', () => {
    const state: HubsState = hubs()
    const asDomain: HubState = state
    expect(asDomain.mcp.connectors).toBe(state.mcp.connectors)
    expect(asDomain.lsp.servers).toBe(state.lsp.servers)
  })
})

describe('Restart unlocks both panels', () => {
  it('unfreezes the toggles and re-snapshots them', async () => {
    const calls = stubRoutes()
    hubs().lock()

    useChatStore.getState().reset()

    expect(hubs().mcp.locked).toBe(false)
    expect(hubs().lsp.locked).toBe(false)
    await vi.waitFor(() => expect(hubs().mcp.loaded).toBe(true))
    expect(calls.filter((call) => call.url.startsWith('/api/mcp'))).toHaveLength(1)
    expect(calls.filter((call) => call.url.startsWith('/api/lsp'))).toHaveLength(1)
  })
})
