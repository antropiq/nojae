import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

import { ToolsDock } from '../src/features/workbench/tools/ToolsDock'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useHubStore } from '../src/store/hubs'
import { useWorkspaceStore } from '../src/store/workspace'
import { jsonResponse, lspPayloadBody, mcpPayloadBody, resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// A tool panel waits for the read that lists its rows.
//
// The dock snapshots this folder's connectors and language servers on entry to a
// conversation, and until that read answers the panel holds no verdict about the
// workspace. Saying "no connector is switched on" while the read is still out is
// therefore a lie about a folder that has them — the panel spins instead, in the
// space the rows will take.
//
// The three answers a read can give are the three bodies: rows, nothing, or a
// sentence. A snapshot that is still out is not a fourth answer, it is the absence
// of one, and only the spinner is drawn for it. A conversation whose toggles are
// already frozen is not waiting either: its read is over by rule.
// ---------------------------------------------------------------------------

const EMPTY_MCP = { connectors: [] }
const EMPTY_LSP = { servers: [] }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** The hub reads answer only when the case hands them a body (or a refusal). */
function stubHubReads(gate: Promise<(kind: 'mcp' | 'lsp') => Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/mcp')) return (await gate)('mcp')
      if (key.startsWith('/api/lsp')) return (await gate)('lsp')
      if (key.startsWith('/api/agents')) return jsonResponse({ agents: [] })
      if (key.startsWith('/api/config')) {
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      }
      return jsonResponse({})
    }),
  )
}

function reset(): void {
  resetChat('/w/proj')
  useWorkspaceStore.setState({ booted: true, poolRefusal: null })
  // The retry budget is the client's own rule and not what these cases are about.
  queryClient.setDefaultOptions({ queries: { retry: false } })
}

beforeEach(reset)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetChat()
})

function renderDock() {
  return render(
    <Providers>
      <ToolsDock />
    </Providers>,
  )
}

describe('a panel waits for its snapshot', () => {
  it('spins while the read is out, and holds no verdict about the workspace', async () => {
    const gate = deferred<(kind: 'mcp' | 'lsp') => Response>()
    stubHubReads(gate.promise)
    renderDock()

    for (const kind of ['mcp', 'lsp'] as const) {
      expect(screen.getByTestId(`${kind}-panel-loading`)).toBeInTheDocument()
      // The sentence that says nothing is switched on is not drawn for a read that
      // has not answered, and neither is a row the panel was never told about.
      expect(screen.queryByTestId(`${kind}-panel-empty`)).not.toBeInTheDocument()
      expect(screen.queryByTestId(`${kind}-panel-error`)).not.toBeInTheDocument()
    }
    // The panel itself, its title and its controls stay put: only its body waits.
    expect(screen.getByTestId('mcp-panel-title')).toBeInTheDocument()
    expect(screen.getByTestId('mcp-restart')).toBeInTheDocument()
    expect(screen.getByTestId('lsp-setup')).toBeInTheDocument()

    gate.resolve((kind) => jsonResponse(kind === 'mcp' ? mcpPayloadBody() : lspPayloadBody()))
    await waitFor(() => expect(screen.getByTestId('mcp-row-console')).toBeInTheDocument())

    for (const kind of ['mcp', 'lsp'] as const) {
      expect(screen.queryByTestId(`${kind}-panel-loading`)).not.toBeInTheDocument()
      expect(screen.queryByTestId(`${kind}-panel-empty`)).not.toBeInTheDocument()
    }
    expect(screen.getByTestId('lsp-row-pyright')).toBeInTheDocument()
  })

  // The empty line is the read's answer, so it arrives when the read does.
  it('says nothing is switched on only once the read has answered with nothing', async () => {
    const gate = deferred<(kind: 'mcp' | 'lsp') => Response>()
    stubHubReads(gate.promise)
    renderDock()

    expect(screen.getByTestId('mcp-panel-loading')).toBeInTheDocument()

    gate.resolve((kind) =>
      jsonResponse(kind === 'mcp' ? mcpPayloadBody(EMPTY_MCP) : lspPayloadBody(EMPTY_LSP)),
    )
    await waitFor(() => expect(screen.getByTestId('mcp-panel-empty')).toBeInTheDocument())

    expect(screen.getByTestId('lsp-panel-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('mcp-panel-loading')).not.toBeInTheDocument()
    expect(screen.queryByTestId('lsp-panel-loading')).not.toBeInTheDocument()
  })

  // A refusal is a sentence about the folder, and it is never painted as a wait.
  it('shows the route’s sentence instead of the spinner when it refuses', async () => {
    const gate = deferred<(kind: 'mcp' | 'lsp') => Response>()
    stubHubReads(gate.promise)
    renderDock()

    gate.resolve(() => jsonResponse({ detail: 'too many connectors running' }, false, 429))
    await waitFor(() => expect(screen.getByTestId('mcp-panel-error')).toBeInTheDocument())

    expect(screen.getByTestId('lsp-panel-error').textContent).toBe('too many connectors running')
    expect(screen.queryByTestId('mcp-panel-loading')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mcp-panel-empty')).not.toBeInTheDocument()
  })

  // A frozen toggle set is a read that is over by rule, so waiting on it would be
  // a spinner that never stops.
  it('does not wait on a conversation whose toggles are already frozen', () => {
    stubHubReads(Promise.resolve(() => jsonResponse(mcpPayloadBody())))
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, locked: true },
      lsp: { ...state.lsp, locked: true },
    }))
    renderDock()

    for (const kind of ['mcp', 'lsp'] as const) {
      expect(screen.queryByTestId(`${kind}-panel-loading`)).not.toBeInTheDocument()
      expect(screen.getByTestId(`${kind}-panel-empty`)).toBeInTheDocument()
    }
  })
})

describe('a read that never answered', () => {
  // The panel spins while the snapshot is out, so a read that broke without a
  // sentence must leave one behind: an unanswered read would otherwise spin on an
  // answer that is not coming.
  it('leaves the panel a sentence rather than an endless wait', async () => {
    const gate = deferred<(kind: 'mcp' | 'lsp') => Response>()
    stubHubReads(gate.promise)
    const load = useHubStore.getState().load('mcp')

    gate.reject(new TypeError('Failed to fetch'))
    await load

    expect(useHubStore.getState().mcp.loaded).toBe(false)
    expect(useHubStore.getState().mcp.error).toContain('Network unavailable')
  })
})
