import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The tools dock's fold.
//
// The fold is asserted through the real `WorkBenchView`: the flag lives in the
// session store, which is the one owner the view and the dock both read, so the
// click's effect is read back from the store rather than from a component's copy.
//
// Why the lock exists: folding resizes the box the reasoning timeline paints
// into, and that box is measured once per inference and frozen — so a fold
// mid-reply leaves the stream flowing in the window computed before it.
// Disabling the button is the reader's half; `foldDock`'s guard is the half that
// holds for every writer.
//
// jsdom lays nothing out, so no size is asserted here: the dock's dragged height
// and its bar are `chatLayoutFocus.test.tsx`'s and `workbenchCaretColumn.test.tsx`'s.
// ---------------------------------------------------------------------------

// The panel and both splitters ask for observers; jsdom has none.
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
      body = { installed: true, connectors: [], externalsError: null, built: false }
    else if (key.startsWith('/api/lsp'))
      body = { installed: true, servers: [], serversError: null, built: false }
    return { ok: true, status: 200, json: async () => body } as Response
  })
}

function foldButton(): HTMLElement {
  return screen.getByTestId('workbench-dock-toggle')
}

function streamReply(on: boolean): void {
  act(() => useChatStore.setState({ phase: on ? 'reasoning' : 'idle' }))
}

function resetLayout(): void {
  useSessionStore.setState({ dockCollapsed: false, leftColumnHidden: false, focusView: 'normal' })
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopObserver)
  vi.stubGlobal('fetch', stubbedBackend())
  resetChat()
  resetLayout()
  streamReply(false)
  useWorkspaceStore.setState({ workspace: '', field: '' })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetChat()
  resetLayout()
  streamReply(false)
})

function renderShell() {
  return render(
    <Providers>
      <WorkBenchView />
    </Providers>,
  )
}

function collapsed(): boolean {
  return useSessionStore.getState().dockCollapsed
}

describe('the tools dock fold', () => {
  it('folds and unfolds at rest, and writes the flag through', () => {
    renderShell()

    expect(foldButton()).toBeInTheDocument()
    expect(foldButton()).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(true)
    expect(window.localStorage.getItem('nojae:chatToolsCollapsed')).toBe('1')
    expect(foldButton()).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(false)
    expect(window.localStorage.getItem('nojae:chatToolsCollapsed')).toBe('0')
  })

  // The lock itself: disabled while the model replies, and the click answered
  // without the flag moving (the guard is what makes the rule hold for a writer
  // that is not the button).
  it('refuses the fold while a reply streams, and releases it', () => {
    streamReply(true)
    renderShell()

    expect(foldButton()).toBeDisabled()
    expect(useChatStore.getState().busy(), 'the lock reads the store rule').toBe(true)

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(false)
    expect(window.localStorage.getItem('nojae:chatToolsCollapsed')).toBeNull()

    streamReply(false)
    expect(foldButton()).toBeEnabled()

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(true)
  })

  // Unfolding is refused too — the box changes either way — and the reason is on
  // the control, so a locked button is not read as a broken one.
  it('refuses to unfold while a reply streams, and says why', () => {
    window.localStorage.setItem('nojae:chatToolsCollapsed', '1')
    useSessionStore.setState({ dockCollapsed: true })
    streamReply(true)
    renderShell()

    expect(collapsed()).toBe(true)
    expect(foldButton().getAttribute('title')).toContain('Locked while the model is replying')

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(true)
    expect(window.localStorage.getItem('nojae:chatToolsCollapsed')).toBe('1')
  })

  // The control is disabled, never removed: the dock's own head strip and its
  // summary still read off the fold, and a button that vanished mid-reply and came
  // back afterwards would read as a bug rather than as a lock.
  it('keeps the control on screen while it is locked', () => {
    renderShell()
    expect(screen.getByTestId('workbench-dock-title')).toBeInTheDocument()

    streamReply(true)
    expect(foldButton()).toBeInTheDocument()
    expect(screen.getByTestId('workbench-dock-title')).toBeInTheDocument()
  })

  // A lot owns the conversation across the gap between two task turns, where the
  // phase is back to idle: the lock reads the store's busy rule, not the phase.
  it('holds the fold for a running lot as well', () => {
    renderShell()
    act(() => useChatStore.setState({ lotActive: true }))

    expect(foldButton()).toBeDisabled()
    fireEvent.click(foldButton())
    expect(collapsed()).toBe(false)

    act(() => useChatStore.setState({ lotActive: false }))
  })

  // The fold is a flag and not a hub verdict: with nothing declared the strip is
  // still foldable, so the control is never a button pretending it has no body.
  it('folds and unfolds with nothing declared', () => {
    useHubStore.setState({
      mcp: {
        connectors: [],
        enabled: {},
        loaded: false,
        locked: false,
        restarting: false,
        error: null,
      },
      lsp: {
        servers: [],
        enabled: {},
        loaded: false,
        locked: false,
        restarting: false,
        error: null,
      },
    })
    renderShell()

    expect(foldButton()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(foldButton())
    expect(collapsed()).toBe(true)
    expect(screen.queryByTestId('workbench-tools-dock-panels')).not.toBeInTheDocument()

    fireEvent.click(foldButton())
    expect(collapsed()).toBe(false)
    expect(screen.getByTestId('workbench-tools-dock-panels')).toBeInTheDocument()
  })
})
