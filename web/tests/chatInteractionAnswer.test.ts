import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { emptyAssistant, nextMessageId, useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useWorkspaceStore } from '../src/store/workspace'
import type { ChatMessage, InteractionEntry } from '../src/shared/domain/chat-message'
import {
  chatPosts,
  jsonResponse,
  isAnswerPost,
  resetChat,
  sessionOf,
  stubRoutes,
  userTurn,
  workspaceOf,
  type RecordedCall,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The click that answers: what the store does with one.
//
// The entry flips the moment the click lands, the request goes out on the seam the
// Pause request already uses, and nothing else moves: not `phase`, which the
// stream owns, and not the thread, which the next turn re-posts. A refusal leaves
// the panel inert rather than silently re-armed.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

const QUESTION = 'Stage and commit the changes?'
const CHOSEN = 'Yes, on this branch'
const FOLDER = '/w/nojae'
const TAB = '3f2a1c00-0000-4000-8000-00000000000a'

/** A reply holding one question, and its id. */
function reply(extra: Partial<InteractionEntry> = {}): ChatMessage {
  return {
    ...emptyAssistant(nextMessageId()),
    raw: 'All tests are green.',
    interactions: [
      {
        id: 'q-1',
        question: QUESTION,
        options: [CHOSEN, 'No, leave them alone'],
        state: 'pending',
        ...extra,
      },
    ],
  }
}

function asked(): ChatMessage {
  const message = reply()
  useChatStore.setState({ messages: [message], phase: 'awaiting_user' })
  return message
}

function entry(): InteractionEntry | undefined {
  const message = chat().messages[0]
  return message?.role === 'assistant' ? message.interactions[0] : undefined
}

/** The answer requests among the recorded calls. */
function answers(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(isAnswerPost)
}

beforeEach(() => {
  resetChat()
  useWorkspaceStore.setState({ workspace: FOLDER })
  useComposerStore.getState().clear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  resetChat()
})

describe('an answer reaches the parked turn', () => {
  it('posts once, to the answer route, on this folder and this tab’s session', async () => {
    const calls = stubRoutes({ onSession: () => jsonResponse({ id: TAB }) })
    const message = asked()

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)

    const posted = answers(calls)
    expect(posted).toHaveLength(1)
    expect(workspaceOf(posted[0]!.url)).toBe(FOLDER)
    // The folder is a query field, never a body field: the seam is the pause's.
    expect('workspace' in (posted[0]!.body as object)).toBe(false)
    expect(sessionOf(posted[0]!)).toBe(TAB)
  })

  it('carries the question’s id and the clicked label, and marks the entry answered', async () => {
    const calls = stubRoutes()
    const message = asked()

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)

    const body = answers(calls)[0]!.body as Record<string, unknown>
    // The shape, not the route's contract re-declared: two fields, one way to answer.
    expect(Object.keys(body).sort()).toEqual(['label', 'questionId'])
    expect(body.questionId).toBe('q-1')
    expect(body.label).toBe(CHOSEN)
    expect(entry()).toMatchObject({ state: 'answered', answer: CHOSEN })
  })

  it('posts nothing for a second click, the entry being inert already', async () => {
    const calls = stubRoutes()
    const message = asked()

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)
    await chat().answerInteraction(message.id, 'q-1', 'No, leave them alone')

    expect(answers(calls)).toHaveLength(1)
    expect(entry()).toMatchObject({ state: 'answered', answer: CHOSEN })
  })

  it('leaves the panel inert, and never re-armed, when the server refuses', async () => {
    const calls = stubRoutes({
      onAnswer: () => jsonResponse({ detail: 'already answered' }, false, 409),
    })
    const message = asked()

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)

    expect(answers(calls)).toHaveLength(1)
    expect(entry()).toMatchObject({ state: 'answered', answer: CHOSEN })
    // The server's sentence is the app's to log, and the panel is what the user reads.
    expect(chat().error).toBeNull()
    expect(console.warn).toHaveBeenCalled()
  })

  it('never writes the question or the answer into the thread the next send posts', async () => {
    const calls = stubRoutes()
    const message = asked()
    useChatStore.setState({ messages: [userTurn('commit them'), message], phase: 'idle' })

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)
    await chat().send({ userMessages: [userTurn('and now?')], agentMode: 'code' })

    const body = chatPosts(calls)[0]?.body as { messages: { content: unknown }[] }
    const posted = JSON.stringify(body.messages)
    expect(posted).toContain('commit them')
    expect(posted).not.toContain(QUESTION)
    expect(posted).not.toContain(CHOSEN)
    expect(posted).not.toContain('q-1')
  })
})

describe('a click never touches the phase', () => {
  it('leaves the turn awaiting the user, for an answer and for a dismissal alike', async () => {
    const calls = stubRoutes()
    const message = asked()

    await chat().answerInteraction(message.id, 'q-1', CHOSEN)
    expect(chat().phase).toBe('awaiting_user')

    const second = reply({ id: 'q-2' })
    useChatStore.setState({ messages: [second] })
    await chat().dismissInteraction(second.id, 'q-2')

    // The turn leaves `awaiting_user` when the frame arrives, not when the user clicks.
    expect(chat().phase).toBe('awaiting_user')
    expect(chat().pausePending).toBe(false)
    expect(entry()).toMatchObject({ state: 'dismissed' })
    expect((answers(calls)[1]!.body as Record<string, unknown>).dismiss).toBe(true)
  })
})
