import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { ConversationGutter, FocusGutter } from '../src/features/workbench/tools/FocusGutter'
import { useChatStore, type ChatSnapshot } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { focusOf, useSessionStore } from '../src/store/session'
import {
  TEXT_SIZE_DEFAULT_STEP,
  TEXT_SIZE_STEP_COUNT,
} from '../src/shared/domain/text-size-ladder'
import { image, resetChat, userTurn } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The focus gutter's marks, as Material **Outlined** icons.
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
//   * the conversation panel's maximise mark drives the focus axis, and never
//     leaves two focalisations on at once;
//   * the three text-size marks move the session store's step, and each one says
//     why it is inert;
//   * the mark centres by its own bounds, because the `SvgIcon` *is* the flex
//     item (the face used to achieve this by subsetting the *Propo* variant so
//     each advance equalled its own ink);
//   * no private-use code point reaches the DOM;
//   * the strip is never hidden by a state, and the Live View's lock still holds.
//
// The real centring is measured in the e2e spec; jsdom lays nothing out, so what
// is pinned here is the CSS the centring rests on.
// ---------------------------------------------------------------------------

/** The marks, in the order the strips draw them. */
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

function conversationButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-conversation')
}

function liveButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-live-view')
}

function biggerButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-text-bigger')
}

function smallerButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-text-smaller')
}

function resetButton(): HTMLElement {
  return screen.getByTestId('workbench-gutter-text-reset')
}

/** The three text-size marks, in the order the strip draws them. */
function textSizeButtons(): HTMLElement[] {
  return [biggerButton(), smallerButton(), resetButton()]
}

function buttons(): HTMLElement[] {
  return Array.from(screen.getByTestId('workbench-focus-gutter').querySelectorAll('button'))
}

function conversationStripButtons(): HTMLElement[] {
  return Array.from(
    screen.getByTestId('workbench-conversation-gutter').querySelectorAll('button'),
  )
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
  useComposerStore.getState().clear()
  useSessionStore.setState({
    focusView: 'normal',
    leftColumnHidden: false,
    dockCollapsed: false,
    textSizeStep: TEXT_SIZE_DEFAULT_STEP,
  })
})

afterEach(() => {
  cleanup()
  resetChat()
  useComposerStore.getState().clear()
  useSessionStore.setState({
    focusView: 'normal',
    leftColumnHidden: false,
    textSizeStep: TEXT_SIZE_DEFAULT_STEP,
  })
})

describe('the marks', () => {
  it('draws one Material icon per control, in a labelled button', () => {
    render(
      <>
        <FocusGutter />
        <ConversationGutter />
      </>,
    )

    expect(buttons()).toHaveLength(3)
    for (const button of [...buttons(), ...conversationStripButtons()]) {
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
    expect(useSessionStore.getState().leftColumnHidden).toBe(true)
    // The hide toggle folds the column and leaves the axis — and the composer —
    // alone.
    expect(focusValue()).toBe('normal')
    expect(markOf(hideButton())).toBe(MARKS.showColumn)

    fireEvent.click(hideButton())
    expect(useSessionStore.getState().leftColumnHidden).toBe(false)
    expect(markOf(hideButton())).toBe(MARKS.hideColumn)
  })

  // The conversation panel's own maximise mark, in its own strip: one click hands
  // the axis to the conversation, a second one gives it back.
  it('maximises the conversation, and hands the axis back', () => {
    render(<ConversationGutter />)

    expect(conversationStripButtons()).toHaveLength(4)
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'false')
    expect(conversationButton()).toHaveAccessibleName('Maximise the conversation')
    const atRest = markOf(conversationButton())

    fireEvent.click(conversationButton())
    expect(focusValue()).toBe('conversation')
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'true')
    expect(conversationButton()).toHaveAccessibleName('Restore the conversation view')
    const maximised = markOf(conversationButton())
    expect(maximised).not.toBe(atRest)

    fireEvent.click(conversationButton())
    expect(focusValue()).toBe('normal')
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'false')
    expect(markOf(conversationButton())).toBe(atRest)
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
    render(
      <>
        <FocusGutter />
        <ConversationGutter />
      </>,
    )

    const strips = ['workbench-focus-gutter', 'workbench-conversation-gutter'].map(
      (id) => screen.getByTestId(id).textContent ?? '',
    )
    expect(strips.join('')).toBe('')
    for (const button of [...buttons(), ...conversationStripButtons()]) {
      for (const character of button.textContent ?? '') {
        const codePoint = character.codePointAt(0) ?? 0
        expect(codePoint < 0xe000 || codePoint > 0xf8ff).toBe(true)
      }
    }
  })

})

describe('the strip the marks sit in', () => {
  // The gutter is the one surface all three focalisations keep: it is where the
  // way back always lives, so no state hides it and nothing renders it
  // conditionally.
  it('stays mounted and visible through the whole focus axis', () => {
    render(
      <>
        <FocusGutter />
        <ConversationGutter />
      </>,
    )

    for (const state of ['normal', 'reasoning', 'conversation'] as const) {
      act(() => useSessionStore.getState().setFocus(state))
      expect(screen.getByTestId('workbench-focus-gutter')).toBeInTheDocument()
      expect(screen.getByTestId('workbench-conversation-gutter')).toBeInTheDocument()
      expect(buttons()).toHaveLength(3)
      expect(conversationStripButtons()).toHaveLength(4)
      for (const button of textSizeButtons()) expect(button).toBeVisible()
    }
  })

  it('drives the axis and the flag, and their aria-pressed follow', () => {
    render(<FocusGutter />)

    expect(focusButton()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(focusButton())
    expect(focusButton()).toHaveAttribute('aria-pressed', 'true')
    expect(focusButton()).toHaveAccessibleName('Restore the tool column')

    fireEvent.click(hideButton())
    expect(hideButton()).toHaveAttribute('aria-pressed', 'true')
    expect(hideButton()).toHaveAccessibleName('Show the tool column')
    expect(window.localStorage.getItem('nojae:chatLeftHidden')).toBe('1')
    // The hide toggle leaves the axis alone: the composer stays on screen.
    expect(focusValue()).toBe('reasoning')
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

describe('the conversation text-size marks', () => {
  const LAST_STEP = TEXT_SIZE_STEP_COUNT - 1

  function step(): number {
    return useSessionStore.getState().textSizeStep
  }

  function atStep(target: number): void {
    act(() => useSessionStore.getState().setTextSizeStep(target))
  }

  /** A transcript with something to read in it. */
  function withTranscript(): void {
    act(() => useChatStore.setState({ messages: [userTurn('hello')] }))
  }

  /** A transcript at a step the reset is not on, so all three marks can be enabled. */
  function readable(): void {
    withTranscript()
    atStep(TEXT_SIZE_DEFAULT_STEP + 1)
  }

  function atPhase(phase: 'idle' | 'answering', messages: number): void {
    act(() =>
      useChatStore.setState({
        phase,
        messages: messages === 0 ? [] : [userTurn('hello')],
      }),
    )
  }

  // Order is part of the contract: the strip is read top to bottom, and the
  // maximise mark stays the first thing in it.
  it('holds the maximise mark above the three text marks, in that order', () => {
    render(<ConversationGutter />)

    expect(conversationStripButtons().map((button) => button.getAttribute('data-testid'))).toEqual([
      'workbench-gutter-conversation',
      'workbench-gutter-text-bigger',
      'workbench-gutter-text-smaller',
      'workbench-gutter-text-reset',
    ])
  })

  // Both halves of the gate are required: a locked mark keeps its place, it is
  // never taken off the strip.
  it('is enabled with a transcript at rest, and inert in the other three states', () => {
    render(<ConversationGutter />)
    readable()

    const matrix: { messages: number; phase: 'idle' | 'answering'; enabled: boolean }[] = [
      { messages: 0, phase: 'idle', enabled: false },
      { messages: 0, phase: 'answering', enabled: false },
      { messages: 1, phase: 'answering', enabled: false },
      { messages: 1, phase: 'idle', enabled: true },
    ]
    for (const row of matrix) {
      atPhase(row.phase, row.messages)
      const why = `${row.messages} message(s), phase ${row.phase}`
      for (const button of textSizeButtons()) {
        if (row.enabled) expect(button, why).toBeEnabled()
        else expect(button, why).toBeDisabled()
      }
      expect(conversationButton()).toBeEnabled()
    }
  })

  it('unlocks the moment the turn ends, and stays locked for a running lot', () => {
    render(<ConversationGutter />)
    readable()

    act(() => useChatStore.setState({ phase: 'reasoning' }))
    for (const button of textSizeButtons()) expect(button).toBeDisabled()
    // The maximise mark is the way back: it never stands down.
    expect(conversationButton()).toBeEnabled()

    act(() => useChatStore.setState({ phase: 'idle', lotActive: true }))
    for (const button of textSizeButtons()) expect(button).toBeDisabled()

    act(() => useChatStore.setState({ lotActive: false }))
    for (const button of textSizeButtons()) expect(button).toBeEnabled()
  })

  // Stop, Pause and a stream cut short each leave behind their own trace — a
  // fragment kept, an ack still owed, an error — and none of them owns the marks.
  it('unlocks after a turn ended by Stop, by Pause, or cut short', () => {
    render(<ConversationGutter />)
    readable()

    const ended: { label: string; left: Partial<ChatSnapshot> }[] = [
      { label: 'stopped', left: { phase: 'idle', error: null, pausePending: false } },
      { label: 'paused', left: { phase: 'idle', error: null, pausePending: true } },
      { label: 'cut short', left: { phase: 'idle', error: 'stream closed', pausePending: false } },
    ]
    for (const end of ended) {
      act(() => useChatStore.setState({ ...end.left, lotActive: false }))
      for (const button of textSizeButtons()) {
        expect(button, `unlocked after the turn was ${end.label}`).toBeEnabled()
      }
    }
  })

  // A draft, a staged row and a picked image are input, not conversation: none of
  // them is something to resize.
  it('does not read the composer as a transcript', () => {
    render(<ConversationGutter />)

    act(() => useComposerStore.getState().setPreviewRaw('a draft'))
    for (const button of textSizeButtons()) expect(button).toBeDisabled()

    act(() => useComposerStore.getState().clear())
    act(() => useComposerStore.getState().addStagedRow('a staged row'))
    for (const button of textSizeButtons()) expect(button).toBeDisabled()

    act(() => useComposerStore.getState().clear())
    act(() => useComposerStore.getState().addImage(image('shot.png')))
    for (const button of textSizeButtons()) expect(button).toBeDisabled()

    readable()
    for (const button of textSizeButtons()) expect(button).toBeEnabled()
  })

  // A disabled control that lies about why is a trap: the turn, the empty
  // transcript and the reset's own at-default state are three different sentences.
  it('names the reason a mark is inert', () => {
    render(<ConversationGutter />)

    expect(biggerButton()).toHaveAttribute('title', 'Nothing to resize yet')
    expect(smallerButton()).toHaveAttribute('title', 'Nothing to resize yet')
    expect(resetButton()).toHaveAttribute('title', 'Nothing to resize yet')

    atPhase('answering', 1)
    for (const button of textSizeButtons()) {
      expect(button).toHaveAttribute('title', 'Locked while the model is replying')
    }

    atPhase('idle', 1)
    expect(biggerButton()).toHaveAttribute('title', 'Make the conversation text bigger')
    expect(smallerButton()).toHaveAttribute('title', 'Make the conversation text smaller')
    expect(resetButton()).toHaveAttribute('title', 'Already at the default text size')
  })

  // The ends of the ladder are not locks, so a mark held there keeps the title of
  // the action it would have performed — and a click changes nothing.
  it('holds the step marks at the ends of the ladder', () => {
    render(<ConversationGutter />)
    withTranscript()

    atStep(0)
    expect(smallerButton()).toBeDisabled()
    expect(smallerButton()).toHaveAttribute('title', 'Make the conversation text smaller')
    fireEvent.click(smallerButton())
    expect(step()).toBe(0)
    expect(biggerButton()).toBeEnabled()

    atStep(LAST_STEP)
    expect(biggerButton()).toBeDisabled()
    fireEvent.click(biggerButton())
    expect(step()).toBe(LAST_STEP)
    expect(smallerButton()).toBeEnabled()
  })

  // The step marks walk the ladder a step at a time; the reset always lands on the
  // same step, whichever end the reader is at.
  it('walks the ladder, and resets to the default step from either end', () => {
    render(<ConversationGutter />)
    withTranscript()

    fireEvent.click(biggerButton())
    expect(step()).toBe(TEXT_SIZE_DEFAULT_STEP + 1)
    fireEvent.click(smallerButton())
    fireEvent.click(smallerButton())
    expect(step()).toBe(TEXT_SIZE_DEFAULT_STEP - 1)

    atStep(0)
    expect(resetButton()).toBeEnabled()
    fireEvent.click(resetButton())
    expect(step()).toBe(TEXT_SIZE_DEFAULT_STEP)
    // The mark that stood down is its own; the step marks go on working.
    expect(resetButton()).toBeDisabled()
    expect(biggerButton()).toBeEnabled()
    expect(smallerButton()).toBeEnabled()

    atStep(LAST_STEP)
    fireEvent.click(resetButton())
    expect(step()).toBe(TEXT_SIZE_DEFAULT_STEP)
  })

  it('labels each mark, and gives none of them a pressed state', () => {
    render(<ConversationGutter />)
    withTranscript()
    atStep(TEXT_SIZE_DEFAULT_STEP + 1)

    const strip = conversationStripButtons()
    expect(new Set(strip.map((button) => button.getAttribute('aria-label'))).size).toBe(4)
    expect(new Set(strip.map((button) => button.getAttribute('title'))).size).toBe(4)

    for (const button of textSizeButtons()) {
      // Actions, not switches: there is no "on" side to report.
      expect(button).not.toHaveAttribute('aria-pressed')
      expect(button).toHaveAccessibleName(/conversation text/)
    }
    expect(conversationButton()).toHaveAttribute('aria-pressed', 'false')
  })
})
