import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { NoticeStack } from '../src/features/editor/notices/NoticeStack'
import { MAX_VISIBLE_NOTICES, useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'

// ---------------------------------------------------------------------------
// The notice stack, mounted for real.
//
// The queue, the dedupe window, the cap and which tones expire are the store's, and
// `editorNotices.test.ts` asserts all of that. What is asserted here is the two things
// only a mounted component answers:
//
//   * the stack is **the Editor's** — it is not on screen over the WorkBench, and the
//     notices survive the switch because the store owns them;
//   * a line is dismissible, and dismissing one line leaves the others.
//
// And the rule the whole feature is named for: the stack is the *write* channel. A read
// that failed (a search, the quick-open listing) never reaches it — that is asserted in
// the two dialog suites, where the refusal is shown beside the field that asked.
// ---------------------------------------------------------------------------

function mount(): void {
  render(
    <Providers>
      <NoticeStack />
    </Providers>,
  )
}

function lines(): string[] {
  const stack = document.querySelector('[data-testid="notice-stack"]')
  if (!stack) return []
  return [
    ...stack.querySelectorAll(
      '[data-testid="notice-error"], [data-testid="notice-warn"], [data-testid="notice-ok"]',
    ),
  ].map((node) => node.textContent ?? '')
}

beforeEach(() => {
  useNoticesStore.getState().clear()
  useSessionStore.getState().setActiveView('editor')
})

afterEach(() => {
  cleanup()
  useNoticesStore.getState().clear()
})

describe('the stack is the Editor’s channel', () => {
  it('shows nothing while there is no news', () => {
    mount()

    expect(document.querySelector('[data-testid="notice-stack"]')).toBeNull()
  })

  it('is not on screen over the WorkBench, and comes back with the tab', () => {
    mount()
    act(() => useNoticesStore.getState().notice('error', 'Could not save src/a.py', 'src/a.py'))
    expect(screen.getByTestId('notice-stack')).toBeInTheDocument()

    act(() => useSessionStore.getState().setActiveView('workbench'))
    expect(document.querySelector('[data-testid="notice-stack"]')).toBeNull()

    // The notice itself survived: the store owns it, not the component.
    act(() => useSessionStore.getState().setActiveView('editor'))
    expect(lines()).toHaveLength(1)
  })
})

describe('a line is dismissible', () => {
  it('the × takes one line, and leaves the rest', () => {
    mount()
    act(() => {
      useNoticesStore.getState().notice('error', 'Could not save src/a.py', 'src/a.py')
      useNoticesStore.getState().notice('warn', 'The disk moved under src/b.py', 'src/b.py')
    })
    expect(lines()).toHaveLength(2)

    const first = screen.getAllByTestId('notice-dismiss')[0] as HTMLElement
    fireEvent.click(first)

    expect(lines()).toEqual(['The disk moved under src/b.py'])
  })

  // The cap is the store's, and the stack renders exactly what it holds: three lines is
  // what a bottom-centre stack holds without covering the pane.
  it('renders the store’s cap, and no more', () => {
    mount()
    act(() => {
      for (let index = 0; index < MAX_VISIBLE_NOTICES + 2; index += 1) {
        useNoticesStore.getState().notice('error', `refusal ${index}`, `src/${index}.py`)
      }
    })

    expect(lines()).toHaveLength(MAX_VISIBLE_NOTICES)
  })

  // A refusal is named as one: the role is what a screen reader asserts on, and a
  // confirmation must not shout.
  it('a refusal is an alert and a confirmation is a status', () => {
    mount()
    act(() => {
      useNoticesStore.getState().notice('error', 'Could not rename src/a.py', 'src/a.py')
    })
    expect(screen.getByTestId('notice-error').getAttribute('role')).toBe('alert')

    act(() => {
      useNoticesStore.getState().notice('ok', 'Saved src/a.py', 'src/a.py')
    })
    expect(screen.getByTestId('notice-ok').getAttribute('role')).toBe('status')
  })
})
