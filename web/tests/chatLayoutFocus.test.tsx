import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'

import {
  useSplitter,
  type SizeVar,
  type SplitterOrientation,
} from '../src/shared/hooks/use-splitter'
import {
  FOCUS_VALUES,
  LAYOUT_FLAG_KEYS,
  PANEL_SIZE_KEYS,
  foldDock,
  focusOf,
  loadPanelSize,
  useSessionStore,
  type FocusValue,
  type PanelSizeKey,
} from '../src/store/session'

// The screen's geometry is one hook and one store, and this file is where that
// is pinned down: no CSS is involved, only the widths the splitters write.
//
// The rule the whole suite protects is that a width is *stored state*, never
// component state — the WorkBench's caret column and the Editor's splits read
// the same numbers, and a state change elsewhere must not destroy a dragged
// height. So every case asserts the store and the storage key, not a style.
//
// jsdom lays nothing out, so each shell's extent is stated directly on the
// element the hook measures.
afterEach(cleanup)

interface ShellProps {
  sizeKey: PanelSizeKey
  orientation?: SplitterOrientation
  minResized?: number
  minOther?: number
  maxRatio?: number
  sizeVar?: SizeVar
}

function Shell({
  sizeKey,
  orientation = 'horizontal',
  minResized,
  minOther,
  maxRatio,
  sizeVar,
}: ShellProps) {
  const shellRef = useRef<HTMLDivElement>(null)
  const resizedRef = useRef<HTMLDivElement>(null)
  const splitter = useSplitter({
    shellRef,
    resizedRef,
    sizeKey,
    orientation,
    ...(minResized !== undefined && { minResized }),
    ...(minOther !== undefined && { minOther }),
    ...(maxRatio !== undefined && { maxRatio }),
    ...(sizeVar !== undefined && { sizeVar }),
  })

  return (
    <div data-testid={`shell-${sizeKey}`} ref={shellRef} style={splitter.shellStyle}>
      <div data-testid={`resized-${sizeKey}`} ref={resizedRef} />
      <div data-testid={`bar-${sizeKey}`} {...splitter.handleProps} />
    </div>
  )
}

/** States the two numbers the hook measures: the shell's box and the pane's. */
function layOut(sizeKey: PanelSizeKey, { shell, pane }: { shell: number; pane: number }) {
  const shellEl = screen.getByTestId(`shell-${sizeKey}`)
  const paneEl = screen.getByTestId(`resized-${sizeKey}`)
  Object.defineProperty(shellEl, 'clientWidth', { configurable: true, value: shell })
  Object.defineProperty(shellEl, 'clientHeight', { configurable: true, value: shell })
  paneEl.getBoundingClientRect = () =>
    ({ width: pane, height: pane, top: 0, left: 0, right: pane, bottom: pane }) as DOMRect
}

function bar(sizeKey: PanelSizeKey): HTMLElement {
  return screen.getByTestId(`bar-${sizeKey}`)
}

function dragged(sizeKey: PanelSizeKey, axis: 'x' | 'y', from: number, to: number) {
  const handle = { [axis === 'x' ? 'clientX' : 'clientY']: from, pointerId: 1 }
  const moved = { [axis === 'x' ? 'clientX' : 'clientY']: to, pointerId: 1 }
  act(() => {
    fireEvent.pointerDown(bar(sizeKey), handle)
  })
  act(() => {
    fireEvent.pointerMove(bar(sizeKey), moved)
  })
  act(() => {
    fireEvent.pointerUp(bar(sizeKey), moved)
  })
}

function storedSize(sizeKey: PanelSizeKey): number | null {
  const raw = window.localStorage.getItem(`nojae:${sizeKey}`)
  return raw === null ? null : Number.parseInt(raw, 10)
}

// The observers the hook registers, so the detach half can be asserted too.
const observed = new Set<Element>()
let observers = 0

class FakeObserver {
  private target: Element | null = null

  constructor() {
    observers += 1
  }

  observe(target: Element) {
    this.target = target
    observed.add(target)
  }

  disconnect() {
    if (this.target) observed.delete(this.target)
  }

  unobserve(target: Element) {
    observed.delete(target)
  }
}

beforeEach(() => {
  window.localStorage.clear()
  useSessionStore.setState({ panelSizes: {} })
  resetLayout()
  observed.clear()
  observers = 0
  vi.stubGlobal('ResizeObserver', FakeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('a dragged width is store state', () => {
  it('writes the dragged height to the session store and to its key', () => {
    render(<Shell sizeKey="chatSplit" />)
    layOut('chatSplit', { shell: 800, pane: 200 })

    dragged('chatSplit', 'y', 500, 450)

    expect(useSessionStore.getState().panelSizes.chatSplit).toBe(250)
    expect(storedSize('chatSplit')).toBe(250)
  })

  it('comes back at the height a reload would read', () => {
    render(<Shell sizeKey="chatSplit" />)
    layOut('chatSplit', { shell: 800, pane: 200 })
    dragged('chatSplit', 'y', 500, 450)

    expect(loadPanelSize('chatSplit')).toBe(250)
  })

  it('starts from what storage holds, so the first paint is the left width', () => {
    window.localStorage.setItem('nojae:chatSplit', '300')
    const stored = loadPanelSize('chatSplit')
    if (stored !== null) useSessionStore.setState({ panelSizes: { chatSplit: stored } })

    render(<Shell sizeKey="chatSplit" />)

    expect(screen.getByTestId('bar-chatSplit')).toHaveAttribute('aria-valuenow', '300')
  })

  // The two WorkBench splitters are separate state: dragging one must never
  // move the other, which is what made a dragged dock look lost.
  it('keeps the dock and the composer on their own keys', () => {
    render(
      <>
        <Shell sizeKey="chatToolsColumn" orientation="vertical" />
        <Shell sizeKey="chatSplit" />
      </>,
    )
    layOut('chatToolsColumn', { shell: 800, pane: 300 })
    layOut('chatSplit', { shell: 800, pane: 200 })

    dragged('chatToolsColumn', 'x', 300, 360)

    expect(useSessionStore.getState().panelSizes.chatToolsColumn).toBe(360)
    expect(useSessionStore.getState().panelSizes.chatSplit).toBeUndefined()
    expect(storedSize('chatSplit')).toBeNull()
  })

  it('names one key per splitter the app owns, and no others', () => {
    expect(PANEL_SIZE_KEYS).toEqual([
      'chatToolsColumn',
      'chatSplit',
      'editorSidebar',
      'editorTerminal',
      'plannerTree',
    ])
  })

  // A state change anywhere else on the screen must not resize anything: a
  // focalisation, a fold or a view switch that touched a stored width would
  // silently destroy a height the user dragged.
  it('leaves a dragged width alone when other session state moves', () => {
    render(<Shell sizeKey="chatToolsColumn" orientation="vertical" />)
    layOut('chatToolsColumn', { shell: 800, pane: 300 })
    dragged('chatToolsColumn', 'x', 300, 360)

    act(() => {
      useSessionStore.getState().setActiveView('editor')
    })

    expect(useSessionStore.getState().panelSizes.chatToolsColumn).toBe(360)
    expect(storedSize('chatToolsColumn')).toBe(360)

    act(() => {
      useSessionStore.getState().setActiveView('workbench')
    })
  })
})

describe('the clamps', () => {
  it('never shrinks the sized pane below its own minimum', () => {
    render(<Shell sizeKey="chatSplit" minResized={96} />)
    layOut('chatSplit', { shell: 800, pane: 200 })

    dragged('chatSplit', 'y', 500, 900)

    expect(useSessionStore.getState().panelSizes.chatSplit).toBe(96)
  })

  it('never takes the other pane below its minimum', () => {
    render(<Shell sizeKey="chatSplit" minResized={96} minOther={160} />)
    layOut('chatSplit', { shell: 800, pane: 200 })

    dragged('chatSplit', 'y', 500, 0)

    expect(useSessionStore.getState().panelSizes.chatSplit).toBe(640)
  })

  it('caps the sidebar at half the shell, so the code pane stays usable', () => {
    render(<Shell sizeKey="editorSidebar" orientation="vertical" maxRatio={0.5} />)
    layOut('editorSidebar', { shell: 800, pane: 300 })

    dragged('editorSidebar', 'x', 300, 700)

    expect(useSessionStore.getState().panelSizes.editorSidebar).toBe(400)
  })

  // A hidden view answers no layout at all. Clamping a restored width against a
  // zero-size shell collapses it to the minimum — the bug that made a saved
  // split look lost after a refresh.
  it('leaves a restored width alone while the shell has no layout', () => {
    useSessionStore.setState({ panelSizes: { chatSplit: 300 } })
    render(<Shell sizeKey="chatSplit" />)
    layOut('chatSplit', { shell: 0, pane: 0 })

    act(() => {
      useSessionStore.getState().setPanelSize('chatSplit', 300)
    })

    expect(useSessionStore.getState().panelSizes.chatSplit).toBe(300)
    expect(storedSize('chatSplit')).toBe(300)
  })
})

describe('the keyboard and the reset', () => {
  it('grows and shrinks with the arrow keys along the bar’s own axis', () => {
    render(<Shell sizeKey="editorSidebar" orientation="vertical" />)
    layOut('editorSidebar', { shell: 800, pane: 300 })

    act(() => {
      fireEvent.keyDown(bar('editorSidebar'), { key: 'ArrowRight' })
    })
    expect(useSessionStore.getState().panelSizes.editorSidebar).toBe(184)

    act(() => {
      fireEvent.keyDown(bar('editorSidebar'), { key: 'ArrowLeft' })
    })
    expect(useSessionStore.getState().panelSizes.editorSidebar).toBe(160)
  })

  it('nudges from the shell’s CSS default when nothing was dragged yet', () => {
    render(<Shell sizeKey="chatSplit" minResized={96} />)
    layOut('chatSplit', { shell: 800, pane: 200 })

    act(() => {
      fireEvent.keyDown(bar('chatSplit'), { key: 'ArrowUp' })
    })

    // A fifth of the shell, then one step up.
    expect(useSessionStore.getState().panelSizes.chatSplit).toBe(184)
  })

  it('puts the CSS default back on Home, and clears the key', () => {
    render(<Shell sizeKey="chatSplit" />)
    layOut('chatSplit', { shell: 800, pane: 200 })
    dragged('chatSplit', 'y', 500, 450)

    act(() => {
      fireEvent.keyDown(bar('chatSplit'), { key: 'Home' })
    })

    expect(useSessionStore.getState().panelSizes.chatSplit).toBeUndefined()
    expect(storedSize('chatSplit')).toBeNull()
  })

  it('resets on a double-click as well', () => {
    render(<Shell sizeKey="chatSplit" />)
    layOut('chatSplit', { shell: 800, pane: 200 })
    dragged('chatSplit', 'y', 500, 450)

    act(() => {
      fireEvent.doubleClick(bar('chatSplit'))
    })

    expect(useSessionStore.getState().panelSizes.chatSplit).toBeUndefined()
  })
})

describe('the bar and the shell it sizes', () => {
  it('is a separator on the axis its name says', () => {
    render(<Shell sizeKey="editorSidebar" orientation="vertical" />)

    expect(bar('editorSidebar')).toHaveAttribute('role', 'separator')
    expect(bar('editorSidebar')).toHaveAttribute('aria-orientation', 'vertical')
    expect(bar('editorSidebar')).toHaveAttribute('tabindex', '0')
  })

  it('observes the shell while mounted, and lets go on unmount', () => {
    const w = render(<Shell sizeKey="chatSplit" />)
    expect(observers).toBe(1)
    expect(observed.size).toBe(1)

    w.unmount()
    expect(observed.size).toBe(0)
  })
})

// The two preferences that are a flag rather than a size. They live in the same
// store as the widths because both belong to the screen, and they are flags so a
// fold can never destroy a dragged height.
describe('the layout flags', () => {
  it('names one key per flag the shell owns', () => {
    // Three, and the third is the Editor's terminal fold: the same kind of
    // preference, and this store is the only writer of those keys.
    expect(LAYOUT_FLAG_KEYS).toEqual([
      'chatLeftHidden',
      'chatToolsCollapsed',
      'editorTerminalCollapsed',
    ])
  })

  it('remembers the hidden left column, so a reload comes back with the column hidden', () => {
    act(() => {
      useSessionStore.getState().setLeftColumnHidden(true)
    })

    expect(useSessionStore.getState().leftColumnHidden).toBe(true)
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('1')

    act(() => {
      useSessionStore.getState().setLeftColumnHidden(false)
    })
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('0')
  })

  it('remembers the dock fold as a flag, and leaves the dragged height alone', () => {
    render(<Shell sizeKey="chatToolsColumn" orientation="vertical" />)
    layOut('chatToolsColumn', { shell: 800, pane: 300 })
    dragged('chatToolsColumn', 'x', 300, 360)

    act(() => {
      useSessionStore.getState().setDockCollapsed(true)
    })

    expect(window.localStorage.getItem('nojae:chatToolsCollapsed')).toBe('1')
    // Folding never writes a size: expanding comes back at exactly the height the
    // user left it at.
    expect(storedSize('chatToolsColumn')).toBe(360)
    expect(loadPanelSize('chatToolsColumn')).toBe(360)
  })

  // The store hydrates its flags at module load, so the only way to watch that
  // happen is to load the module again against storage that already holds them.
  it('starts from what storage holds, so a reload restores the layout', async () => {
    window.localStorage.setItem('nojae:chatLeftHidden', '1')
    window.localStorage.setItem('nojae:chatToolsCollapsed', '1')

    vi.resetModules()
    const fresh = await import('../src/store/session')

    expect(fresh.useSessionStore.getState().leftColumnHidden).toBe(true)
    expect(fresh.useSessionStore.getState().dockCollapsed).toBe(true)
  })

  it('starts unhidden and unfolded when nothing was stored', async () => {
    vi.resetModules()
    const fresh = await import('../src/store/session')

    expect(fresh.useSessionStore.getState().leftColumnHidden).toBe(false)
    expect(fresh.useSessionStore.getState().dockCollapsed).toBe(false)
  })
})

describe('storage that refuses', () => {
  // Private mode: the split still works for the session, it just cannot be
  // remembered. Nothing may throw on the way.
  it('keeps dragging for the session when storage throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage disabled')
      },
    })

    try {
      render(<Shell sizeKey="chatSplit" />)
      layOut('chatSplit', { shell: 800, pane: 200 })
      dragged('chatSplit', 'y', 500, 450)

      expect(useSessionStore.getState().panelSizes.chatSplit).toBe(250)
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })
})

// ---------------------------------------------------------------------------
// The focus axis — the behavioural half of the layout suite.
//
// The axis is three values on one field, so the state that would empty the
// screen is not a state the store can be in: the exclusivity lives in the type
// and in the one setter, not in a CSS rule. The persisted `chatLeftHidden` flag
// is the hide toggle's alone: it folds the left column out of the flow and
// leaves the axis — and with it the composer — untouched. Nothing here touches
// a CSS file or a template — the widths the caret column must never move are
// asserted above.
//
// The Vue composable was a factory and each case called it afresh; this is one
// owner, so a "re-mount" is a reset of the in-memory half with the persisted half
// read back from storage, exactly as hydration does it.
// ---------------------------------------------------------------------------

const HIDDEN_KEY = 'nojae:chatLeftHidden'
const COLLAPSE_KEY = 'nojae:chatToolsCollapsed'
const [DOCK_SIZE_KEY, COMPOSER_SIZE_KEY] = ['nojae:chatToolsColumn', 'nojae:chatSplit']

function resetLayout(): void {
  const hidden = window.localStorage.getItem(HIDDEN_KEY) === '1'
  useSessionStore.setState({
    leftColumnHidden: hidden,
    dockCollapsed: false,
    focusView: 'normal',
  })
}

// The axis and the hide flag are two independent fields: the axis says which
// surface owns the screen, the flag says whether the left column is in the flow.
function focusValue(): FocusValue {
  return focusOf(useSessionStore.getState())
}

function hiddenFlag(): boolean {
  return useSessionStore.getState().leftColumnHidden
}

describe('the focus axis', () => {
  it('names three values, and no more', () => {
    expect(FOCUS_VALUES).toEqual(['normal', 'reasoning', 'conversation'])
  })

  // The conversation's own maximise mark, in its column at the very right of the
  // row: one click hands the axis to the conversation, a second one gives it
  // back — from any other value on the axis. The hide flag is untouched: the
  // axis never writes it.
  it('the conversation toggle hands the axis over and back', () => {
    for (const from of FOCUS_VALUES.filter((value) => value !== 'conversation')) {
      resetLayout()
      act(() => useSessionStore.getState().setFocus(from))
      act(() => useSessionStore.getState().toggleConversationFocus())
      expect(focusValue(), `from ${from}`).toBe('conversation')
      act(() => useSessionStore.getState().toggleConversationFocus())
      expect(focusValue(), `from ${from}`).toBe('normal')
    }

    // From `conversation` itself, the first click is the way back.
    resetLayout()
    act(() => useSessionStore.getState().setFocus('conversation'))
    act(() => useSessionStore.getState().toggleConversationFocus())
    expect(focusValue()).toBe('normal')
  })

  it('reaches the three values and round-trips through the control', () => {
    expect(focusValue()).toBe('normal')

    act(() => useSessionStore.getState().toggleFocus())
    expect(focusValue()).toBe('reasoning')
    act(() => useSessionStore.getState().toggleFocus())
    expect(focusValue()).toBe('normal')

    act(() => useSessionStore.getState().setFocus('conversation'))
    expect(focusValue()).toBe('conversation')
  })

  // All six ordered pairs: from any state to any other, the axis lands on the
  // target — never a leftover of the one left behind.
  it('never leaves two focalisations on at once', () => {
    for (const from of FOCUS_VALUES) {
      for (const to of FOCUS_VALUES) {
        if (from === to) continue
        resetLayout()
        act(() => useSessionStore.getState().setFocus(from))
        expect(focusValue()).toBe(from)
        act(() => useSessionStore.getState().setFocus(to))
        expect(focusValue()).toBe(to)
      }
    }
  })

  it('maximises the reasoning in one step from conversation', () => {
    act(() => useSessionStore.getState().setFocus('conversation'))
    act(() => useSessionStore.getState().toggleFocus())
    expect(focusValue()).toBe('reasoning')
  })

  it('ignores a value that is not on the axis', () => {
    act(() => useSessionStore.getState().toggleFocus())
    const junk = ['nonsense', undefined, null, '', 0, 'reasoning'] as unknown as FocusValue[]
    for (const value of junk) {
      act(() => useSessionStore.getState().setFocus(value))
      expect(focusValue()).toBe('reasoning')
    }
  })

  // The hide toggle is the flag's own gesture: it folds the column out of the
  // flow and leaves the axis — and with it the composer — alone.
  it('the hide toggle moves the flag alone, never the axis', () => {
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(hiddenFlag()).toBe(true)
    expect(focusValue()).toBe('normal')
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(hiddenFlag()).toBe(false)
    expect(focusValue()).toBe('normal')
  })

  // The flag and the axis are independent: a hidden column does not focus the
  // conversation, and the conversation does not hide the column for good.
  it('keeps the flag and the axis independent', () => {
    act(() => useSessionStore.getState().setLeftColumnHidden(true))
    expect(focusValue()).toBe('normal')
    act(() => useSessionStore.getState().setFocus('conversation'))
    expect(hiddenFlag()).toBe(true)
    act(() => useSessionStore.getState().setFocus('normal'))
    expect(hiddenFlag()).toBe(true)
    act(() => useSessionStore.getState().setLeftColumnHidden(false))
    expect(focusValue()).toBe('normal')
  })
})

describe('persistence of the layout', () => {
  // The asymmetry is a decision, not an oversight: the hidden column is a
  // furnishing preference and comes back; the focus axis is a reading mode —
  // reloading into `reasoning` or `conversation` would boot the app with no
  // composer, a screen with no way to speak to the model — so it does not.
  it('keeps the hidden column across a re-mount, and the focus not', () => {
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(hiddenFlag()).toBe(true)

    resetLayout()
    expect(hiddenFlag()).toBe(true)
    expect(focusValue()).toBe('normal')

    resetLayout()
    act(() => useSessionStore.getState().setFocus('reasoning'))
    resetLayout()
    expect(focusValue()).toBe('normal')
  })

  it('flips the flag through the control and writes it through', () => {
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('1')
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('0')
    expect(focusValue()).toBe('normal')
  })

  // There is no key for the reasoning half, and adding one is the mistake this
  // names: the layout persists exactly one flag, the hide toggle's.
  it('persists one flag for the layout, and no reasoning key', () => {
    // Of the shell's flags the hide toggle owns exactly one: `chatLeftHidden`,
    // and nothing carries `reasoning`.
    expect(LAYOUT_FLAG_KEYS.filter((key) => key.includes('reasoning'))).toEqual([])

    // The axis is memory-only: moving it writes nothing to storage.
    act(() => useSessionStore.getState().setFocus('reasoning'))
    expect(window.localStorage.length).toBe(0)

    // The hide toggle is the one gesture that writes a layout flag.
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('1')
    expect(window.localStorage.length).toBe(1)
  })

  it('leaves the splitter keys alone', () => {
    window.localStorage.setItem(DOCK_SIZE_KEY, '320')
    window.localStorage.setItem(COMPOSER_SIZE_KEY, '140')

    for (const from of FOCUS_VALUES) {
      for (const to of FOCUS_VALUES) {
        act(() => useSessionStore.getState().setFocus(from))
        act(() => useSessionStore.getState().setFocus(to))
        act(() => useSessionStore.getState().toggleFocus())
        act(() => useSessionStore.getState().toggleLeftHidden())
      }
    }

    expect(window.localStorage.getItem(DOCK_SIZE_KEY)).toBe('320')
    expect(window.localStorage.getItem(COMPOSER_SIZE_KEY)).toBe('140')
  })

  // The screen's two independent flags — the dock's fold and the hide toggle —
  // are never silently merged: the fold survives every state, in both orders.
  it('stays independent of the dock fold', () => {
    act(() => foldDock(true, false))
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('1')

    for (const gesture of ['toggleFocus', 'toggleLeftHidden', 'toggleFocus'] as const) {
      act(() => useSessionStore.getState()[gesture]())
    }
    act(() => useSessionStore.getState().setFocus('normal'))

    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('1')
    expect(focusValue()).toBe('normal')
  })

  it('works for the session when storage throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('storage disabled')
      },
    })

    try {
      expect(focusValue()).toBe('normal')
      act(() => useSessionStore.getState().toggleFocus())
      expect(focusValue()).toBe('reasoning')
      act(() => useSessionStore.getState().toggleLeftHidden())
      expect(hiddenFlag()).toBe(true)
      expect(focusValue()).toBe('reasoning')
      act(() => useSessionStore.getState().toggleFocus())
      expect(focusValue()).toBe('normal')
      act(() => useSessionStore.getState().setFocus('normal'))
      expect(focusValue()).toBe('normal')
      act(() => foldDock(true, false))
      expect(useSessionStore.getState().dockCollapsed).toBe(true)
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })
})

// The walk rather than one hop per case: a bug that only shows on the third hop
// (a leftover `view` behind a persisted flag, say) is invisible to the
// single-hop table. Every step is the gesture a user actually has.
describe('a walk through the states', () => {
  it('keeps the axis and the flag honest over a full cycle of both controls', () => {
    const steps: [() => void, FocusValue, boolean][] = [
      [() => useSessionStore.getState().toggleFocus(), 'reasoning', false],
      [() => useSessionStore.getState().toggleFocus(), 'normal', false],
      // The hide toggle folds the column and leaves the axis alone.
      [() => useSessionStore.getState().toggleLeftHidden(), 'normal', true],
      // The reasoning focus shows the column even while the flag says hidden.
      [() => useSessionStore.getState().toggleFocus(), 'reasoning', true],
      [() => useSessionStore.getState().toggleLeftHidden(), 'reasoning', false],
      [() => useSessionStore.getState().toggleLeftHidden(), 'reasoning', true],
      [() => useSessionStore.getState().toggleFocus(), 'normal', true],
      [() => useSessionStore.getState().toggleLeftHidden(), 'normal', false],
    ]

    expect(focusValue()).toBe('normal')
    expect(hiddenFlag()).toBe(false)
    for (const [gesture, expectedFocus, expectedFlag] of steps) {
      act(gesture)
      expect(focusValue()).toBe(expectedFocus)
      expect(hiddenFlag()).toBe(expectedFlag)
    }

    // Storage agrees with the live flag at the end of the walk, which is what a
    // reload reads back.
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('0')
  })

  it('leaves the dock fold alone when the axis walks, and the reverse', () => {
    act(() => foldDock(true, false))
    act(() => useSessionStore.getState().toggleFocus())
    act(() => useSessionStore.getState().toggleLeftHidden())
    act(() => useSessionStore.getState().toggleFocus())
    act(() => useSessionStore.getState().setFocus('normal'))
    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(focusValue()).toBe('normal')

    resetLayout()
    act(() => useSessionStore.getState().toggleFocus())
    act(() => foldDock(true, false))
    act(() => useSessionStore.getState().toggleLeftHidden())
    act(() => useSessionStore.getState().toggleFocus())
    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(focusValue()).toBe('normal')
  })
})

// The fold's lock. Folding resizes the box the reasoning timeline paints into,
// and that box is measured once per inference and then frozen, so a fold
// mid-reply leaves the stream flowing in the window computed before it. The busy
// verdict is the caller's — the chat store's own rule — read at the moment of
// the write, so no writer can slip past it: the dock's button is disabled for
// the reader, this is the guard.
describe('the fold while an inference runs', () => {
  it('refuses the fold, in both directions, and persists nothing', () => {
    act(() => foldDock(true, true))
    expect(useSessionStore.getState().dockCollapsed).toBe(false)
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBeNull()

    // And the same rule takes the fold as soon as it says idle.
    act(() => foldDock(true, false))
    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('1')
  })

  it('refuses to unfold as well', () => {
    window.localStorage.setItem(COLLAPSE_KEY, '1')
    useSessionStore.setState({ dockCollapsed: true })

    act(() => foldDock(false, true))
    expect(useSessionStore.getState().dockCollapsed).toBe(true)
    expect(window.localStorage.getItem(COLLAPSE_KEY)).toBe('1')
  })

  // The lock is the fold's only rule: the axis it shares the screen with is
  // untouched by it, so a reply cannot strand a focalisation.
  it('leaves the focus axis free while it holds the fold', () => {
    act(() => useSessionStore.getState().toggleFocus())
    act(() => useSessionStore.getState().toggleLeftHidden())
    expect(focusValue()).toBe('reasoning')
    expect(hiddenFlag()).toBe(true)
    act(() => foldDock(true, true))
    expect(useSessionStore.getState().dockCollapsed).toBe(false)
  })
})
