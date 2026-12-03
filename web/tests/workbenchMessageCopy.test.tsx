import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { CopyChip } from '../src/features/workbench/conversation/CopyChip'
import { emptyAssistant, nextMessageId, useChatStore } from '../src/store/chat'
import { TOOL_LINE_MARKER } from '../src/shared/render/markdown'
import type { ChatMessage, UserMessage } from '../src/shared/domain/chat-message'

// The markdown a card paints is spied on, not replaced: a card renders its
// markdown as it renders, so the calls this spy records are the card renders the
// streaming-path rule counts.
const renderMarkdown = vi.hoisted(() => vi.fn())

vi.mock('../src/shared/render/markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/render/markdown')>()
  renderMarkdown.mockImplementation(actual.renderMarkdown)
  return { ...actual, renderMarkdown }
})

// ---------------------------------------------------------------------------
// The copy chip on an assistant card.
//
// Two halves, one per layer: what the chip *puts on the clipboard* (the reply
// as the model wrote it, sentinel-free — the rule `messageClipboardText` owns)
// and that the card actually carries one chip per reply, in the transcript's own
// copy affordance rather than the composer's whole-conversation button.
//
// The chip is asserted through the real `MessageList` because the promise is the
// *placement*: one chip inside the assistant's own card, and none on a user
// turn. Whether the chip is half-visible at rest is CSS, so it stays an e2e
// concern.
// ---------------------------------------------------------------------------

const CLIPBOARD_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

// jsdom ships no `navigator.clipboard`, so each case installs the one it needs
// and the teardown puts the property back exactly as it found it.
function stubClipboard(impl: (text: string) => Promise<void> | undefined) {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText: vi.fn(impl) },
    configurable: true,
  })
  return globalThis.navigator.clipboard.writeText
}

function unstubClipboard() {
  if (CLIPBOARD_DESCRIPTOR) {
    Object.defineProperty(globalThis.navigator, 'clipboard', CLIPBOARD_DESCRIPTOR)
  } else {
    // `clipboard` is declared read-only, so the way back is to drop the own
    // property rather than assign to it.
    Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  }
}

function assistant(raw: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { ...emptyAssistant(nextMessageId()), raw, streaming: false, ...extra }
}

function userTurn(raw: string): UserMessage {
  return { id: nextMessageId(), role: 'user', raw, streaming: false, images: [] }
}

function seed(messages: ChatMessage[]) {
  useChatStore.setState({ messages })
}

/** Publishes a new object for one message, the way the store's flush does. */
function rewrite(message: ChatMessage, raw: string) {
  act(() => {
    useChatStore.setState((state) => ({
      messages: state.messages.map((row) => (row.id === message.id ? { ...row, raw } : row)),
    }))
  })
}

function card(ordinal: number): HTMLElement {
  return screen.getByTestId(`message-card-${ordinal}`)
}

function chip(ordinal: number): HTMLElement {
  return within(card(ordinal)).getByTestId('message-copy')
}

/** The copy is async and the handler does not await it, so flush it here. */
async function clickChip(ordinal: number) {
  fireEvent.click(chip(ordinal))
  await act(async () => {})
}

beforeEach(() => {
  useChatStore.setState({
    messages: [],
    phase: 'idle',
    error: null,
    endpointWait: null,
    turn: null,
  })
})

afterEach(() => {
  cleanup()
  unstubClipboard()
  useChatStore.setState({ messages: [] })
  renderMarkdown.mockClear()
  vi.restoreAllMocks()
})

describe('the copy chip on an assistant card', () => {
  it('renders one chip per reply, inside that reply card', () => {
    stubClipboard(async () => {})
    seed([userTurn('one'), assistant('two'), userTurn('three'), assistant('four')])
    render(<MessageList />)

    // One card per message, one chip per assistant card, and the chip is that
    // card's own child (that is what the corner it hangs off is relative to).
    expect(screen.getAllByTestId(/^message-card-/)).toHaveLength(4)
    for (const ordinal of [2, 4]) {
      expect(chip(ordinal)).toBeInTheDocument()
      expect(within(card(ordinal)).queryAllByTestId('message-copy')).toHaveLength(1)
    }
    // A user turn carries its own affordances (the mark, a thumbnail per image)
    // but never a copy one.
    for (const ordinal of [1, 3]) {
      expect(within(card(ordinal)).queryByTestId('message-copy')).toBeNull()
    }
  })

  it('copies that reply alone, not the conversation', async () => {
    const writeText = stubClipboard(async () => {})
    seed([
      userTurn('the question'),
      assistant('the answer'),
      userTurn('another question'),
      assistant('another answer'),
    ])
    render(<MessageList />)

    await clickChip(4)

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('another answer')
  })

  it('copies the sentinel-free text of a tool-loop reply', async () => {
    const writeText = stubClipboard(async () => {})
    seed([assistant(`before${TOOL_LINE_MARKER}after`)])
    render(<MessageList />)

    await clickChip(1)

    expect(writeText).toHaveBeenCalledWith('beforeafter')
  })

  it('says so while the copy landed, then goes quiet', async () => {
    vi.useFakeTimers()
    try {
      stubClipboard(async () => {})
      seed([assistant('a reply')])
      render(<MessageList />)

      fireEvent.click(chip(1))
      await act(async () => {})
      expect(chip(1)).toHaveAccessibleName('Reply copied')
      expect(chip(1)).toHaveAttribute('title', 'Copied')

      act(() => {
        vi.advanceTimersByTime(1500)
      })
      expect(chip(1)).toHaveAccessibleName('Copy this reply to the clipboard')
      expect(chip(1)).toHaveAttribute('title', 'Copy this reply')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a refused copy instead of pretending', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    // The fallback path needs `document.execCommand`, which jsdom does not
    // implement — so it throws and the helper answers false.
    seed([assistant('a reply')])
    render(<MessageList />)

    await clickChip(1)

    expect(chip(1)).toHaveAttribute('title', 'Copy failed')
  })

  it('is inert while a reply has streamed nothing', async () => {
    const writeText = stubClipboard(async () => {})
    seed([assistant('', { streaming: true })])
    render(<MessageList />)

    expect(chip(1)).toBeDisabled()
    await clickChip(1)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('tracks the reply: inert the moment its text is gone', async () => {
    stubClipboard(async () => {})
    const message = assistant('partial', { streaming: true })
    seed([message])
    render(<MessageList />)
    expect(chip(1)).toBeEnabled()

    rewrite(message, '')

    expect(chip(1)).toBeDisabled()
  })

  it('draws the chip inside the card that owns it', () => {
    stubClipboard(async () => {})
    seed([assistant('a reply'), assistant('another reply')])
    render(<MessageList />)

    // The half-visible-at-rest rule hangs off the card, so the chip has to be
    // that card's own child — a chip rendered in the pane instead would answer
    // to the wrong hover. The class is the app's own hook, never a Material one.
    expect(chip(1)).toHaveClass('message-copy')
    expect(chip(1).parentElement).toBe(card(1))
    expect(chip(2).parentElement).toBe(card(2))
    expect(chip(1)).not.toBe(chip(2))
  })
})

describe('the chip on its own', () => {
  it('answers nothing for blank text', async () => {
    const writeText = stubClipboard(async () => {})
    render(<CopyChip text="   " />)

    expect(screen.getByTestId('message-copy')).toBeDisabled()
    fireEvent.click(screen.getByTestId('message-copy'))
    await act(async () => {})
    expect(writeText).not.toHaveBeenCalled()
  })
})

// The streaming path's rule, on the real card: a flush publishes a new
// transcript array, so the list re-renders — but each card subscribes to its own
// message by id, and a message whose object did not change must not render
// again.
describe('a token re-renders one card, not the transcript', () => {
  /** How many times the card holding this text painted its markdown. */
  function paintsOf(raw: string): number {
    return renderMarkdown.mock.calls.filter((call) => call[0] === raw).length
  }

  it('leaves a neighbour card alone while one reply streams', () => {
    stubClipboard(async () => {})
    const older = assistant('an older reply')
    const first = userTurn('the first brief')
    const streaming = assistant('the streaming reply', { streaming: true })
    seed([older, first, streaming])
    render(<MessageList />)

    // Three cards, one paint each.
    expect([paintsOf(older.raw), paintsOf(first.raw), paintsOf(streaming.raw)]).toEqual([1, 1, 1])

    // Three tokens, published as one flush — the store's own coalescing rule.
    const streamed = `${streaming.raw}abc`
    rewrite(streaming, streamed)

    // The streaming card painted once more, at its new text; the two neighbours
    // stayed at one paint each, so the flush cost them nothing.
    expect(paintsOf(streamed)).toBe(1)
    expect(paintsOf(first.raw)).toBe(1)
    expect(paintsOf(older.raw)).toBe(1)
  })
})
