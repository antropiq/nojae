import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { useRef } from 'react'

import {
  useSplitter,
  type SizeVar,
  type SplitterOrientation,
} from '../src/shared/hooks/use-splitter'
import {
  LAYOUT_FLAG_KEYS,
  PANEL_SIZE_KEYS,
  loadPanelSize,
  useSessionStore,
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

  it('reaches the layout through the shell’s custom property', () => {
    render(<Shell sizeKey="editorSidebar" orientation="vertical" sizeVar="--bi-editor-sidebar" />)
    layOut('editorSidebar', { shell: 800, pane: 300 })
    dragged('editorSidebar', 'x', 300, 360)

    expect(screen.getByTestId('shell-editorSidebar')).toHaveStyle({
      '--bi-editor-sidebar': '360px',
    })
  })

  // A shell that sizes its panes with flex rather than with grid tracks gets the
  // basis pair instead — the WorkBench column is that kind of shell.
  it('sizes a flex shell through the pane pair when no property is named', () => {
    const { result } = renderHook(() =>
      useSplitter({
        shellRef: { current: null },
        resizedRef: { current: null },
        sizeKey: 'chatSplit',
      }),
    )
    act(() => {
      useSessionStore.getState().setPanelSize('chatSplit', 250)
    })

    expect(result.current.sizedPaneStyle).toEqual({ flex: '0 0 250px' })
    expect(result.current.otherPaneStyle).toEqual({ flex: '1 1 auto' })
    expect(result.current.shellStyle).toBeUndefined()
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
    expect(LAYOUT_FLAG_KEYS).toEqual(['chatLeftHidden', 'chatToolsCollapsed'])
  })

  it('remembers the hidden left column, so a reload comes back conversation-focused', () => {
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
