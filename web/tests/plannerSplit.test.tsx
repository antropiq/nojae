import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Providers } from '../src/app/providers'
import { PlannerView } from '../src/features/planner/PlannerView'
import { useSessionStore } from '../src/store/session'

// The Planner's split: a tree zone, a preview zone, and a bar between them whose
// width the user drags, nudges with the arrow keys and resets with `Home` or a
// double-click.
//
// What is asserted is the split's **contract** and not its geometry: a jsdom shell
// has no layout, so a computed ratio would only prove jsdom's own zeros. The
// width a split carries is read off the bar's own value (a separator answers to
// assistive tech with its current size), and the persistence is read off the
// session store and its storage key.

const SIZE_KEY = 'nojae:plannerTree'

/** Nothing watches a resize in jsdom, and the fallback listener is not the point. */
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function bar(): HTMLElement {
  return screen.getByTestId('planner-split-bar')
}

function storedSize(): number | undefined {
  return useSessionStore.getState().panelSizes.plannerTree
}

/** A gesture on the bar, as the keyboard raises it. */
function keyOnBar(key: string) {
  act(() => {
    fireEvent.keyDown(bar(), { key })
  })
}

async function mountShell() {
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', NoopObserver)
  useSessionStore.setState({ panelSizes: {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the Planner’s two zones and the bar between them', () => {
  it('shows a tree zone, a preview zone, and a vertical separator with a label', async () => {
    await mountShell()

    expect(screen.getByTestId('planner-tree-pane')).toBeInTheDocument()
    expect(screen.getByTestId('planner-preview-pane')).toBeInTheDocument()

    // §4.15: the bar is a separator carrying an orientation, a label and a value.
    expect(bar()).toHaveAttribute('role', 'separator')
    expect(bar()).toHaveAttribute('aria-orientation', 'vertical')
    expect(bar()).toHaveAttribute(
      'aria-label',
      'Resize the planning tree (drag, arrow keys, double-click to reset)',
    )
  })

  it('writes a nudged width under its own key', async () => {
    await mountShell()

    keyOnBar('ArrowRight')

    const width = storedSize()
    expect(width).toBeTypeOf('number')
    expect(window.localStorage.getItem(SIZE_KEY)).toBe(String(width))
  })

  it('comes back at the width already on file', async () => {
    window.localStorage.setItem(SIZE_KEY, '260')
    useSessionStore.setState({ panelSizes: { plannerTree: 260 } })
    await mountShell()

    // The bar's value is the size the hook hands the tree zone: the same number the
    // store was seeded with, so a reload comes back where it was left.
    expect(bar()).toHaveAttribute('aria-valuenow', '260')
  })

  it('puts the default back on a double-click or on Home', async () => {
    window.localStorage.setItem(SIZE_KEY, '260')
    useSessionStore.setState({ panelSizes: { plannerTree: 260 } })
    await mountShell()

    fireEvent.doubleClick(bar())

    expect(storedSize()).toBeUndefined()
    expect(window.localStorage.getItem(SIZE_KEY)).toBeNull()

    keyOnBar('ArrowRight')
    expect(storedSize()).toBeTypeOf('number')

    keyOnBar('Home')

    expect(storedSize()).toBeUndefined()
    expect(window.localStorage.getItem(SIZE_KEY)).toBeNull()
  })
})
