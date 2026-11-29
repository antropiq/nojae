import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { TOOL_PANEL_WIDTH } from '../src/features/workbench/tools/ToolsDock'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useHubStore, type HubsState } from '../src/store/hubs'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The Chat left column's width is the two tool panels' width, and it is fixed.
//
// A fresh workspace has no `.nojae/lsp-settings.json`: the app seeds only the
// template there, never the declaration (see `core/lsphub/seed.py`), so the LSP
// hub answers with nothing. The column used to narrow to one panel's width in
// that case and the reasoning timeline lost half of it. What is pinned here is
// the opposite contract: the panels, the dock body that holds them, its bar and
// the column's width are all independent of what the hub declaration files hold.
// A hub with nothing declared is a panel that says so, never a panel that leaves
// the dock.
//
// The old file read `src/styles/theme.css` for its second half — the selectors
// that reach the column, and the rule that wraps the empty line's long path
// token. There is no stylesheet to read in the target: the geometry is the
// component's own, so that half became assertions on the elements the theme is
// written onto. The pixel widths a browser resolves are the e2e spec's.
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

function columnFlex(): string {
  return getComputedStyle(screen.getByTestId('workbench-left-column')).flex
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

describe('the column carries no width variant', () => {
  for (const [label, hub] of HUB_CASES) {
    it(`gives the left column the same basis with ${label}`, () => {
      mcp = hub.mcp
      lsp = hub.lsp
      seedHubs()
      renderShell()

      // One width, spelled from the two panels' width plus the gap between them,
      // whatever the declaration files hold.
      expect(columnFlex()).toBe(`0 0 ${2 * TOOL_PANEL_WIDTH + 8}px`)
    })
  }

  // Each panel keeps its own share of that width, so an empty panel cannot trade
  // its half to its neighbour: the reasoning timeline is measured against the
  // column, and the column must not move under it.
  it('gives each panel the same share of the column', () => {
    mcp = true
    lsp = false
    seedHubs()
    renderShell()

    const panels = screen.getByTestId('workbench-tools-dock-panels')
    const shares = Array.from(panels.children).map(
      (child) => getComputedStyle(child as HTMLElement).flex,
    )
    expect(shares).toEqual([`1 1 ${TOOL_PANEL_WIDTH}px`, `1 1 ${TOOL_PANEL_WIDTH}px`])
  })

  // The variant that used to halve the column is gone from both sides: the
  // reasoning state grows the column by the axis alone, and no hub state reaches
  // it. A leftover width would be a second one waiting to be re-targeted.
  it('moves the column only with the focus axis', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    expect(columnFlex()).toBe(`0 0 ${2 * TOOL_PANEL_WIDTH + 8}px`)
    act(() => useSessionStore.getState().setFocus('reasoning'))
    expect(columnFlex()).toBe('1 1 auto')
    act(() => useSessionStore.getState().setFocus('normal'))
    expect(columnFlex()).toBe(`0 0 ${2 * TOOL_PANEL_WIDTH + 8}px`)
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

  // The empty line is the only thing in the panel then, and the panel clips
  // sideways rather than scrolling: without a rule of its own the long path token
  // it names would be cut off at the narrowest panel.
  it('lets the empty line break its long path token', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    for (const id of ['mcp-panel-empty', 'lsp-panel-empty']) {
      expect(getComputedStyle(screen.getByTestId(id)).overflowWrap).toBe('break-word')
    }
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
