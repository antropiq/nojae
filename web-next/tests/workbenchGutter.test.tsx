import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { FocusGutter, GUTTER_MARK_SIZE } from '../src/features/workbench/tools/FocusGutter'
import { useChatStore } from '../src/store/chat'
import { focusOf, useSessionStore } from '../src/store/session'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The focus gutter's six marks, as Material **Outlined** icons.
//
// This is the rewritten half of the old gutter suite. What used to be asserted
// was the *mechanism*: that each mark is one glyph of the generated "JetBrains
// Mono Nerd Icons UI" face, whose code points a Python table subsets into a
// woff2. Decision 3 retires that face — the six marks are pure interface icons,
// so they are Material Icons now — and with the mechanism goes the structural
// half of the old file (the assertion that the generated `BI-UI-GLYPHS` block is
// present in the component). That half is **dropped, not converted**: a lint rule
// forbidding a marker that nothing writes would enforce nothing. What replaces it
// is the rule that stops the marks coming back: the PUA lint rule, which fails
// the build on a private-use code point anywhere outside the terminal's font
// stack.
//
// What is left to assert is the behaviour the face used to carry:
//
//   * one `SvgIcon` per control, and a **different** one per state of it — the
//     box is the button's and only the icon inside changes, so a mark cannot move
//     under the cursor;
//   * the mark centres by its own bounds, because the `SvgIcon` *is* the flex
//     item (the face used to achieve this by subsetting the *Propo* variant so
//     each advance equalled its own ink);
//   * no private-use code point reaches the DOM;
//   * the strip is never hidden by a state, and the Live View's lock still holds.
//
// The real centring is measured in the e2e spec; jsdom lays nothing out, so what
// is pinned here is the CSS the centring rests on.
// ---------------------------------------------------------------------------

/** The six marks, in the order DESIGN-SYSTEM §4.2 maps them. */
const MARKS = {
  focusAtRest: 'OpenInFullOutlinedIcon',
  focusMaximised: 'CloseFullscreenOutlinedIcon',
  hideColumn: 'ChevronLeftOutlinedIcon',
  showColumn: 'ChevronRightOutlinedIcon',
  liveViewOff: 'VisibilityOutlinedIcon',
  liveViewOn: 'VisibilityOffOutlinedIcon',
} as const

function focusButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-focus')
}

function hideButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-hide')
}

function liveButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-live-view')
}

function buttons(): HTMLElement[] {
  return Array.from(screen.getByTestId('workbench-focus-gutter').querySelectorAll('button'))
}

/** The one `SvgIcon` a control draws, by its Material name. */
function markOf(button: HTMLElement): string {
  const icons = button.querySelectorAll('svg')
  expect(icons, 'the control draws exactly one icon').toHaveLength(1)
  return icons[0]?.getAttribute('data-testid') ?? ''
}

function focusValue(): string {
  return focusOf(useSessionStore.getState())
}

beforeEach(() => {
  resetChat()
  useSessionStore.setState({ focusView: 'normal', leftColumnHidden: false, dockCollapsed: false })
})

afterEach(() => {
  cleanup()
  resetChat()
  useSessionStore.setState({ focusView: 'normal', leftColumnHidden: false })
})

describe('the six marks', () => {
  it('draws one Material icon per control, in a labelled button', () => {
    render(<FocusGutter />)

    expect(buttons()).toHaveLength(3)
    for (const button of buttons()) {
      expect(button.getAttribute('aria-label')).toBeTruthy()
      const icon = button.querySelector('svg')
      expect(icon).not.toBeNull()
      // The icon is decoration: a screen reader gets the button's label, never a
      // character.
      expect(icon).toHaveAttribute('aria-hidden', 'true')
    }

    expect(markOf(focusButton())).toBe(MARKS.focusAtRest)
    expect(markOf(hideButton())).toBe(MARKS.hideColumn)
    expect(markOf(liveButton())).toBe(MARKS.liveViewOn)
  })

  // Restore must not reuse the maximise motif: "this surface can be maximised" at
  // rest, "give the column back" once it owns the screen.
  it('shows the restore mark once the reasoning owns the screen', () => {
    render(<FocusGutter />)

    fireEvent.click(focusButton())
    expect(focusValue()).toBe('reasoning')
    expect(markOf(focusButton())).toBe(MARKS.focusMaximised)

    fireEvent.click(focusButton())
    expect(markOf(focusButton())).toBe(MARKS.focusAtRest)
  })

  it('points the chevron at what the click will do', () => {
    render(<FocusGutter />)

    fireEvent.click(hideButton())
    expect(focusValue()).toBe('conversation')
    expect(markOf(hideButton())).toBe(MARKS.showColumn)

    fireEvent.click(hideButton())
    expect(markOf(hideButton())).toBe(MARKS.hideColumn)
  })

  // The closed eye while the mode keeps only what the panel can hold (the
  // default), the open one once the whole history is on screen.
  it('draws the Live View’s own pair', () => {
    render(<FocusGutter />)
    expect(useChatStore.getState().liveView).toBe(true)
    expect(markOf(liveButton())).toBe(MARKS.liveViewOn)

    fireEvent.click(liveButton())
    expect(useChatStore.getState().liveView).toBe(false)
    expect(markOf(liveButton())).toBe(MARKS.liveViewOff)
  })

  // Decision 3, in its checkable form: the marks are icons, not code points of a
  // subset font. Nothing in the strip carries a private-use character, and no font
  // face is asked for one.
  it('carries no private-use code point', () => {
    render(<FocusGutter />)

    const text = screen.getByTestId('workbench-focus-gutter').textContent ?? ''
    expect(text).toBe('')
    for (const button of buttons()) {
      for (const character of button.textContent ?? '') {
        const codePoint = character.codePointAt(0) ?? 0
        expect(codePoint < 0xe000 || codePoint > 0xf8ff).toBe(true)
      }
    }
  })

  // The centring the retired face used to provide: an `SvgIcon` has no advance at
  // all, so the mark centres by its own bounds once it is the flex item. The box
  // is the button's, one size for every mark, and it never animates.
  it('centres the mark in the button’s own box', () => {
    render(<FocusGutter />)

    for (const button of buttons()) {
      const style = getComputedStyle(button)
      expect(style.display).toBe('flex')
      expect(style.alignItems).toBe('center')
      expect(style.justifyContent).toBe('center')
      // No *size* animation: Material's own fade is on the background, and a mark
      // that grew, moved or re-padded itself would take the target out from under
      // the cursor.
      const animated = style.transition.match(
        /\b(width|height|transform|margin|padding|top|left)\b/g,
      )
      expect(animated, `the mark animates ${animated?.join(', ')}`).toBeNull()
      expect(button).toHaveStyle({
        width: `${GUTTER_MARK_SIZE}px`,
        height: `${GUTTER_MARK_SIZE}px`,
      })
    }
  })
})

describe('the strip the marks sit in', () => {
  // The gutter is the one surface all three focalisations keep: it is where the
  // way back always lives, so no state hides it and nothing renders it
  // conditionally.
  it('stays mounted and visible through the whole focus axis', () => {
    render(<FocusGutter />)

    for (const state of ['normal', 'reasoning', 'conversation'] as const) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-focus-gutter')).toBeInTheDocument()
      expect(getComputedStyle(screen.getByTestId('workbench-focus-gutter')).display).toBe('flex')
      expect(buttons()).toHaveLength(3)
    }
  })

  it('drives the axis, and its aria-pressed follows', () => {
    render(<FocusGutter />)

    expect(focusButton()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(focusButton())
    expect(focusButton()).toHaveAttribute('aria-pressed', 'true')
    expect(focusButton()).toHaveAccessibleName('Restore the tool column')

    fireEvent.click(hideButton())
    expect(hideButton()).toHaveAttribute('aria-pressed', 'true')
    expect(hideButton()).toHaveAccessibleName('Show the tool column')
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('1')
  })

  // The Live View is inert while an inference owns the conversation: the mode
  // decides how much of the timeline is in the DOM, and pruning it under a reader
  // mid-stream is what the lock prevents.
  it('locks the Live View while an inference runs, and releases it', () => {
    render(<FocusGutter />)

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

  // A lot owns the conversation across the gap between two task turns too, so the
  // lock reads the store's busy rule rather than the phase.
  it('locks it for a running lot as well', () => {
    render(<FocusGutter />)

    act(() => useChatStore.setState({ lotActive: true }))
    expect(liveButton()).toBeDisabled()
  })
})
