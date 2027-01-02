import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { setMeUpLabel } from '../src/shared/domain/wizard-rules'
import { useChatStore } from '../src/store/chat'
import { hubAllowlists, useHubStore, type HubsState } from '../src/store/hubs'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { mcpPayloadBody, resetChat, stubRoutes } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The tools dock keeps its body whatever the tool rows are.
//
// A fresh workspace has no `.nojae/lsp-settings.json` (the app seeds only the
// template there, never the declaration), so the LSP hub answers with nothing. A
// hub with nothing switched on is a panel that says so, never one that leaves the
// dock: the panels, the dock body that holds them, its bar and its fold control
// are all independent of what a declaration file holds.
//
// The MCP panel's own rows are the app's tools, so it says nothing about a file:
// what it says is that this conversation has nothing switched on, and where the
// switches are.
// ---------------------------------------------------------------------------

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The rows a workspace with no declaration file gets: Nojaé's own tools. */
function appOwnedRows() {
  return [
    { id: 'console', label: 'Console', status: 'running' },
    { id: 'fedit', label: 'File editor', status: 'running' },
    { id: 'planner', label: 'Planner', status: 'running' },
    { id: 'interaction', label: 'Interaction', status: 'running' },
  ]
}

function appOwnedPayload() {
  return appOwnedRows().map((row) => ({
    ...row,
    active: true,
    error: null,
    appOwned: true,
    description: 'What this tool is for.',
  }))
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
        connectors: mcp ? appOwnedPayload() : [],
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

// The read answered in every case below: what these cases vary is what it answered
// with, not whether it came back at all (a snapshot still out is a spinner).
function seedHubs(): void {
  const connectors = mcp ? appOwnedRows() : []
  const servers = lsp ? [{ id: 'pyright', label: 'Pyright', status: 'running' }] : []
  useHubStore.setState({
    mcp: {
      connectors,
      enabled: Object.fromEntries(connectors.map((entry) => [entry.id, true])),
      loaded: true,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: {
      servers,
      enabled: Object.fromEntries(servers.map((entry) => [entry.id, true])),
      loaded: true,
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
  useWorkspaceStore.setState({ workspace: '' })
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
  // it answers to the flag alone: with nothing switched on the strip is still
  // foldable, so the control is never a button pretending it has no body.
  it('folds and unfolds with nothing switched on', () => {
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
  it('carries the counts when it folds with rows to switch', () => {
    renderShell()

    fireEvent.click(screen.getByTestId('workbench-dock-toggle'))
    const on = appOwnedRows().length
    expect(screen.getByTestId('workbench-dock-summary').textContent).toBe(
      `MCP ${on}/${on} · LSP 1/1`,
    )
  })
})

// A restart re-launches the app's own connectors from the code definition and the
// declared ones from the file, so its title names both sources and never claims
// the app's tools live in the file.
describe('the MCP restart names both of its sources', () => {
  it('says the app’s connectors come from their built-in definition', () => {
    renderShell()

    const title = screen.getByTestId('mcp-restart').getAttribute('title') ?? ''
    expect(title).toContain('built-in definition')
    expect(title).toContain('.nojae/mcp-settings.json')
    // It is not "every connector from the file": the app's own are not there.
    expect(title).not.toMatch(/every connector/i)
  })
})

// The app's own rows and no declaration file: one switch each, labelled as the
// tools they are, all on — and a turn carries every one of them.
describe('the app’s own tools are switches like any other', () => {
  it('offers every one of them, labelled, with their status and all on', () => {
    renderShell()

    for (const row of appOwnedRows()) {
      const line = screen.getByTestId(`mcp-row-${row.id}`)
      // The label and nothing else: this dock carries no app-owned badge and no
      // second mark, so the row reads as the tool it is.
      expect(line.textContent).toBe(row.label)
      expect(screen.getByTestId(`mcp-switch-${row.id}`)).toBeChecked()
      expect(screen.getByTestId(`mcp-status-${row.id}`)).toHaveAttribute('title', 'Status: running')
      expect(line).toHaveAttribute('title', `Use ${row.label} tools in this conversation`)
      // The switch is the row's only control: nothing here edits or removes one.
      expect(within(line).getAllByRole('switch')).toHaveLength(1)
      expect(within(line).queryAllByRole('button')).toHaveLength(0)
    }
    // The two kinds of row are drawn alike: the declared server's switch and dot
    // are the same controls, and no row carries a second kind of marker.
    expect(screen.getByTestId('lsp-switch-pyright')).toBeChecked()
    expect(screen.getByTestId('lsp-status-pyright')).toHaveAttribute('title', 'Status: running')
  })

  // The snapshot is what the workspace activated: a payload of the app's own
  // rows and no declaration file gives one toggle each, ON by default.
  it('snapshots the app’s own rows and carries them all in the allowlist', async () => {
    resetChat()
    stubRoutes({ mcp: mcpPayloadBody({ connectors: appOwnedPayload() }) })

    await useHubStore.getState().load('mcp')

    const ids = appOwnedRows().map((row) => row.id)
    expect(useHubStore.getState().mcp.connectors.map((entry) => entry.id)).toEqual(ids)
    expect(useHubStore.getState().mcp.enabled).toEqual(
      Object.fromEntries(ids.map((id) => [id, true])),
    )
    expect(hubAllowlists().mcpEnabled).toEqual(ids)
  })

  // Switching a row off in Settings stops activating it, so it leaves the
  // snapshot; switching it back on restores it after the conversation unlocks.
  it('drops a row the workspace stops activating, and restores it after unlock', async () => {
    resetChat()
    let rows = appOwnedPayload()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({
              installed: true,
              connectors: rows,
              externalsError: null,
              built: false,
            }),
          }) as Response,
      ),
    )

    await useHubStore.getState().load('mcp')
    const ids = appOwnedRows().map((row) => row.id)
    expect(useHubStore.getState().mcp.connectors.map((entry) => entry.id)).toEqual(ids)

    // Started: the frozen set survives whatever Settings now answers.
    useHubStore.getState().lock()
    const dropped = ids[1] as string
    rows = appOwnedPayload().filter((row) => row.id !== dropped)
    await useHubStore.getState().load('mcp')
    expect(useHubStore.getState().mcp.connectors.map((entry) => entry.id)).toEqual(ids)

    // Unlock re-snapshots against the saved set, then against the set it got back.
    useHubStore.getState().unlock()
    await vi.waitFor(() =>
      expect(useHubStore.getState().mcp.connectors.map((entry) => entry.id)).not.toContain(dropped),
    )
    expect(dropped in useHubStore.getState().mcp.enabled).toBe(false)

    rows = appOwnedPayload()
    await useHubStore.getState().load('mcp')
    expect(useHubStore.getState().mcp.connectors.map((entry) => entry.id)).toEqual(ids)
    expect(useHubStore.getState().mcp.enabled[dropped]).toBe(true)
  })
})

describe('an empty panel says what is true', () => {
  // The app's tools are always rows, so an empty MCP panel means nothing is
  // switched on for this conversation — not that a file should declare one.
  it('says nothing is switched on, and that the switches are Settings’', () => {
    mcp = false
    lsp = false
    seedHubs()
    renderShell()

    const line = screen.getByTestId('mcp-panel-empty')
    expect(line.textContent).toContain('Settings → MCP')
    expect(line.textContent).toContain(setMeUpLabel())
    // Neither a declaration file to create nor a damaged file to repair.
    expect(line.textContent).not.toContain('.nojae/mcp-settings.json')
    expect(line.textContent).not.toMatch(/damag/i)
    // The panel stays, and the wizard's entry point stays live beside it.
    expect(screen.getByTestId('mcp-panel')).toBeInTheDocument()
    expect(screen.getByTestId('mcp-setup')).toBeInTheDocument()
  })

  // The language-server panel is a different fact, and keeps its own sentence: a
  // workspace with no declaration declares nothing.
  it('keeps the LSP line naming both files', () => {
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

  // A read that refused this workspace is the route's sentence, never the empty
  // line: the two are about different things.
  it('shows the route’s sentence instead of the empty line when the read failed', () => {
    useHubStore.setState({
      mcp: {
        connectors: [],
        enabled: {},
        loaded: false,
        locked: false,
        restarting: false,
        error: 'this workspace has too many connectors running',
      },
    })
    renderShell()

    expect(screen.getByTestId('mcp-panel-error').textContent).toBe(
      'this workspace has too many connectors running',
    )
    expect(screen.queryByTestId('mcp-panel-empty')).not.toBeInTheDocument()
  })

  it('keeps the switch list instead of the empty line when rows are there', () => {
    renderShell()

    expect(screen.queryByTestId('mcp-panel-empty')).not.toBeInTheDocument()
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
    expect(state.mcp.connectors.map((entry) => entry.id)).toEqual(
      appOwnedRows().map((row) => row.id),
    )
    expect(state.lsp.servers.map((entry) => entry.id)).toEqual(['pyright'])
  })
})
