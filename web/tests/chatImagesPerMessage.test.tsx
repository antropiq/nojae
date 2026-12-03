import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { emptyAssistant, nextMessageId, useChatStore } from '../src/store/chat'
import type { ChatImage, ChatMessage, UserMessage } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// Images belong to a message, and a message may carry several.
//
// The rendering half of that promise: a card draws one thumbnail per image it
// was sent with, in attachment order, and nothing else's. A neighbour card —
// another turn, or the reply that followed — shows none of them, and the
// lightbox opens the image that was clicked rather than the first of the set.
//
// The composer's half (the list, the six-per-turn cap enforced at attach time,
// the pending rows) is FE-23's, and the edit-and-resend and session-file
// round-trips are the store's, asserted in the chat suites.
// ---------------------------------------------------------------------------

function image(name: string, byte: number): ChatImage {
  return { dataUrl: `data:image/png;base64,AAAA${byte}`, name, size: 4 }
}

function userTurn(raw: string, images: ChatImage[] = []): UserMessage {
  return { id: nextMessageId(), role: 'user', raw, streaming: false, images }
}

function assistant(raw: string): ChatMessage {
  return { ...emptyAssistant(nextMessageId()), raw, streaming: false }
}

function seed(messages: ChatMessage[]) {
  useChatStore.setState({ messages })
}

function card(ordinal: number): HTMLElement {
  return screen.getByTestId(`message-card-${ordinal}`)
}

/** The thumbnails a card draws, in the order the card holds them. */
function thumbs(scope: HTMLElement): HTMLImageElement[] {
  return Array.from(scope.querySelectorAll('img'))
}

function thumbNames(scope: HTMLElement): string[] {
  return thumbs(scope).map((thumb) => thumb.getAttribute('alt') ?? '')
}

function openLightbox(ordinal: number, index: number) {
  // Queried off the card rather than by role: while the lightbox is open, the
  // rest of the document is `aria-hidden`, and a role query would not reach the
  // thumbnail of the next card.
  const zoom = card(ordinal).querySelectorAll('[aria-label^="View "]')[index]
  if (!zoom) throw new Error(`card ${ordinal} has no thumbnail at ${index}`)
  fireEvent.click(zoom)
}

function lightbox(): HTMLElement {
  return screen.getByTestId('image-lightbox')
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
  useChatStore.setState({ messages: [] })
  vi.restoreAllMocks()
})

describe('a message card draws its own images', () => {
  it('renders one thumbnail per attached image, in attachment order', () => {
    seed([
      userTurn('three mockups', [
        image('one.png', 0),
        image('two.png', 10),
        image('three.png', 20),
      ]),
    ])
    render(<MessageList />)

    // The pane is the container a spec scopes the transcript's queries to, and
    // the card lives inside it.
    const pane = screen.getByTestId('conversation-panel')
    expect(pane).toContainElement(card(1))
    expect(thumbNames(card(1))).toEqual(['one.png', 'two.png', 'three.png'])
    // Each thumbnail is a button of its own, so a set of mockups is individually
    // viewable.
    for (const name of ['one.png', 'two.png', 'three.png']) {
      expect(
        within(card(1)).getByRole('button', { name: `View ${name} at full size` }),
      ).toBeInTheDocument()
    }
  })

  it('keeps every image on the message that carried it', () => {
    seed([
      userTurn('one mockup', [image('only.png', 0)]),
      assistant('seen it'),
      userTurn('no picture here'),
      userTurn('two more', [image('a.png', 1), image('b.png', 2)]),
    ])
    render(<MessageList />)

    expect(thumbNames(card(1))).toEqual(['only.png'])
    expect(thumbs(card(2))).toHaveLength(0)
    expect(thumbs(card(3))).toHaveLength(0)
    expect(thumbNames(card(4))).toEqual(['a.png', 'b.png'])
  })

  it('renders an image-only turn as its images, and no text surface', () => {
    seed([userTurn('', [image('mockup.png', 0)])])
    const { container } = render(<MessageList />)

    expect(thumbNames(card(1))).toEqual(['mockup.png'])
    // The turn has no text, so nothing is painted where its text would be.
    expect(container.querySelectorAll('p')).toHaveLength(0)
  })

  it('survives the thread growing: the images stay with their message', () => {
    const turn = userTurn('two mockups', [image('one.png', 0), image('two.png', 10)])
    seed([turn])
    render(<MessageList />)
    expect(thumbNames(card(1))).toEqual(['one.png', 'two.png'])

    act(() => {
      useChatStore.setState((state) => ({ messages: [...state.messages, assistant('noted')] }))
    })

    expect(thumbNames(card(1))).toEqual(['one.png', 'two.png'])
    expect(thumbs(card(2))).toHaveLength(0)
  })
})

describe('the lightbox', () => {
  it('opens the image that was clicked, not the first of the set', () => {
    seed([
      userTurn('three mockups', [
        image('one.png', 0),
        image('two.png', 10),
        image('three.png', 20),
      ]),
    ])
    render(<MessageList />)

    expect(screen.queryByTestId('image-lightbox')).toBeNull()
    openLightbox(1, 1)

    const shown = within(lightbox()).getByRole('img')
    expect(shown).toHaveAttribute('alt', 'two.png')
    expect(shown).toHaveAttribute('src', 'data:image/png;base64,AAAA10')
    expect(lightbox()).toHaveAccessibleName('Full-size preview of two.png')
  })

  it('shows one image at a time, and closes on its own control', async () => {
    seed([userTurn('first', [image('one.png', 0)]), userTurn('second', [image('two.png', 10)])])
    render(<MessageList />)

    openLightbox(1, 0)
    expect(within(lightbox()).getAllByRole('img')).toHaveLength(1)

    openLightbox(2, 0)
    expect(within(lightbox()).getAllByRole('img')).toHaveLength(1)
    expect(within(lightbox()).getByRole('img')).toHaveAttribute('alt', 'two.png')

    fireEvent.click(within(lightbox()).getByRole('button', { name: 'Close preview' }))
    await waitFor(() => expect(screen.queryByTestId('image-lightbox')).toBeNull())
  })

  it('closes on Escape', async () => {
    seed([userTurn('first', [image('one.png', 0)])])
    render(<MessageList />)

    openLightbox(1, 0)
    expect(screen.queryByTestId('image-lightbox')).not.toBeNull()

    fireEvent.keyDown(lightbox(), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByTestId('image-lightbox')).toBeNull())
  })
})
