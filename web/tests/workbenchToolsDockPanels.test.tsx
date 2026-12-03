import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useHubStore, type HubsState } from '../src/store/hubs'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The tools dock keeps its body whatever the hub declaration files hold.
//
// A fresh workspace has no `.nojae/lsp-settings.json`: the app seeds only the
// template there, never the declaration (see `core/lsphub/seed.py`), so the LSP
// hub answers with nothing. A hub with nothing declared is a panel that says so,
// never a panel that leaves the dock: the panels, the dock body that holds them,
// its bar and its fold control are all independent of what the declaration files
// hold.
// ---------------------------------------------------------------------------

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function stubbedBackend() {
  return vi.fn(async (url: unknown) => {
    const key = String(url)
    let body: unknown = {}
    if (key.startsWith('/api/config'))
      body = { models: [], store: { usable: true, sentence: null } }
    else if (key.startsWith('/api/agents')) body = { agents: [] }
    else if (key.startsWith('/api/mcp'))
      body = {
        installed: true,
        connectors: mcp
          ? [{ id: 'console', label: 'Console', active: true, status: 'running', error: null }]
          : [],
        externalsError: null,
        built: false,
      }
    else if (key.startsWith('/api/lsp'))
      body = {
        installed: true,
        servers: lsp
          ? [
              {
                id: 'pyright',
                label: 'Pyright',
                active: true,
                status: 'running',
                error: null,
                toolCount: 4,
              },
            ]
          : [],
        serversError: null,
        built: false,
      }
    return { ok: true, status: 200, json: async () => body } as Response
  })
}

// The four states a workspace's two hub declaration files can be in. Only the
// last one is a fresh install, but the column must not answer to any of them.
let mcp = true
let lsp = true

const HUB_CASES: [string, { mcp: boolean; lsp: boolean }][] = [
  ['both hubs declared', { mcp: true, lsp: true }],
  ['MCP only', { mcp: true, lsp: false }],
  ['LSP only', { mcp: false, lsp: true }],
  ['neither (a fresh workspace)', { mcp: false, lsp: false }],
]

function seedHubs(): void {
  const connectors = mcp ? [{ id: 'console', label: 'Console', status: 'running' }] : []
  const servers = lsp ? [{ id: 'pyright', label: 'Pyright', status: 'running' }] : []
  useHubStore.setState({
    mcp: {
      connectors,
      enabled: Object.fromEntries(connectors.map((entry) => [entry.id, true])),
      loaded: mcp,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: {
      servers,
      enabled: Object.fromEntries(servers.map((entry) => [entry.id, true])),
      loaded: lsp,
      locked: false,
      restarting: false,
      error: null,
    },
  })
}

beforeEach(() => {
  mcp = true
  lsp = true
  vi.stubGlobal('ResizeObserver', NoopObserver)
  vi.stubGlobal('fetch', stubbedBackend())
  resetChat()
  seedHubs()
  useSessionStore.setState({ dockCollapsed: false, leftColumnHidden: false, focusView: 'normal' })
  useWorkspaceStore.setState({ workspace: '', field: '' })
  useChatStore.setState({ phase: 'idle', lotActive: false })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetChat()
})

function renderShell() {
  return render(
    <Providers>
      <WorkBenchView />
    </Providers>,
  )
}

describe('the tools dock always has its body', () => {
  for (const [label, hub] of HUB_CASES) {
    it(`renders both panels side by side with ${label}`, () => {
      mcp = hub.mcp
      lsp = hub.lsp
      seedHubs()
      renderShell()

      expect(screen.getByTestId('workbench-tools-dock-panels')).toBeInTheDocument()
      expect(screen.getByTestId('mcp-panel')).toBeInTheDocument()
      expect(screen.getByTestId('lsp-panel')).toBeInTheDocument()
      // The dock starts expanded, so the bar that sizes it is there too.
      expect(screen.getByTestId('workbench-dock-resizer')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-dock-toggle')).toBeInTheDocument()
    })
  }

  // The fold is the only thing the dock's contents decide about the layout, and
  // it answers to the flag alone: with nothing declared the strip is still
  // foldable, so the control is never a button pretending it has no body.
  it('folds and unfolds with nothing declared', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    expect(screen.getByTestId('workbench-dock-toggle')).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByTestId('workbench-dock-toggle'))
    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(screen.queryByTestId('workbench-tools-dock-panels')).not.toBeInTheDocument()
    expect(screen.queryByTestId('workbench-dock-resizer')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('workbench-dock-toggle'))
    expect(useSessionStore.getState().dockCollapsed).toBe(false)
    expect(screen.getByTestId('workbench-tools-dock-panels')).toBeInTheDocument()
  })

  // Folded with nothing switched on, the strip has no counts to carry, and an
  // empty `role="status"` would be announced as a change that says nothing.
  it('leaves the folded strip without an empty summary', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    fireEvent.click(screen.getByTestId('workbench-dock-toggle'))

    expect(screen.queryByTestId('workbench-dock-summary')).not.toBeInTheDocument()
    expect(screen.getByTestId('workbench-dock-title')).toBeInTheDocument()
  })

  // Folded with hubs to count, the strip carries the counts — the one answer the
  // folded dock still gives about this conversation.
  it('carries the counts when it folds with something declared', () => {
    renderShell()

    fireEvent.click(screen.getByTestId('workbench-dock-toggle'))
    expect(screen.getByTestId('workbench-dock-summary').textContent).toBe('MCP 1/1 · LSP 1/1')
  })
})

describe('an empty panel names the file that is missing', () => {
  // The panel keeps its box and fills it with the sentence that says where the
  // declaration goes. The two paths are the actionable half — the template is
  // seeded, the declaration never is.
  it('says where the language-server declaration belongs', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    const line = screen.getByTestId('lsp-panel-empty')
    expect(line.textContent).toContain('.nojae/lsp-settings.template.json')
    expect(line.textContent).toContain('.nojae/lsp-settings.json')
    // The restart is what picks up a declaration written after the boot scan.
    expect(screen.getByTestId('lsp-restart')).toBeInTheDocument()
  })

  it('says where the MCP declaration belongs', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    expect(screen.getByTestId('mcp-panel-empty').textContent).toContain('.nojae/mcp-settings.json')
  })

  it('keeps the switch list instead of the empty line when servers are declared', () => {
    renderShell()

    expect(screen.queryByTestId('lsp-panel-empty')).not.toBeInTheDocument()
    expect(screen.getByTestId('lsp-row-pyright')).toBeInTheDocument()
    expect(screen.getByTestId('lsp-switch-pyright')).toBeChecked()
  })
})

// The slice the panels read is the store's own shape, so a panel cannot be fed a
// hand-made copy that drifted from it.
describe('the panels read the hub slice as it is', () => {
  it('accepts the store’s own state', () => {
    const state: HubsState = useHubStore.getState()
    expect(state.mcp.connectors.map((entry) => entry.id)).toEqual(['console'])
    expect(state.lsp.servers.map((entry) => entry.id)).toEqual(['pyright'])
  })
})
