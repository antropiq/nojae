import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { LspPanel } from '../src/features/workbench/tools/LspPanel'
import type { LspSlice } from '../src/store/hubs'

// ---------------------------------------------------------------------------
// The LSP panel's control surface.
//
// The panel's rows are conversation-scoped switches, and the Editor's code pane
// obeys the same ones: a server off here is a dead Ctrl+click there. What this
// file pins down is the panel's surface: one switch per server and the head's
// **two** icon buttons — the wizard's entry point and the restart — and nothing
// else. The buttons are pinned **by name** rather than by a bare count, so a
// third one cannot slip in unnoticed while the feature's own two stay put.
//
// The hub state is handed in as the slice's own shape, which is also the proof
// that the panel reads `store/hubs.ts` without an adapter.
// ---------------------------------------------------------------------------

const SET_ME_UP = 'Set me up!'

function hub(overrides: Partial<LspSlice> = {}): LspSlice {
  return {
    servers: [{ id: 'pyright', label: 'Pyright', status: 'running' }],
    enabled: { pyright: true },
    loaded: true,
    locked: false,
    restarting: false,
    error: null,
    ...overrides,
  }
}

function renderPanel({
  slice = hub(),
  gatedByAgent = false,
  busy = false,
  batchActive = false,
  onOpen = () => undefined,
  onToggle = () => undefined,
  onRestart = () => undefined,
}: {
  slice?: LspSlice
  gatedByAgent?: boolean
  busy?: boolean
  batchActive?: boolean
  onOpen?: () => void
  onToggle?: (id: string, on: boolean) => void
  onRestart?: () => void
} = {}) {
  render(
    <LspPanel
      hub={slice}
      gatedByAgent={gatedByAgent}
      agentLabel="Chat"
      busy={busy}
      batchActive={batchActive}
      setup={{ label: SET_ME_UP, disabled: false, onOpen }}
      onToggle={onToggle}
      onRestart={onRestart}
    />,
  )
}

afterEach(cleanup)

describe('the LSP panel', () => {
  it('adds no control beyond the switches and the head’s two buttons', () => {
    renderPanel()

    expect(screen.getAllByRole('switch')).toHaveLength(1)
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(2)
    // The wizard's entry point comes first, then the restart — the order the head
    // reads left to right.
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      SET_ME_UP,
      'Restart LSP hub',
    ])
    expect(screen.getByTestId('lsp-setup')).toHaveAttribute('title', SET_ME_UP)
    expect(screen.getByTestId('lsp-restart')).toBeInTheDocument()
  })

  it('leaves the title, the row title and the restart button as they were', () => {
    renderPanel()

    expect(screen.getByTestId('lsp-panel-title').textContent).toBe('LSP tools')
    expect(screen.getByTestId('lsp-row-pyright')).toHaveAttribute(
      'title',
      'Use Pyright tools in this conversation',
    )
    expect(screen.getByTestId('lsp-restart')).toHaveAttribute(
      'title',
      'Restart the LSP hub: respawn every server from .nojae/lsp-settings.json',
    )
  })

  // A mode gate makes the rows inert and its tooltip says why, but never removes
  // them: the switches keep their values and stay on screen.
  it('stays in place while a mode gates the switches', () => {
    renderPanel({ gatedByAgent: true })

    expect(screen.queryByTestId('lsp-panel-gate')).not.toBeInTheDocument()
    expect(screen.getByTestId('lsp-row-pyright').getAttribute('title')).toContain('Chat')
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    expect(screen.getByRole('switch')).toBeDisabled()
    expect(screen.getByRole('switch')).toBeChecked()
  })

  // The name and the testid sit on the element that carries `role="switch"`, so a
  // spec reaching the switch by name finds it (TESTIDS rule 3: role + name is the
  // preferred handle, and it only works if the name is on the right element).
  it('names each switch for the conversation it belongs to', () => {
    renderPanel()

    expect(screen.getByRole('switch')).toHaveAccessibleName('LSP Pyright for this conversation')
    expect(screen.getByTestId('lsp-switch-pyright')).toBe(screen.getByRole('switch'))
  })

  it('freezes the switches with the conversation, and says so', () => {
    renderPanel({ slice: hub({ locked: true }) })

    expect(screen.getByRole('switch')).toBeDisabled()
    expect(screen.getByTestId('lsp-row-pyright')).toHaveAttribute(
      'title',
      'Toggles apply to the next conversation — restart to change them',
    )
  })

  // The allowlist a turn carries is decided before that turn runs, so a reply
  // streaming shuts the switches too.
  it('shuts the switches while a reply streams', () => {
    renderPanel({ busy: true })
    expect(screen.getByRole('switch')).toBeDisabled()
  })

  it('names a lazy server’s status without calling it a fault', () => {
    renderPanel({
      slice: hub({ servers: [{ id: 'pyright', label: 'Pyright', status: 'stopped' }] }),
    })

    expect(screen.getByTestId('lsp-row-pyright')).toHaveAttribute(
      'title',
      'Language server is stopped — its tools start on the first call',
    )
    expect(screen.getByTestId('lsp-status-pyright')).toHaveAttribute('title', 'Status: stopped')
  })

  it('writes a toggle through the store’s verb', () => {
    const onToggle = vi.fn()
    renderPanel({ onToggle })

    fireEvent.click(screen.getByRole('switch'))
    expect(onToggle).toHaveBeenCalledWith('pyright', false)
  })

  // Restarting respawns every server from a fresh scan, so a hub thread blocked in
  // a chat tool call would be killed mid-call: the button is only usable on an
  // idle conversation, and stays busy until the restart returns.
  it('refuses the restart while an inference runs, and while one is in flight', () => {
    renderPanel({ busy: true })
    expect(screen.getByTestId('lsp-restart')).toBeDisabled()
    cleanup()

    renderPanel({ busy: true, batchActive: true })
    expect(screen.getByTestId('lsp-restart')).toHaveAttribute(
      'title',
      'Unavailable while a batch runs',
    )
    cleanup()

    renderPanel({ slice: hub({ restarting: true }) })
    expect(screen.getByTestId('lsp-restart')).toBeDisabled()
    expect(screen.getByTestId('lsp-restart')).toHaveAccessibleName('Restarting LSP hub')
    expect(screen.getByTestId('lsp-restart')).toHaveAttribute(
      'title',
      'Restarting language servers…',
    )
  })

  // The wizard's entry point answers to none of the restart's rules: preparing an
  // entry touches no hub and no conversation.
  it('keeps the wizard’s entry point live through a lock, a lot and a stream', () => {
    renderPanel({ busy: true, batchActive: true, gatedByAgent: true, slice: hub({ locked: true }) })
    expect(screen.getByTestId('lsp-setup')).toBeEnabled()
  })

  // The route's refusal, verbatim: a panel that asked must not look merely empty.
  it('shows the route’s sentence when it refused this workspace', () => {
    renderPanel({ slice: hub({ error: 'this workspace has too many connectors running' }) })

    const line = screen.getByRole('alert')
    expect(line.textContent).toBe('this workspace has too many connectors running')
    // The refusal does not replace the rows the snapshot still holds.
    expect(screen.getAllByRole('switch')).toHaveLength(1)
  })
})
