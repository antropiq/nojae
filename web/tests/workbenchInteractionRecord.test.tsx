import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { Providers } from '../src/app/providers'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  chatPosts,
  isAnswerPost,
  jsonResponse,
  resetChat,
  stubRoutes,
  userTurn,
  type RecordedCall,
} from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'

// ---------------------------------------------------------------------------
// A question that came back with the session file.
//
// The file carries the question, its labels, the chosen one and the place in the
// reply's text it was asked at, and nothing else about it: no id, no server-side
// state. So the card draws it as a record — the question with its answer, every
// option inert — where it was asked, and no click on it reaches the answer route.
// The next send posts the thread the file described, question, answer and place
// excluded, since none of them was ever conversation text.
// ---------------------------------------------------------------------------

const QUESTION = 'Stage and commit the changes?'
const OPTIONS = ['Yes, on this branch', 'No, leave them alone']
const FOLDER = '/w/nojae'
const REPLY = 'All tests are green.\n\nThe branch is clean now.'
/** The place in `REPLY` the question was asked at: after the first paragraph. */
const ASKED_AT = 'All tests are green.\n\n'.length

const agents: AgentsPayload = {
  agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'model-1' }],
}

/** A saved conversation whose reply asked one question, held as the file holds it. */
function savedFile(interactions: unknown): string {
  return JSON.stringify({
    format: 'nojae-chat-session',
    version: 6,
    messages: [
      { role: 'user', content: 'Commit the work?' },
      { role: 'assistant', content: REPLY, interactions },
    ],
  })
}

/** One saved question, asked at its place in the reply's text. */
function askedQuestion(extra: Record<string, string>): unknown[] {
  return [{ question: QUESTION, options: OPTIONS, position: ASKED_AT, ...extra }]
}

function pickSessionFile(text: string): void {
  const file = new File([text], 'session.json', { type: 'application/json' })
  fireEvent.change(screen.getByTestId('composer-session-input'), {
    target: { files: [file] },
  })
}

function card(): HTMLElement {
  return screen.getByTestId('message-card-2')
}

function answers(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(isAnswerPost)
}

let calls: RecordedCall[] = []

beforeEach(() => {
  resetChat()
  calls = stubRoutes({ onSession: () => jsonResponse({ id: 'tab-1' }) })
  useWorkspaceStore.setState({ workspace: FOLDER })
  window.confirm = vi.fn(() => true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetChat()
})

describe('a question that came back with the file', () => {
  // The file says where the question was asked, so the record draws there rather than
  // pushed below the reply: the text before it, the question, the text that followed.
  it('draws the record in its place in the reply, not below it', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({ answer: OPTIONS[0]! })))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(2))

    const drawn = card().textContent ?? ''
    expect(drawn.indexOf('All tests are green.')).toBeLessThan(drawn.indexOf(QUESTION))
    expect(drawn.indexOf(QUESTION)).toBeLessThan(drawn.indexOf('The branch is clean now.'))
  })

  it('draws the question with its answer, and nothing on it takes a click', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({ answer: OPTIONS[0]! })))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(2))

    expect(within(card()).getByText(QUESTION)).toBeInTheDocument()
    expect(within(card()).getByText('Your answer: Yes, on this branch')).toBeInTheDocument()
    const group = within(card()).getByRole('group', { name: QUESTION })
    // Every option is still on screen, and none of them is a control any more.
    expect(Array.from(group.children).map((line) => line.textContent)).toEqual(OPTIONS)
    expect(within(group).queryAllByRole('link')).toHaveLength(0)
    expect(within(group).queryAllByRole('button')).toHaveLength(0)
  })

  it('says so about a question the file carries no answer for', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({})))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(2))

    expect(within(card()).getByText(QUESTION)).toBeInTheDocument()
    expect(within(card()).getByText('This question was never answered.')).toBeInTheDocument()
  })

  it('is a record in the thread, never a pending question', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({ answer: OPTIONS[0]! })))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(2))

    const reply = useChatStore.getState().messages[1]
    const asked = reply?.role === 'assistant' ? reply.interactions : []
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      question: QUESTION,
      options: OPTIONS,
      state: 'record',
      answer: OPTIONS[0],
    })
  })

  // Nothing on a record can answer: no option is a control any more and the corner X
  // is disabled, so neither gesture posts anything.
  it('posts nothing to the answer route however it is clicked', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({ answer: OPTIONS[0]! })))
    await waitFor(() => expect(within(card()).queryByRole('group')).toBeInTheDocument())

    const group = within(card()).getByRole('group', { name: QUESTION })
    fireEvent.click(within(group).getByRole('img', { name: 'Chosen as the answer' }))
    const x = within(card()).getByTestId('message-interaction-dismiss')
    expect(x).toBeDisabled()
    fireEvent.click(x)

    expect(answers(calls)).toHaveLength(0)
  })

  // The question is render state: the thread the next send posts is the one the
  // file described, and a reloaded question never rides along to the model.
  it('leaves the thread the next send posts unchanged', async () => {
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    pickSessionFile(savedFile(askedQuestion({ answer: OPTIONS[0]! })))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(2))

    await useChatStore.getState().send({
      userMessages: [userTurn('and one more thing')],
      agentMode: 'code',
    })

    const post = chatPosts(calls)[0]
    const body = post?.body as { messages: { role: string; content: string }[] }
    expect(body.messages.map((message) => [message.role, message.content])).toEqual([
      ['user', 'Commit the work?'],
      ['assistant', REPLY],
      ['user', 'and one more thing'],
    ])
    expect(JSON.stringify(body)).not.toContain(QUESTION)
    expect(JSON.stringify(body)).not.toContain(OPTIONS[0]!)
    expect(JSON.stringify(body)).not.toContain('position')
  })
})
