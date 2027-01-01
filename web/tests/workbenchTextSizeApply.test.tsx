import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { ReasoningPanel } from '../src/features/workbench/reasoning/ReasoningPanel'
import {
  TEXT_SIZE_DEFAULT_STEP,
  TEXT_SIZE_STEP_COUNT,
} from '../src/shared/domain/text-size-ladder'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useSessionStore } from '../src/store/session'
import { resetChat, userTurn } from './support/chat-harness'

// ---------------------------------------------------------------------------
// What a text-size step does to the conversation pane's reading position.
//
// jsdom lays nothing out, so nothing here can see a glyph grow — and asserting a
// style attribute is not this suite's business anyway. What the pane owns, and
// what is asserted, is the scroll contract: the size is part of what the pane
// re-anchors on, so a reader at the tail is carried through the reflow and a
// reader who scrolled away is left exactly where they were.
//
// The pane's three numbers are stated per case, the way the shared auto-scroll's
// own suite states them, and every write the hook makes is recorded: the writes
// are the reflows, which is how "one reflow" is countable.
// ---------------------------------------------------------------------------

const LAST_STEP = TEXT_SIZE_STEP_COUNT - 1

/** The numbers jsdom cannot lay out, stated on the element the hook reads them from. */
function sizeTo(el: HTMLElement, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
}

interface ScrollTrace {
  /** Every value the auto-scroll wrote, in order. */
  writes: number[]
  /** Where the reader is now. */
  at: () => number
  /** The reader's own scroll: it moves the number without the hook writing it. */
  place: (value: number) => void
}

function traceScroll(el: HTMLElement): ScrollTrace {
  let top = 0
  const writes: number[] = []
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = value
      writes.push(value)
    },
  })
  return { writes, at: () => top, place: (value: number) => (top = value) }
}

function seedTranscript(): void {
  act(() => {
    useChatStore.setState({
      messages: [userTurn('what does the pane do'), userTurn('and the gutter')],
      phase: 'idle',
      lotActive: false,
    })
  })
}

function setStep(step: number): void {
  act(() => {
    useSessionStore.getState().setTextSizeStep(step)
  })
}

function cards(): HTMLElement[] {
  return Array.from(
    screen.getByTestId('conversation-panel').querySelectorAll('[data-testid^="message-card-"]'),
  )
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  seedTranscript()
  setStep(TEXT_SIZE_DEFAULT_STEP)
})

afterEach(() => {
  cleanup()
  resetChat()
})

describe('the reading position across a text-size step', () => {
  // The common case: the turn has just ended, the reader is at the tail, and the
  // bigger text pushes the tail further down.
  it('carries a reader at the bottom through the reflow', () => {
    render(<MessageList />)
    const panel = screen.getByTestId('conversation-panel')
    sizeTo(panel, 1000, 400)
    const scroll = traceScroll(panel)

    // A reader a little above the tail is still reading the tail.
    scroll.place(620)
    fireEvent.scroll(panel)

    // Bigger text, taller flow.
    sizeTo(panel, 1400, 400)
    setStep(TEXT_SIZE_DEFAULT_STEP + 1)

    expect(scroll.at()).toBe(1400)
  })

  it('leaves a reader who scrolled away exactly where they were', () => {
    render(<MessageList />)
    const panel = screen.getByTestId('conversation-panel')
    sizeTo(panel, 1000, 400)
    const scroll = traceScroll(panel)

    scroll.place(120)
    fireEvent.scroll(panel)
    sizeTo(panel, 1400, 400)
    setStep(TEXT_SIZE_DEFAULT_STEP + 1)

    // No re-anchoring and no proportional guess: the step buys no write at all.
    expect(scroll.at()).toBe(120)
    expect(scroll.writes).toEqual([])
  })

  // A reset travels several steps at once, so it is one state change and one
  // reflow — and the same two rules as any other step.
  it('treats a multi-step reset as one reflow, and still re-pins', () => {
    setStep(LAST_STEP)
    render(<MessageList />)
    const panel = screen.getByTestId('conversation-panel')
    sizeTo(panel, 1600, 400)
    const scroll = traceScroll(panel)

    // Smaller text: the flow shrinks under a reader sitting at its bottom.
    sizeTo(panel, 1000, 400)
    setStep(TEXT_SIZE_DEFAULT_STEP)

    expect(useSessionStore.getState().textSizeStep).toBe(TEXT_SIZE_DEFAULT_STEP)
    expect(scroll.writes).toEqual([1000])
    expect(scroll.at()).toBe(1000)
  })

})

describe('what a step costs the transcript', () => {
  // The same DOM, one size change: no re-parse, no re-mount, and the cards are
  // memoised per message, so only the list container moves.
  it('leaves the transcript reference and every card alone', () => {
    render(<MessageList />)
    const before = useChatStore.getState().messages
    const painted = cards()
    expect(painted).toHaveLength(2)

    setStep(TEXT_SIZE_DEFAULT_STEP + 1)

    expect(useChatStore.getState().messages).toBe(before)
    expect(cards()).toHaveLength(2)
    // The very same nodes, in the same order: nothing was re-parsed or re-mounted.
    expect(cards()[0]).toBe(painted[0])
    expect(cards()[1]).toBe(painted[1])
  })
})

describe('the reasoning panel beside it', () => {
  it('is not carried by a step in the conversation', () => {
    render(
      <>
        <ReasoningPanel />
        <MessageList />
      </>,
    )
    const panel = screen.getByTestId('conversation-panel')
    const reasoning = screen.getByTestId('reasoning-scroller')
    sizeTo(panel, 1000, 400)
    sizeTo(reasoning, 200, 100)
    const scroll = traceScroll(panel)
    const reasoningScroll = traceScroll(reasoning)

    setStep(LAST_STEP)

    expect(scroll.writes).toEqual([1000])
    expect(reasoningScroll.writes).toEqual([])
    expect(reasoningScroll.at()).toBe(0)
  })
})
