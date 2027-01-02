import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ViewTabs } from '../src/features/shell/ViewTabs'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

describe('the screen controls', () => {
  it('offers exactly three tabs, in order, and marks the one that is active', () => {
    render(<ViewTabs activeView="workbench" onSelect={() => undefined} />)

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Planner', 'WorkBench', 'Editor'])
    expect(screen.getByRole('tab', { name: 'WorkBench' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Editor' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Planner' })).toHaveAttribute('aria-selected', 'false')
  })

  it('marks the Planner active when it is the screen showing', () => {
    render(<ViewTabs activeView="planner" onSelect={() => undefined} />)

    expect(screen.getByTestId('tab-planner')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'false')
  })

  // A running lot pins the app to the WorkBench: the tabs stay on the bar, inert,
  // rather than disappearing from under the user.
  it('keeps all three present and inert while a batch runs', () => {
    render(<ViewTabs activeView="workbench" onSelect={() => undefined} batchActive />)

    for (const testId of ['tab-planner', 'tab-workbench', 'tab-editor']) {
      const tab = screen.getByTestId(testId)
      expect(tab).toBeDisabled()
      expect(tab).toHaveAttribute('title', 'Unavailable while a batch runs')
    }
  })

  it('says which screen is active, whichever it is', () => {
    render(<ViewTabs activeView="editor" onSelect={() => undefined} />)

    expect(screen.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'true')
  })

  it('answers a click by naming the screen, and by nothing else', async () => {
    const onSelect = vi.fn()
    render(<ViewTabs activeView="workbench" onSelect={onSelect} />)

    await userEvent.click(screen.getByTestId('tab-editor'))

    expect(onSelect).toHaveBeenCalledWith('editor')
    // The control owns no state of its own: the same screen is still marked
    // active until the store says otherwise.
    expect(screen.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'false')

    await userEvent.click(screen.getByTestId('tab-planner'))

    expect(onSelect).toHaveBeenCalledWith('planner')
    expect(screen.getByTestId('tab-planner')).toHaveAttribute('aria-selected', 'false')
  })

  // A strip, not a pair of buttons: one tab stop for the two of them, and the
  // arrow keys walk it. The screen changes on Enter, not on a walk.
  it('moves the caret with the arrow keys, and selects on Enter', async () => {
    const onSelect = vi.fn()
    render(<ViewTabs activeView="workbench" onSelect={onSelect} />)

    await userEvent.click(screen.getByTestId('tab-workbench'))
    await userEvent.keyboard('{ArrowLeft}')

    expect(screen.getByTestId('tab-planner')).toHaveFocus()
    expect(onSelect).not.toHaveBeenCalled()

    await userEvent.keyboard('{Enter}')

    expect(onSelect).toHaveBeenCalledWith('planner')
  })
})
