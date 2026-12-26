import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { focusOf, useSessionStore, type FocusValue } from '../src/store/session'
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
  useWorkspaceStore.setState({ workspace: '' })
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

function conversationButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-conversation')
}

function hideButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-hide')
}

function liveButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-live-view')
}

function focusValue(): string {
  return focusOf(useSessionStore.getState())
}

describe('the caret column', () => {
  it('sits between the two columns of the row under the status bar', () => {
    renderShell()

    const shell = screen.getByTestId('workbench-view')
    // The screen is a column: the status strip on top, the row below it.
    expect(shell.children[0]).toHaveAttribute('data-testid', 'workbench-status-bar')
    const row = shell.children[1] as HTMLElement
    const order = Array.from(row.children).map((child) => child.getAttribute('data-testid'))
    expect(order).toEqual([
      'workbench-left-column',
      'workbench-caret',
      'workbench-right-column',
      'workbench-conversation-caret',
    ])
  })

  it('renders the three controls of the caret column, focus on top, in that order', () => {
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

  // The conversation's maximise mark moved out of the caret column into the new
  // column of its own, at the very right of the row, past the conversation
  // panel: one control, and it drives the conversation value of the axis.
  it('puts the conversation maximise strip at the very right of the row', () => {
    renderShell()

    expect(conversationButton()).toBeInTheDocument()
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'false')
    expect(conversationButton()).toHaveAccessibleName('Maximise the conversation')

    fireEvent.click(conversationButton())
    expect(focusValue()).toBe('conversation')
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'true')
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

  it('hides the column, and persists it, leaving the composer on screen', () => {
    renderShell()

    fireEvent.click(hideButton())
    expect(useSessionStore.getState().leftColumnHidden).toBe(true)
    // The axis is untouched: the conversation and the composer stay on screen.
    expect(focusValue()).toBe('normal')
    expect(screen.getByTestId('workbench-left-column')).toHaveStyle({ display: 'none' })
    expect(screen.getByTestId('workbench-composer-pane')).not.toHaveStyle({ display: 'none' })
    expect(hideButton()).toHaveAttribute('aria-pressed', 'true')
    expect(hideButton()).toHaveAccessibleName('Show the tool column')
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('1')

    fireEvent.click(hideButton())
    expect(focusValue()).toBe('normal')
    expect(screen.getByTestId('workbench-left-column')).not.toHaveStyle({ display: 'none' })
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('0')
  })

  // The reasoning panel lives in the left column, so the reasoning focus shows it
  // even while the hide flag says otherwise — the screen is never emptied.
  it('shows the column while the reasoning owns the screen, even when hidden', () => {
    renderShell()

    fireEvent.click(hideButton())
    expect(screen.getByTestId('workbench-left-column')).toHaveStyle({ display: 'none' })

    fireEvent.click(focusButton())
    expect(focusValue()).toBe('reasoning')
    expect(screen.getByTestId('workbench-left-column')).not.toHaveStyle({ display: 'none' })
    expect(useSessionStore.getState().leftColumnHidden).toBe(true)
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

    for (const state of ['normal', 'reasoning', 'conversation'] as FocusValue[]) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-left-column')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-right-column')).toBeInTheDocument()
      expect(screen.getByTestId('reasoning-panel')).toBeInTheDocument()
      expect(screen.getByTestId('conversation-panel')).toBeInTheDocument()
      expect(screen.getByTestId('composer')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-caret')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-conversation-caret')).toBeInTheDocument()
    }
  })

  // The caret column is the one surface no state hides: it is where the way back
  // lives, so it is never conditional and never display:none. The conversation
  // maximise column leaves the flow only while the reasoning owns the screen —
  // hidden by a state, still in the tree.
  it('never hides the caret column', () => {
    renderShell()

    for (const state of ['normal', 'reasoning', 'conversation'] as FocusValue[]) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-caret')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-conversation-caret')).toBeInTheDocument()
    }
    act(() => useSessionStore.getState().setFocus('reasoning'))
    expect(screen.getByTestId('workbench-conversation-caret')).toHaveStyle({ display: 'none' })
  })

  // The maximised conversation owns the column's height too: the composer's bar
  // and its splitter leave the flow (hidden, still mounted), so the transcript is
  // the column's only pane and nothing else claims a pixel of it.
  it('takes the whole column height while the conversation is maximised', () => {
    renderShell()

    expect(screen.getByTestId('workbench-composer-pane')).not.toHaveStyle({ display: 'none' })
    expect(screen.getByTestId('workbench-composer-resizer')).not.toHaveStyle({ display: 'none' })

    act(() => useSessionStore.getState().setFocus('conversation'))
    expect(screen.getByTestId('workbench-composer-pane')).toHaveStyle({ display: 'none' })
    expect(screen.getByTestId('workbench-composer-resizer')).toHaveStyle({ display: 'none' })
    // Hidden, never unmounted: the draft and its staged rows survive the gesture.
    expect(screen.getByTestId('composer')).toBeInTheDocument()
    expect(screen.getByTestId('conversation-panel')).toBeInTheDocument()

    act(() => useSessionStore.getState().setFocus('normal'))
    expect(screen.getByTestId('workbench-composer-pane')).not.toHaveStyle({ display: 'none' })
    expect(screen.getByTestId('workbench-composer-resizer')).not.toHaveStyle({ display: 'none' })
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
})
