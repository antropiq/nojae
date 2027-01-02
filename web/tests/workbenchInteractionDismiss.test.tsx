import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { Providers } from '../src/app/providers'
import { emptyAssistant, useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useWorkspaceStore } from '../src/store/workspace'
import type { InteractionEntry } from '../src/shared/domain/chat-message'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import {
  isAnswerPost,
  jsonResponse,
  resetChat,
  sessionOf,
  stubRoutes,
  workspaceOf,
  type RecordedCall,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The **X** on a pending question: the round trip's other ending.
//
// It posts a dismissal, the block leaves the flow, and the keyboard goes to the
// composer's field — which is already typable while the reply streams, so this is
// a focus move and not a state change. What it must not be is a pause: the turn
// keeps running, Send stays shut, and nothing stops the agent.
// ---------------------------------------------------------------------------

const QUESTION = 'Stage and commit the changes?'
const FOLDER = '/w/nojae'
const TAB = '3f2a1c00-0000-4000-8000-00000000000a'

const agents: AgentsPayload = {
  agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'model-1' }],
}

/** A reply whose question is pending, parked in a turn the reply streams into. */
function asked(state: InteractionEntry['state'] = 'pending'): void {
  useChatStore.setState({
    messages: [
      {
        ...emptyAssistant('m1'),
        raw: 'All tests are green.',
        interactions: [
          {
            id: 'q-1',
            question: QUESTION,
            options: ['Yes, on this branch', 'No, leave them alone'],
            state,
          },
        ],
      },
    ],
    phase: 'awaiting_user',
  })
}

function dismissals(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(isAnswerPost)
}

function draftField(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function card(): HTMLElement {
  return screen.getByTestId('message-card-1')
}

function entryState(): InteractionEntry['state'] | undefined {
  const message = useChatStore.getState().messages[0]
  return message?.role === 'assistant' ? message.interactions[0]?.state : undefined
}

beforeEach(() => {
  resetChat()
  useWorkspaceStore.setState({ workspace: FOLDER })
  useComposerStore.getState().clear()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetChat()
})

describe('the X on a pending question', () => {
  it('posts the dismissal on this folder and this tab’s session', async () => {
    const calls = stubRoutes({ onSession: () => jsonResponse({ id: TAB }) })
    asked()
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )

    fireEvent.click(within(card()).getByTestId('message-interaction-dismiss'))

    await waitFor(() => expect(dismissals(calls)).toHaveLength(1))
    const [post] = dismissals(calls)
    expect(workspaceOf(post!.url)).toBe(FOLDER)
    expect('workspace' in (post!.body as object)).toBe(false)
    expect(sessionOf(post!)).toBe(TAB)
    const body = post!.body as Record<string, unknown>
    // The shape: the question's id and the one way of answering that is not a label.
    expect(Object.keys(body).sort()).toEqual(['dismiss', 'questionId'])
    expect(body.questionId).toBe('q-1')
  })

  it('removes the block from the card and leaves nothing to click of it', async () => {
    stubRoutes()
    asked()
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )

    fireEvent.click(within(card()).getByTestId('message-interaction-dismiss'))

    await waitFor(() => expect(within(card()).queryByRole('group')).toBeNull())
    expect(within(card()).queryByTestId('message-interaction-dismiss')).toBeNull()
    expect(within(card()).getByTestId('message-copy')).toBeInTheDocument()
    expect(entryState()).toBe('dismissed')
  })

  it('is not a pause, and leaves the field focused, typable and Send shut', async () => {
    const calls = stubRoutes()
    asked()
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    const x = within(card()).getByTestId('message-interaction-dismiss')
    x.focus()
    expect(document.activeElement).toBe(x)

    fireEvent.click(x)

    await waitFor(() => expect(document.activeElement).toBe(draftField()))
    // Nothing was paused and nothing stopped: the agent wraps up on its own terms.
    expect(calls.filter((call) => call.url.startsWith('/api/chat/pause'))).toHaveLength(0)
    expect(useChatStore.getState().pausePending).toBe(false)
    expect(useChatStore.getState().phase).toBe('awaiting_user')
    // The reply is still in flight, so the composer keeps its lock.
    expect(screen.queryByTestId('composer-send')).toBeNull()
    expect(screen.getByTestId('composer-stop')).toBeInTheDocument()

    // The field accepts typing straight away, before the turn ends.
    fireEvent.change(draftField(), { target: { value: 'I will say it myself.' } })
    expect(draftField()).toHaveValue('I will say it myself.')
  })

  it('posts nothing from a question that is a record already', async () => {
    const calls = stubRoutes()
    asked('record')
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )

    // A record keeps its X on screen, inert: there is nothing left to dismiss.
    const x = within(card()).getByTestId('message-interaction-dismiss')
    expect(x).toBeDisabled()
    fireEvent.click(x)

    expect(dismissals(calls)).toHaveLength(0)
    expect(entryState()).toBe('record')
  })

  it('leaves the keyboard alone on a composer that mounted after the ask', async () => {
    stubRoutes()
    asked()
    render(
      <Providers>
        <MessageList />
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    fireEvent.click(within(card()).getByTestId('message-interaction-dismiss'))
    await waitFor(() => expect(document.activeElement).toBe(draftField()))

    // The ask was answered by the composer that was there; a second one mounting
    // must not take the keyboard back.
    cleanup()
    render(
      <Providers>
        <Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />
      </Providers>,
    )
    const restart = screen.getByTestId('composer-restart')
    restart.focus()
    // Long enough for a frame, so a steal from a stale ask would have landed.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(document.activeElement).toBe(restart)
  })
})
