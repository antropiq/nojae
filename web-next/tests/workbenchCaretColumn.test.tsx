import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { focusOf, useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The caret column and the two-column shell it drives.
//
// What is pinned here is the *shape* of the layout as state: the caret column
// toggles the left column, the three focalisations each answer with one display
// value, and nothing a state hides is ever unmounted (invariant 8) — a reasoning
// panel that left the tree would re-cut every row of the session and lose its
// scroll position. The widths themselves are `chatLayoutFocus.test.tsx`'s; no
// size is asserted here, and no CSS file is read.
//
// jsdom lays nothing out, so the real geometry belongs to the e2e gate.
// ---------------------------------------------------------------------------

// The panel and both splitters ask for observers; jsdom has none. A no-op is
// enough — nothing in this file asserts a measurement.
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

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopObserver)
  vi.stubGlobal('fetch', stubbedBackend())
  resetChat()
  useSessionStore.setState({ leftColumnHidden: false, dockCollapsed: false, focusView: 'normal' })
  useWorkspaceStore.setState({ workspace: '', field: '' })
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

function focusButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-focus')
}

function hideButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-hide')
}

function liveButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-live-view')
}

/** The display value each column carries — the only thing a state may change. */
function columnDisplay(testid: string): string {
  const el = screen.getByTestId(testid)
  return getComputedStyle(el).display
}

function focusValue(): string {
  return focusOf(useSessionStore.getState())
}

describe('the caret column', () => {
  it('is the third item of the row, between the two columns', () => {
    renderShell()

    const shell = screen.getByTestId('workbench-view')
    const order = Array.from(shell.children).map((child) => child.getAttribute('data-testid'))
    expect(order).toEqual(['workbench-left-column', 'workbench-caret', 'workbench-right-column'])
  })

  it('renders three controls, focus on top, in that order', () => {
    renderShell()

    const buttons = screen.getByTestId('workbench-focus-gutter').querySelectorAll('button')
    expect(buttons).toHaveLength(3)
    expect(buttons[0]).toBe(focusButton())
    expect(buttons[1]).toBe(hideButton())
    expect(buttons[2]).toBe(liveButton())
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')).toBeTruthy()
    }
  })

  // One icon per state of the same control, so the mark cannot move: the box is
  // the button's and only the icon inside it changes.
  it('draws a different mark per state, and never a second one', () => {
    renderShell()

    const mark = () => focusButton().querySelector('svg')
    expect(mark()).not.toBeNull()
    const atRest = mark()?.getAttribute('data-testid')

    fireEvent.click(focusButton())
    const maximised = mark()?.getAttribute('data-testid')
    expect(maximised).toBeTruthy()
    expect(maximised).not.toBe(atRest)
    expect(focusButton().querySelectorAll('svg')).toHaveLength(1)

    fireEvent.click(focusButton())
    expect(mark()?.getAttribute('data-testid')).toBe(atRest)
  })

  it('drives the focus axis, and its aria-pressed follows', () => {
    renderShell()

    expect(focusButton()).toHaveAttribute('aria-pressed', 'false')
    expect(focusButton()).toHaveAccessibleName('Show the reasoning only')

    fireEvent.click(focusButton())
    expect(focusValue()).toBe('reasoning')
    expect(focusButton()).toHaveAttribute('aria-pressed', 'true')
    expect(focusButton()).toHaveAccessibleName('Restore the tool column')

    fireEvent.click(focusButton())
    expect(focusValue()).toBe('normal')
  })

  it('owns the third value, and persists it', () => {
    renderShell()

    fireEvent.click(hideButton())
    expect(focusValue()).toBe('conversation')
    expect(useSessionStore.getState().leftColumnHidden).toBe(true)
    expect(hideButton()).toHaveAttribute('aria-pressed', 'true')
    expect(hideButton()).toHaveAccessibleName('Show the tool column')
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('1')

    fireEvent.click(hideButton())
    expect(focusValue()).toBe('normal')
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('0')
  })

  // The way back is one gesture: from a hidden column, the focus control uncovers
  // it and maximises the timeline in the same step.
  it('uncovers the column and maximises in one click', () => {
    renderShell()

    fireEvent.click(hideButton())
    fireEvent.click(focusButton())
    expect(focusValue()).toBe('reasoning')
    expect(useSessionStore.getState().leftColumnHidden).toBe(false)
  })

  it('starts in the state storage describes, not a fresh one', () => {
    window.localStorage.setItem('nojae:chatLeftHidden', '1')
    useSessionStore.setState({ leftColumnHidden: true, focusView: 'normal' })
    renderShell()

    expect(hideButton()).toHaveAttribute('aria-pressed', 'true')
    expect(hideButton()).toHaveAccessibleName('Show the tool column')
  })

  it('switches the Live View, and locks it while an inference runs', () => {
    renderShell()

    expect(useChatStore.getState().liveView).toBe(true)
    expect(liveButton()).toHaveAccessibleName('Show the whole reasoning history')

    act(() => useChatStore.setState({ phase: 'reasoning' }))
    expect(liveButton()).toBeDisabled()
    expect(liveButton()).toHaveAttribute('title', 'Locked while the model is replying')
    fireEvent.click(liveButton())
    expect(useChatStore.getState().liveView).toBe(true)

    act(() => useChatStore.setState({ phase: 'idle' }))
    expect(liveButton()).toBeEnabled()
    fireEvent.click(liveButton())
    expect(useChatStore.getState().liveView).toBe(false)
    expect(liveButton()).toHaveAccessibleName('Keep only the reasoning on screen')
  })
})

describe('the two-column shell', () => {
  // Invariant 8, on the WorkBench's own axis: a state hides a column, it never
  // takes it out of the tree.
  it('keeps both columns mounted in all three focalisations', () => {
    renderShell()

    for (const state of ['normal', 'reasoning', 'conversation'] as const) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-left-column')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-right-column')).toBeInTheDocument()
      expect(screen.getByTestId('reasoning-panel')).toBeInTheDocument()
      expect(screen.getByTestId('conversation-panel')).toBeInTheDocument()
      expect(screen.getByTestId('composer')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-caret')).toBeInTheDocument()
    }
  })

  it('moves the display of the columns, one state at a time', () => {
    renderShell()

    expect(columnDisplay('workbench-left-column')).toBe('flex')
    expect(columnDisplay('workbench-right-column')).toBe('flex')

    fireEvent.click(focusButton())
    expect(columnDisplay('workbench-left-column')).toBe('flex')
    expect(columnDisplay('workbench-right-column')).toBe('none')

    fireEvent.click(focusButton())
    fireEvent.click(hideButton())
    expect(columnDisplay('workbench-left-column')).toBe('none')
    expect(columnDisplay('workbench-right-column')).toBe('flex')
  })

  // The caret column is the one surface no state hides: it is where the way back
  // lives, so it is never conditional and never display:none.
  it('never hides the caret column', () => {
    renderShell()

    for (const state of ['normal', 'reasoning', 'conversation'] as const) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-caret')).toBeInTheDocument()
      expect(columnDisplay('workbench-caret')).toBe('flex')
    }
  })

  // The fold is a flag, not a size: the dock's dragged height stays in the store
  // and in its key while the fold comes and goes.
  it('folds the dock without touching its dragged height', () => {
    renderShell()
    act(() => useSessionStore.getState().setPanelSize('chatToolsColumn', 360))

    act(() => useSessionStore.getState().setDockCollapsed(true))
    expect(screen.queryByTestId('workbench-dock-resizer')).not.toBeInTheDocument()
    expect(useSessionStore.getState().panelSizes.chatToolsColumn).toBe(360)
    expect(window.localStorage.getItem('nojae:chatToolsColumn')).toBe('360')

    act(() => useSessionStore.getState().setDockCollapsed(false))
    expect(screen.getByTestId('workbench-dock-resizer')).toBeInTheDocument()
    expect(useSessionStore.getState().panelSizes.chatToolsColumn).toBe(360)
  })

  // The reasoning state takes the dock and its bar out of the left column as
  // well: left in the flow the dock would still claim its minimum height.
  it('takes the dock out of the flow when the timeline owns the screen', () => {
    renderShell()
    expect(screen.getByTestId('workbench-tools-dock')).toBeInTheDocument()

    fireEvent.click(focusButton())
    expect(screen.getByTestId('workbench-tools-dock')).toBeInTheDocument()
    expect(columnDisplay('workbench-tools-dock')).toBe('none')
    // Hidden, not removed: the bar is the same element when the state leaves.
    expect(screen.getByTestId('workbench-dock-resizer')).toBeInTheDocument()
    expect(columnDisplay('workbench-dock-resizer')).toBe('none')
  })

  // Each column carries its own bar, and each bar sizes only its own column.
  it('gives each column its own separator', () => {
    renderShell()

    for (const id of ['workbench-dock-resizer', 'workbench-composer-resizer']) {
      const bar = screen.getByTestId(id)
      expect(bar).toHaveAttribute('role', 'separator')
      expect(bar).toHaveAttribute('aria-orientation', 'horizontal')
      expect(bar).toHaveAttribute('tabindex', '0')
    }
  })

  // A dragged width reaches the pane it sizes, and only that one: the composer's
  // basis moves and the dock's stays where the user left it.
  it('sizes the pane its own bar dragged', () => {
    renderShell()

    act(() => useSessionStore.getState().setPanelSize('chatSplit', 250))
    expect(screen.getByTestId('workbench-composer-pane')).toHaveStyle({ flex: '0 0 250px' })
    expect(screen.getByTestId('workbench-tools-dock')).not.toHaveStyle({ flex: '0 0 250px' })

    act(() => useSessionStore.getState().setPanelSize('chatToolsColumn', 360))
    expect(screen.getByTestId('workbench-tools-dock')).toHaveStyle({ flex: '0 0 360px' })
    expect(screen.getByTestId('workbench-composer-pane')).toHaveStyle({ flex: '0 0 250px' })
  })
})
