import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { emptyAssistant, nextMessageId, useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import type { ChatMessage } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// What a reply card says about why it stopped.
//
// Three captions, and each is a rule the current view documents rather than
// decorates with: a reply the server cut is a fault and says so; a reply the
// user interrupted is not, and says what happens next (the fragment is kept);
// and a streaming reply with no text yet claims to be thinking **unless** the
// endpoint is refusing — the same condition covers both, and the two must not
// be confusable, so the caption abstains and the composer's one quiet line
// carries the wait.
// ---------------------------------------------------------------------------

function assistant(raw: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { ...emptyAssistant(nextMessageId()), raw, streaming: false, ...extra }
}

function seed(messages: ChatMessage[], extra: Record<string, unknown> = {}) {
  useChatStore.setState({ messages, ...extra })
}

function cardText(ordinal: number): string {
  return screen.getByTestId(`message-card-${ordinal}`).textContent ?? ''
}

beforeEach(() => {
  useChatStore.setState({ messages: [], endpointWait: null, turn: null })
})

afterEach(() => {
  cleanup()
  useChatStore.setState({ messages: [], endpointWait: null, turn: null })
})

describe('the captions a reply carries', () => {
  it('says when the server cut the reply short', () => {
    seed([assistant('a half-written answer', { truncated: true })])
    render(<MessageList />)

    expect(cardText(1)).toContain('Cut short by the server')
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('says when the interruption was the user’s, and that the fragment stays', () => {
    seed([assistant('a partial answer', { paused: true })])
    render(<MessageList />)

    expect(cardText(1)).toContain('Interrupted by you')
    expect(cardText(1)).toContain('kept in the conversation')
  })

  it('claims no thinking while the endpoint is refusing', () => {
    const reply = assistant('', { streaming: true })
    seed([reply], {
      turn: {
        id: reply.id,
        startedAt: 0,
        took: 0,
        ttft: 0,
        decode: 0,
        waited: 0,
        tokens: 0,
        tokensEstimated: false,
        contextTokens: 0,
        contextEstimated: false,
      },
      endpointWait: { attempt: 2, budget: 3, waitSeconds: 10, message: 'HTTP 502' },
    })
    render(<MessageList />)

    // The condition the caption reads on its own holds here, and it still
    // abstains: the strip carries the one line naming the wait.
    expect(cardText(1)).not.toContain('Thinking')
  })

  it('keeps the thinking caption for a reply that is only waiting', () => {
    const reply = assistant('', { streaming: true })
    seed([reply], {
      turn: {
        id: reply.id,
        startedAt: 0,
        took: 0,
        ttft: 0,
        decode: 0,
        waited: 0,
        tokens: 0,
        tokensEstimated: false,
        contextTokens: 0,
        contextEstimated: false,
      },
      endpointWait: null,
    })
    render(<MessageList />)

    expect(cardText(1)).toContain('Thinking…')
  })

  it('says nothing about a reply that has text streaming', () => {
    seed([assistant('the first words', { streaming: true })])
    render(<MessageList />)

    expect(cardText(1)).not.toContain('Thinking')
    expect(cardText(1)).not.toContain('Cut short')
  })
})

// The group gesture's affordance. The store half — which run, and what the thread
// loses — is `chatEditGroup.test.ts`; what the card owns is where the pencil draws
// and that pressing it hands the group over.
describe('the pencil on the last unanswered group', () => {
  function userTurn(raw: string): ChatMessage {
    return { id: nextMessageId(), role: 'user', raw, streaming: false, images: [] }
  }

  function pencil() {
    return screen.queryByTestId('message-edit-last')
  }

  beforeEach(() => {
    useComposerStore.getState().clear()
  })

  it('draws once, on the group’s first message', () => {
    seed([userTurn('one'), userTurn('two'), userTurn('three'), assistant('the reply')])
    render(<MessageList />)

    expect(screen.getAllByTestId('message-edit-last')).toHaveLength(1)
    expect(card(1)).toHaveTextContent('one')
    expect(withinCard(2)).not.toContain('Edit the last unanswered')
  })

  it('is absent while a reply is in flight, and returns when it ends', () => {
    seed([userTurn('one'), assistant('', { streaming: true })])
    useChatStore.setState({ phase: 'answering' })
    render(<MessageList />)

    expect(pencil()).toBeNull()

    // The same tree, one store write: the pencil comes back with the idle phase.
    act(() => useChatStore.setState({ phase: 'idle' }))
    expect(pencil()).not.toBeNull()
  })

  it('pulls the whole group back into the strip and out of the thread', () => {
    seed([userTurn('one'), userTurn('two'), assistant('a reply the group leaves behind')])
    render(<MessageList />)

    fireEvent.click(screen.getByTestId('message-edit-last'))

    // The thread lost the group and everything after it; the strip holds both turns
    // in flush order, and the composer's draft was not touched.
    expect(useChatStore.getState().messages).toEqual([])
    expect(useComposerStore.getState().staged.map((row) => row.raw)).toEqual(['one', 'two'])
  })

  function card(ordinal: number): HTMLElement {
    return screen.getByTestId(`message-card-${ordinal}`)
  }

  function withinCard(ordinal: number): string {
    return card(ordinal).textContent ?? ''
  }
})
