import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'

import { fakeXterm } from './support/terminal-harness'

// The xterm classes are replaced before the pane loads: a real emulator needs a
// browser (it measures its grid and draws into a canvas), and none of this file is
// about it. The fold is wiring — the pane reads a flag and asks for it to change.
vi.mock('@xterm/xterm', () => fakeXterm.modules.xterm)
vi.mock('@xterm/addon-fit', () => fakeXterm.modules.fit)
vi.mock('@xterm/addon-web-links', () => fakeXterm.modules.links)

// The two regions the shell lays out beside the terminal are other tasks' subjects,
// and a real Monaco cannot mount in jsdom at all.
vi.mock('../src/features/editor/tree/WorkspaceNavigator', () => ({
  WorkspaceNavigator: () => createElement('div', { 'data-testid': 'stub-nav' }),
  TREE_MIN_WIDTH: 160,
}))
vi.mock('../src/features/editor/buffers/EditorArea', () => ({
  EditorArea: () => createElement('div', { 'data-testid': 'stub-area' }),
  PANE_ID: 'editor-pane',
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorView } from '../src/features/editor/EditorView'
import { TERMINAL_BODY_ID } from '../src/features/editor/terminal/EditorTerminal'
import { density } from '../src/app/theme/density'
import { useSessionStore } from '../src/store/session'
import { useTerminalStore } from '../src/store/terminal'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The terminal strip's fold (the Chat tools dock's twin): a control at the right
// of the header's two session buttons that hides the terminal so the code pane
// above takes the room, and brings it back when clicked again.
//
// What is protected, and why each half is asserted where it is:
//
//   * The flag belongs to the **layout owner** (`EditorView`), exactly as the tools
//     dock's does: folding changes how much of the shell's height the terminal's row
//     gets, so only the owner of that box can answer to it. The header's button
//     therefore asks, never keeps.
//   * It is a **flag, not a size**, and it persists — a dragged terminal height
//     survives a fold untouched, so unfolding comes back to it.
//   * The **bar goes with the body** and the terminal's row stops naming the dragged
//     basis, which is what hands the room to the code row's `1 1 auto`.
//   * The body is hidden with `display`, never unmounted: the host element has to
//     keep existing so the emulator and the ResizeObserver that fits it survive the
//     fold, and the observer fires again on unfold — which is what re-lays-out the
//     grid.
//
// The old file read `theme.css` for the geometry, the way the other Editor geometry
// tests did. There is no stylesheet to read in the target: the geometry is the
// component's own, so the same rules are asserted on the elements the theme is
// written onto — the habit `editorTabStripShape.test.tsx` set.
// ---------------------------------------------------------------------------

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** A socket that answers nothing: the pane opens one on mount, and this file is not
 * about what it says. */
class StubSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 3
  readyState = StubSocket.OPEN
  onopen: (() => void) | null = null
  onmessage: (() => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  send() {}
  close() {
    this.readyState = StubSocket.CLOSED
  }
}

const COLLAPSE_KEY = 'nojae:editorTerminalCollapsed'
const SIZE_KEY = 'nojae:editorTerminal'

function fold(): HTMLElement {
  return screen.getByTestId('terminal-fold')
}

function styles(testid: string): CSSStyleDeclaration {
  const el = document.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`no element for ${testid}`)
  return getComputedStyle(el)
}

/** `true` when the body is on screen, per the `display` switch. */
function shown(): boolean {
  return styles('editor-terminal-body').display !== 'none'
}

function slotStyle(): CSSStyleDeclaration {
  return styles('editor-terminal-slot')
}

function headStyle(): CSSStyleDeclaration {
  return styles('editor-terminal-head')
}

async function mountView() {
  await act(async () => {
    render(
      <Providers>
        <EditorView />
      </Providers>,
    )
  })
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', NoopObserver)
  vi.stubGlobal('WebSocket', StubSocket)
  fakeXterm.reset()
  useTerminalStore.setState({ status: 'idle', message: 'no session', cwd: '', pid: null })
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  useSessionStore.setState({ activeView: 'editor', terminalCollapsed: false, panelSizes: {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  fakeXterm.reset()
})

describe('the terminal header’s fold control', () => {
  it('is the last of the header’s right-aligned buttons, after kill', async () => {
    await mountView()
    const buttons = screen
      .getByTestId('editor-terminal-head')
      .querySelectorAll('button') as NodeListOf<HTMLElement>

    expect(buttons).toHaveLength(3)
    // Renew, kill, fold — the order the brief names.
    expect(buttons[0]?.dataset.testid).toBe('terminal-new')
    expect(buttons[1]?.dataset.testid).toBe('terminal-kill')
    expect(buttons[2]?.dataset.testid).toBe('terminal-fold')

    // An icon button in the app's idiom, and never disabled: folding is always
    // available, with or without a live session.
    expect(fold().tagName).toBe('BUTTON')
    expect(fold().hasAttribute('disabled')).toBe(false)
    expect(fold().getAttribute('type')).toBe('button')
  })

  it('says what it does, and answers its state to assistive tech', async () => {
    await mountView()

    expect(fold()).toHaveAttribute('aria-expanded', 'true')
    expect(fold()).toHaveAttribute('aria-label', 'Hide the terminal')
    expect(fold().getAttribute('title')).toContain('Hide the terminal')
    expect(fold()).toHaveAttribute('aria-controls', TERMINAL_BODY_ID)

    fireEvent.click(fold())

    expect(fold()).toHaveAttribute('aria-expanded', 'false')
    expect(fold()).toHaveAttribute('aria-label', 'Show the terminal')
    // The body is out of the flow, so there is nothing for it to control.
    expect(fold().getAttribute('aria-controls')).toBeNull()
  })
})

describe('folding and unfolding the terminal', () => {
  it('hides the body and hands the row to the code pane, then restores it', async () => {
    // A dragged height on file, so "the stored size survives the fold" is a
    // statement about a real value rather than about a default.
    window.localStorage.setItem(SIZE_KEY, '260')
    useSessionStore.setState({ panelSizes: { editorTerminal: 260 } })
    await mountView()

    expect(shown()).toBe(true)
    expect(slotStyle().flexBasis).toBe('260px')
    // The resizer is the fold's other half: a bar for a pane that is not there
    // would drag nothing.
    expect(screen.getByTestId('editor-terminal-resizer')).toBeInTheDocument()
    expect(styles('editor-code-row').flexGrow).toBe('1')

    fireEvent.click(fold())

    expect(shown()).toBe(false)
    // The head strip is what stays: it carries the control that brings the pane
    // back, so a fold can never hide its own undo.
    expect(screen.getByTestId('editor-terminal-head')).toBeInTheDocument()
    expect(screen.queryByTestId('editor-terminal-resizer')).not.toBeInTheDocument()
    // The dragged height is not written to the layout while folded, so it comes
    // back exactly as it was left.
    expect(slotStyle().flexGrow).toBe('0')
    expect(slotStyle().flexBasis).toBe('auto')
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('1')
    expect(window.localStorage.getItem(SIZE_KEY)).toBe('260')

    fireEvent.click(fold())

    expect(shown()).toBe(true)
    expect(screen.getByTestId('editor-terminal-resizer')).toBeInTheDocument()
    expect(slotStyle().flexBasis).toBe('260px')
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('0')
  })

  it('opens folded when the preference was saved that way', async () => {
    window.localStorage.setItem(COLLAPSE_KEY, '1')
    useSessionStore.setState({ terminalCollapsed: true })
    await mountView()

    expect(shown()).toBe(false)
    expect(fold()).toHaveAttribute('aria-expanded', 'false')
    // Unfolding is one click away, from the strip that is still on screen.
    fireEvent.click(fold())
    expect(shown()).toBe(true)
  })

  it('keeps the shell mounted across both states, so a live shell is never lost', async () => {
    await mountView()
    const pane = screen.getByTestId('editor-terminal')
    const host = screen.getByTestId('terminal-host')

    fireEvent.click(fold())
    expect(screen.getByTestId('editor-terminal')).toBe(pane)
    // The host element survives, which is what keeps the emulator and the observer
    // that fits it alive — and the emulator was created once, not once per state.
    expect(screen.getByTestId('terminal-host')).toBe(host)
    expect(fakeXterm.state.terminals).toHaveLength(1)

    fireEvent.click(fold())
    expect(screen.getByTestId('terminal-host')).toBe(host)
    expect(fakeXterm.state.terminals).toHaveLength(1)
  })
})

describe('the fold’s geometry, as shipped', () => {
  it('sizes the terminal’s row by its head strip instead of its dragged height', async () => {
    useSessionStore.setState({ panelSizes: { editorTerminal: 260 } })
    await mountView()
    expect(slotStyle().flexGrow).toBe('0')
    expect(slotStyle().flexBasis).toBe('260px')

    act(() => useSessionStore.getState().setTerminalCollapsed(true))

    // The positive half: the dragged size is not named at all once folded, and the
    // row is sized by its own content — the head strip.
    expect(slotStyle().flexBasis).toBe('auto')
    expect(slotStyle().flexGrow).toBe('0')
    expect(slotStyle().flexShrink).toBe('0')
    // The code row keeps the room either way, and it is the row that absorbs the
    // height — the same shape at every width the app supports.
    expect(styles('editor-code-row').flexGrow).toBe('1')
  })

  it('leaves the row alone when nothing was ever dragged', async () => {
    await mountView()
    // No dragged size: the row takes the shell's own default, and folding still
    // takes the bar and the body out.
    expect(slotStyle().flexGrow).toBe('0')
    expect(screen.getByTestId('editor-terminal-resizer')).toBeInTheDocument()

    act(() => useSessionStore.getState().setTerminalCollapsed(true))
    expect(screen.queryByTestId('editor-terminal-resizer')).not.toBeInTheDocument()
    expect(slotStyle().flexBasis).toBe('auto')
  })

  it('sizes its control like the two beside it, and drops the body’s hairline', async () => {
    await mountView()
    const size = `${density.rowHeight + 4}px`
    for (const testid of ['terminal-new', 'terminal-kill', 'terminal-fold']) {
      expect(styles(testid).width).toBe(size)
      expect(styles(testid).height).toBe(size)
      expect(styles(testid).flexGrow).toBe('0')
    }

    // Folded, the head strip is the whole pane: the body's edge would otherwise be
    // a second line against the status bar.
    expect(headStyle().borderBottomWidth).toBe('1px')
    act(() => useSessionStore.getState().setTerminalCollapsed(true))
    expect(headStyle().borderBottomWidth).toBe('0px')
  })
})

// The head strip's height is its own content plus its padding — nothing else.
// The framework that used to sit under this app put a 1rem bottom margin on every
// button, which in a one-row strip is not spacing but height: it made the head
// taller than its contents and left the three buttons riding high instead of
// centred on the text beside them.
describe('the head strip’s height', () => {
  it('gives its buttons no margin, so no button decides the height', async () => {
    await mountView()
    for (const testid of ['terminal-new', 'terminal-kill', 'terminal-fold']) {
      expect(styles(testid).margin).toBe('0px')
    }
  })

  it('stays one centred row: `align-items: center` and a single small padding', async () => {
    await mountView()
    const head = headStyle()
    expect(head.display).toBe('flex')
    // Centred, not baseline-aligned: the buttons are 28 px tall boxes, so a
    // baseline row would sit them high against 14 px of text.
    expect(head.alignItems).toBe('center')
    // The density token vertically: a strip, not a panel.
    expect(head.minHeight).toBe(`${density.rowHeight}px`)
    expect(head.paddingTop).not.toBe(head.paddingLeft)
  })
})
