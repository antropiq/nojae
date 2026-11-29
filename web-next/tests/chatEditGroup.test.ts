import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  lastUserGroupStart,
  useChatStore,
  type ChatMessage,
  type UserMessage,
} from '../src/store/chat'
import { emptyAssistant } from '../src/shared/domain/chat-message'
import { DONE, chatResponse, resetChat, stubRoutes, userTurn } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The edit gesture takes the whole unanswered group.
//
// A flush opens one turn carrying several consecutive user turns, so "undo my last
// message" has to mean the run those turns form: returning one mockup of four would
// be worse than doing nothing. The group is recognised by adjacency alone (no
// marker in the thread, nothing in a saved session), it goes to the **strip**
// rather than the draft, and the pencil draws on its first message.
//
// What the store owns is the half that answers "which run, and what does the thread
// lose"; the strip's rows and the pencil's affordance are the composer's and the
// conversation's, and the original's rendering cases port there.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

function assistant(
  raw: string,
  extra: Partial<ReturnType<typeof emptyAssistant>> = {},
): ChatMessage {
  return { ...emptyAssistant(`a-${raw}`), raw, streaming: false, ...extra }
}

function thread(...messages: ChatMessage[]): void {
  useChatStore.setState({ messages })
}

function transcript() {
  return chat().messages
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetChat()
})

describe('the group is recognised by adjacency', () => {
  it('is the maximal run of consecutive user turns ending at the last one', () => {
    expect(
      lastUserGroupStart([userTurn('a'), userTurn('b'), userTurn('c'), assistant('reply')]),
    ).toBe(0)
    expect(lastUserGroupStart([userTurn('a'), assistant('x'), userTurn('b'), userTurn('c')])).toBe(
      2,
    )
  })

  it('is the single last user turn when the run before it was answered', () => {
    expect(
      lastUserGroupStart([
        userTurn('a'),
        assistant('x'),
        userTurn('b'),
        assistant('y'),
        userTurn('c'),
      ]),
    ).toBe(4)
  })

  it('answers -1 for a thread with no user turn, or no thread', () => {
    expect(lastUserGroupStart([])).toBe(-1)
    expect(lastUserGroupStart([assistant('only a reply')])).toBe(-1)
  })
})

describe('the gesture returns the whole group and drops it from the thread', () => {
  it('brings back three turns in order and removes all three from the thread', () => {
    stubRoutes()
    thread(
      userTurn('first brief'),
      userTurn('second brief'),
      userTurn('third brief'),
      assistant('on it'),
    )

    const group = chat().dropLastUserGroup()

    expect(group.map((row) => row.raw)).toEqual(['first brief', 'second brief', 'third brief'])
    // The group's first message is the strip's first row: order is flush order.
    expect(group.map((row) => row.role)).toEqual(['user', 'user', 'user'])
    expect(new Set(group.map((row) => row.id)).size).toBe(3)
    // The thread lost the group *and* the reply it earned: nothing unanswered is
    // left behind, and no request was made by the gesture.
    expect(transcript()).toEqual([])
  })

  it('joins the group in front of what is already staged, and leaves the draft alone', () => {
    stubRoutes()
    thread(userTurn('one'), userTurn('two'), assistant('reply'))

    const group = chat().dropLastUserGroup()

    // The group was written before what the user is staging now, so it comes first:
    // the strip is the flush order.
    expect(group.map((row) => row.raw)).toEqual(['one', 'two'])
  })

  it('carries every image of every turn back, each with its own message', () => {
    stubRoutes()
    thread(
      userTurn('mockup one', [{ dataUrl: 'data:image/png;base64,AAAA', name: 'a.png', size: 4 }]),
      userTurn('mockup two'),
      userTurn('mockup three'),
      assistant('three mockups, understood'),
    )

    const group = chat().dropLastUserGroup()

    expect(group.map((row) => row.images.map((image) => image.name))).toEqual([['a.png'], [], []])
  })

  it('does nothing for a thread with no user turn', () => {
    stubRoutes()
    thread(assistant('a reply with nothing asked'))
    expect(chat().dropLastUserGroup()).toEqual([])
    expect(transcript()).toHaveLength(1)
  })

  it('refuses while the conversation is busy', () => {
    stubRoutes()
    thread(userTurn('one'), userTurn('two'), assistant('reply'))
    for (const enter of [
      () => {
        useChatStore.setState({ phase: 'answering' })
      },
      () => {
        useChatStore.setState({ lotActive: true })
      },
    ]) {
      enter()
      expect(chat().dropLastUserGroup()).toEqual([])
      expect(transcript()).toHaveLength(3)
      useChatStore.setState({ phase: 'idle', lotActive: false })
    }
  })
})

describe('a single unanswered message is the same verb on the same kind of run', () => {
  it('goes to the strip, not to the draft — the one visible change', () => {
    stubRoutes()
    thread(userTurn('the only message'))

    const group = chat().dropLastUserGroup()

    expect(group).toHaveLength(1)
    expect(group[0]?.raw).toBe('the only message')
    expect(transcript()).toEqual([])
  })

  it('returns exactly one after an assistant turn, never the answered run', () => {
    stubRoutes()
    thread(userTurn('answered question'), assistant('answer'), userTurn('the unanswered one'))

    expect(
      chat()
        .dropLastUserGroup()
        .map((row) => row.raw),
    ).toEqual(['the unanswered one'])
    expect(transcript().map((message) => message.raw)).toEqual(['answered question', 'answer'])
  })
})

describe('after an interrupted turn the gesture returns everything unanswered', () => {
  // The two ways a reply ends unfinished and stays in the thread: the user paused
  // it, or the server cut it short. Either way the user turns before it are still
  // unanswered.
  const INTERRUPTED = [
    ['paused', { paused: true }],
    ['truncated', { truncated: true }],
  ] as const

  for (const [label, extra] of INTERRUPTED) {
    it(`takes the partial reply with it when it was ${label}`, () => {
      stubRoutes()
      thread(userTurn('brief one'), userTurn('brief two'), assistant('half an ans', extra))
      // The composer is shut mid-reply, so the gesture is refused then; it acts once
      // the turn is over, which is when the fragment is all that is left.
      useChatStore.setState({ phase: 'idle' })

      expect(
        chat()
          .dropLastUserGroup()
          .map((row) => row.raw),
      ).toEqual(['brief one', 'brief two'])
      expect(transcript()).toEqual([])
    })
  }
})

describe('re-flushing the returned group loses nothing', () => {
  it('produces the same three user turns in one request, in the same order', async () => {
    const calls = stubRoutes({ onChat: () => chatResponse(DONE) })
    thread(
      userTurn('mockup one', [{ dataUrl: 'data:image/png;base64,AAAA', name: 'a.png', size: 4 }]),
      userTurn('mockup two'),
      userTurn('mockup three', [{ dataUrl: 'data:image/png;base64,AAAB', name: 'b.png', size: 4 }]),
      assistant('got them'),
    )

    const group = chat().dropLastUserGroup()
    await chat().send({ userMessages: group as UserMessage[], agentMode: 'code' })

    const posts = calls.filter((call) => call.method === 'POST' && call.url.startsWith('/api/chat'))
    expect(posts).toHaveLength(1)
    const body = posts[0]?.body as { messages: { role: string; content: unknown }[] }
    expect(body.messages.map((message) => message.role)).toEqual(['user', 'user', 'user'])
    expect(
      transcript()
        .slice(0, 3)
        .map((message) => message.raw),
    ).toEqual(['mockup one', 'mockup two', 'mockup three'])
    // The images landed back on the message that owned them.
    expect(
      body.messages.map((message) =>
        Array.isArray(message.content)
          ? message.content.filter((part) => (part as { type?: string }).type === 'image_url')
              .length
          : 0,
      ),
    ).toEqual([1, 0, 1])
  })
})
