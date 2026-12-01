import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { ToolsDock } from '../src/features/workbench/tools/ToolsDock'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useHubStore } from '../src/store/hubs'
import { setWorkspace, useWorkspaceStore } from '../src/store/workspace'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The hub panels show **this tab's workspace's** tools.
//
// Every hub call site names a folder, because the server answers each request
// about the folder it names. Two facts are worth pinning on the client side:
//
//   * the fetch **carries the tab's folder** — a panel that asked about no folder
//     would get whatever the server defaults to, which is another tab's answer;
//   * moving the tab's folder **re-reads** rather than keeping the previous list —
//     the panels are workspace state, so the payload of the folder the tab left
//     must not linger on screen beside the new folder's name.
//
// The restart handlers are in the same family: a Restart pressed in a tab on A
// rebuilds A's tools, so the request must name A.
//
// The old file drove the two Settings-dialog reads as well; those are the Settings
// task's own, and they read the same key. What is asserted here is the
// conversation-scoped pair, through the dock that renders them.
// ---------------------------------------------------------------------------

const MCP_A = {
  installed: true,
  connectors: [{ id: 'console', label: 'Console', active: true, status: 'running', error: null }],
  externalsError: null,
  built: false,
}
const MCP_B = {
  installed: true,
  connectors: [{ id: 'fedit', label: 'Fedit', active: true, status: 'running', error: null }],
  externalsError: null,
  built: false,
}
const LSP_A = {
  installed: true,
  servers: [
    { id: 'pyright', label: 'Pyright', active: true, status: 'running', error: null, toolCount: 4 },
  ],
  serversError: null,
  built: false,
}
const LSP_B = {
  installed: true,
  servers: [
    { id: 'vue', label: 'Vue', active: true, status: 'running', error: null, toolCount: 2 },
  ],
  serversError: null,
  built: false,
}

/** The folder a recorded URL names, or '' when it named none. */
function workspaceOf(url: string): string {
  const search = url.split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) return decodeURIComponent(pair.slice('workspace='.length))
  }
  return ''
}

// One stub for the four hub routes, answering per folder so a stale answer is
// observable rather than merely possible.
function stubHubs(): string[] {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      urls.push(key)
      const folder = workspaceOf(key)
      if (key.startsWith('/api/mcp')) {
        return { ok: true, status: 200, json: async () => (folder === '/w/b' ? MCP_B : MCP_A) }
      }
      if (key.startsWith('/api/lsp')) {
        return { ok: true, status: 200, json: async () => (folder === '/w/b' ? LSP_B : LSP_A) }
      }
      if (key.startsWith('/api/agents'))
        return { ok: true, status: 200, json: async () => ({ agents: [] }) }
      if (key.startsWith('/api/config')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [], store: { usable: true, sentence: null } }),
        }
      }
      if (key.startsWith('/api/workspace')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            workspace: folder,
            default: '/w/a',
            policy: null,
            hubs: {
              mcp: { installed: true, built: false },
              lsp: { installed: true, built: false },
            },
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
  return urls
}

function reset(): void {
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
  useWorkspaceStore.setState({
    workspace: '/w/a',
    field: '/w/a',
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
}

beforeEach(reset)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  reset()
})

function renderDock() {
  return render(
    <Providers>
      <ToolsDock />
    </Providers>,
  )
}

/** Waits for the panel to show one row of this id, and returns its label. */
async function rowShows(kind: 'mcp' | 'lsp', id: string): Promise<void> {
  await waitFor(() => expect(screen.getByTestId(`${kind}-row-${id}`)).toBeInTheDocument())
}

describe('a hub panel fetch names the tab’s folder', () => {
  it('carries it on both conversation-scoped reads', async () => {
    const urls = stubHubs()
    renderDock()

    await rowShows('mcp', 'console')
    await rowShows('lsp', 'pyright')

    const reads = urls.filter((url) => /^\/api\/(mcp|lsp)\?/.test(url))
    expect(reads.length).toBeGreaterThan(0)
    for (const url of reads) {
      expect(workspaceOf(url)).toBe('/w/a')
    }
  })

  it('carries it on a hub restart', async () => {
    const urls = stubHubs()
    renderDock()
    await rowShows('mcp', 'console')

    await act(async () => {
      fireEvent.click(screen.getByTestId('mcp-restart'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('lsp-restart'))
    })

    const restarts = urls.filter((url) => url.includes('/restart'))
    expect(restarts.map((url) => url.split('?')[0])).toEqual([
      '/api/mcp/restart',
      '/api/lsp/restart',
    ])
    // A restart is followed by a re-read of the panel, so **every** call — the
    // restart and the re-read alike — names this tab's folder.
    for (const url of urls) {
      if (url.startsWith('/api/mcp') || url.startsWith('/api/lsp')) {
        expect(workspaceOf(url)).toBe('/w/a')
      }
    }
  })
})

describe('moving the tab’s folder re-reads the panels', () => {
  it('shows the new folder’s rows, not the ones it left', async () => {
    stubHubs()
    renderDock()
    await rowShows('mcp', 'console')
    await rowShows('lsp', 'pyright')

    // The gesture, as the app bar's Set performs it: the field moves, then the
    // store adopts the server's canonical answer and invalidates the
    // workspace-scoped group. The dock's read keys itself on the folder, so the
    // move gives it a new key and it asks again.
    act(() => useWorkspaceStore.getState().setField('/w/b'))
    await act(async () => {
      await setWorkspace()
    })

    await rowShows('mcp', 'fedit')
    await rowShows('lsp', 'vue')
    expect(screen.queryByTestId('mcp-row-console')).not.toBeInTheDocument()
    expect(screen.queryByTestId('lsp-row-pyright')).not.toBeInTheDocument()
    // The conversation's toggles came from the new folder's snapshot.
    expect(useHubStore.getState().mcp.enabled).toEqual({ fedit: true })
  })

  it('re-reads from the new folder when the panel is opened again', async () => {
    const urls = stubHubs()
    renderDock()
    await rowShows('mcp', 'console')

    act(() => useWorkspaceStore.getState().setField('/w/b'))
    await act(async () => {
      await setWorkspace()
    })
    await rowShows('mcp', 'fedit')

    const reads = urls.filter((url) => /^\/api\/mcp\?/.test(url))
    expect(workspaceOf(reads[reads.length - 1] as string)).toBe('/w/b')
  })

  // A locked (already-started) conversation keeps its frozen toggle set, and the
  // frozen set is the one the tab snapshotted — the folder it is on now does not
  // repaint it mid-conversation.
  it('leaves a locked conversation’s rows alone', async () => {
    stubHubs()
    renderDock()
    await rowShows('mcp', 'console')
    act(() => useHubStore.getState().lock())

    act(() => useWorkspaceStore.getState().setField('/w/b'))
    await act(async () => {
      await setWorkspace()
    })

    expect(screen.getByTestId('mcp-row-console')).toBeInTheDocument()
    expect(screen.queryByTestId('mcp-row-fedit')).not.toBeInTheDocument()
  })
})
