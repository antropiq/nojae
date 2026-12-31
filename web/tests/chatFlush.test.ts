import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, render } from '@testing-library/react'

import {
  emptyAssistant,
  flushGateReason,
  nextMessageId,
  useChatStore,
  type ChatMessage,
  type UserMessage,
} from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import {
  DONE,
  chatPosts,
  frame,
  gatedStream,
  hangUntilAborted,
  image,
  jsonResponse,
  manualClock,
  resetChat,
  stubRoutes,
  token,
  userTurn,
  workspaceOf,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The flush: N user turns, one turn.
//
// Every staged message, then the draft if it has content, become consecutive user
// turns of **one** request — one agent, one workspace, one clock span. The cases
// here assert the payload and the thread together, because "the thread the user
// sees is the thread the model gets" is the property the whole design leans on;
// then the two orderings that are easy to get wrong: the gates run before anything
// moves, and one message the server would refuse stops the entire flush rather
// than letting it discard the good rows.
//
// Staging itself is the composer slice's verb and the agent gate is the
// composer's, so what the store owns — and what this suite pins — is the turn a
// flush opens: one POST, one reply bubble, one clock span, one agent, one folder.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

const PIPE = '|'
const run = (name: string) => `<${PIPE}${name}${PIPE}>`

function transcript() {
  return chat().messages
}

function assistantTurn(raw: string): ChatMessage {
  return { ...emptyAssistant(nextMessageId()), raw, streaming: false }
}

async function flush(turns: UserMessage[]) {
  return chat().send({ userMessages: turns, agentMode: 'code' })
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetChat()
})

describe('a flush sends every user turn as one turn', () => {
  it('turns three user messages into three turns, in one POST', async () => {
    const calls = stubRoutes()
    await flush([userTurn('first thought'), userTurn('second thought'), userTurn('and the draft')])

    const posts = chatPosts(calls)
    // One request for the whole flush: not one per message.
    expect(posts).toHaveLength(1)
    const body = posts[0]?.body as { messages: { content: string }[] }
    expect(body.messages.map((message) => message.content)).toEqual([
      'first thought',
      'second thought',
      'and the draft',
    ])
    // And the thread is what the model got, byte for byte.
    expect(transcript().map((message) => message.role)).toEqual([
      'user',
      'user',
      'user',
      'assistant',
    ])
    expect(
      transcript()
        .slice(0, 3)
        .map((message) => message.raw),
    ).toEqual(['first thought', 'second thought', 'and the draft'])
  })

  it('appends the flush after the thread it already holds', async () => {
    const calls = stubRoutes()
    useChatStore.setState({
      messages: [userTurn('an earlier brief'), assistantTurn('understood')],
    })

    await flush([userTurn('one'), userTurn('two')])

    const body = chatPosts(calls)[0]?.body as { messages: { content: string }[] }
    expect(body.messages.map((message) => message.content)).toEqual([
      'an earlier brief',
      'understood',
      'one',
      'two',
    ])
    // The length is the previous thread plus the flush, and no message merged.
    expect(body.messages).toHaveLength(4)
  })

  it('carries each message’s own images on its own turn', async () => {
    const calls = stubRoutes()
    await flush([
      userTurn('two mockups', [image('a.png', 1), image('b.png', 2)]),
      userTurn('one more', [image('c.png', 3)]),
      userTurn('no picture here'),
    ])

    const body = chatPosts(calls)[0]?.body as {
      messages: { content: unknown }[]
    }
    const [first, second, third] = body.messages
    expect(imageParts(first)).toHaveLength(2)
    expect(imageParts(second)).toHaveLength(1)
    expect(third).toEqual({ role: 'user', content: 'no picture here' })
  })

  it('sends nothing at all when there is no turn to open', async () => {
    const calls = stubRoutes()
    expect(await flush([])).toBe(false)
    expect(chatPosts(calls)).toHaveLength(0)
    expect(transcript()).toEqual([])
    expect(chat().error).toBeNull()
  })

  it('opens one clock span and one reply bubble for the whole group', async () => {
    const calls = stubRoutes()
    await flush([userTurn('one'), userTurn('two'), userTurn('three')])

    expect(chatPosts(calls)).toHaveLength(1)
    // One assistant bubble closes the one turn, whatever the group held.
    expect(transcript().filter((message) => message.role === 'assistant')).toHaveLength(1)
    expect(chat().phase).toBe('idle')
    // One turn, one agent, one folder — resolved once for the whole group.
    const body = chatPosts(calls)[0]?.body as { agentMode: string }
    expect(body.agentMode).toBe('code')
  })
})

describe('a refused flush moves nothing', () => {
  it('refuses while a reply streams, and keeps the turns where they were', async () => {
    const calls = stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const first = chat().send({ userMessages: [userTurn('running')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    expect(await flush([userTurn('one'), userTurn('two')])).toBe(false)

    expect(chatPosts(calls)).toHaveLength(1)
    expect(transcript().map((message) => message.raw)).toEqual(['running', ''])

    chat().stop()
    await first
    expect(transcript().map((message) => message.raw)).toEqual(['running'])
  })

  it('refuses while a batch owns the conversation', async () => {
    const calls = stubRoutes()
    useChatStore.setState({ lotActive: true })

    expect(await flush([userTurn('one')])).toBe(false)
    expect(chatPosts(calls)).toHaveLength(0)
    expect(transcript()).toEqual([])
  })

  it('blocks the whole flush on one message that would arrive empty', async () => {
    const calls = stubRoutes()
    const turns = [
      userTurn('a good brief'),
      userTurn(run('im_start')),
      userTurn('another good brief'),
    ]

    expect(await flush(turns)).toBe(false)

    expect(chatPosts(calls)).toHaveLength(0)
    // Nothing moved: the thread is still empty and every turn is still the
    // composer's to fix.
    expect(transcript()).toEqual([])
  })

  it('accepts an image-only message, whose text legitimately arrives empty', async () => {
    const calls = stubRoutes()
    await flush([userTurn('', [image('mockup.png', 1)])])

    expect(chatPosts(calls)).toHaveLength(1)
    const body = chatPosts(calls)[0]?.body as { messages: unknown[] }
    expect(body.messages).toHaveLength(1)
    expect(imageParts(body.messages[0])).toHaveLength(1)
  })
})

describe('flushGateReason is the one verdict a flush and a strip row share', () => {
  it('accepts text the server will still see', () => {
    expect(flushGateReason({ raw: 'a brief', images: [] })).toBeNull()
    expect(flushGateReason({ raw: '  padded  ', images: [] })).toBeNull()
    expect(flushGateReason({ raw: '', images: [image('a.png')] })).toBeNull()
  })

  it('refuses text that only looks non-empty, naming why in a sentence', () => {
    const reason = flushGateReason({ raw: run('im_start'), images: [] })
    expect(reason).toBeTruthy()
    expect(reason).toContain('blank user turn')
  })

  it('refuses text whose run only disappears after an inner one is gone', () => {
    const spliced = `<${PIPE}im_${run('x')}start${PIPE}>`
    expect(flushGateReason({ raw: spliced, images: [] })).toBeTruthy()
  })

  it('refuses whitespace alone', () => {
    expect(flushGateReason({ raw: '   \n\t ', images: [] })).toBeTruthy()
  })

  it('tolerates a well-formed message object and a missing one alike', () => {
    expect(flushGateReason(undefined)).toBeTruthy()
    expect(flushGateReason({ raw: 'ok' })).toBeNull()
  })
})

describe('the hub toggles lock on the accepted flush, never before it', () => {
  it('leaves both panels unlocked while nothing has been accepted', () => {
    stubRoutes()
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, enabled: { c1: true }, loaded: true },
      lsp: { ...state.lsp, enabled: { s1: true }, loaded: true },
    }))

    expect(useHubStore.getState().mcp.locked).toBe(false)
    expect(useHubStore.getState().lsp.locked).toBe(false)
  })

  it('sets both once, on the flush that is accepted', async () => {
    const calls = stubRoutes()
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, enabled: { c1: true }, loaded: true },
      lsp: { ...state.lsp, enabled: { s1: true }, loaded: true },
    }))

    await flush([userTurn('one'), userTurn('two')])

    expect(chatPosts(calls)).toHaveLength(1)
    expect(useHubStore.getState().mcp.locked).toBe(true)
    expect(useHubStore.getState().lsp.locked).toBe(true)
    // The one accepted flush carried one conversation-scoped allowlist, not one
    // per staged message.
    const body = chatPosts(calls)[0]?.body as { mcpEnabled: string[]; lspEnabled: string[] }
    expect(body.mcpEnabled).toEqual(['c1'])
    expect(body.lspEnabled).toEqual(['s1'])
  })

  it('omits both allowlists when neither snapshot loaded', async () => {
    const calls = stubRoutes()
    await flush([userTurn('one')])

    const body = chatPosts(calls)[0]?.body as Record<string, unknown>
    expect('mcpEnabled' in body).toBe(false)
    expect('lspEnabled' in body).toBe(false)
  })
})

describe('a batch turn builds its own request', () => {
  it('sends its instruction alone, with no thread in front of it', async () => {
    const calls = stubRoutes()
    useChatStore.setState({ messages: [userTurn('a brief written before the lot')] })

    expect(
      await chat().send({
        userMessages: [userTurn('one task')],
        history: [{ role: 'user', content: 'one task' }],
        agentMode: 'code',
        workspace: '/w/task-folder',
      }),
    ).toBe(true)

    const posts = chatPosts(calls)
    expect(posts).toHaveLength(1)
    // The task's turn is its own instruction alone: no thread, no strip.
    expect((posts[0]?.body as { messages: unknown[] }).messages).toEqual([
      { role: 'user', content: 'one task' },
    ])
    // The displayed transcript keeps accumulating, though.
    expect(transcript().map((message) => message.raw)).toEqual([
      'a brief written before the lot',
      'one task',
      '',
    ])
  })

  it('names the folder its lot pinned, not the tab’s current one', async () => {
    const calls = stubRoutes()
    useChatStore.setState({ messages: [userTurn('thread')] })
    await chat().send({
      userMessages: [userTurn('one task')],
      history: [{ role: 'user', content: 'one task' }],
      agentMode: 'code',
      workspace: '/w/task-folder',
    })

    const [post] = chatPosts(calls)
    expect(workspaceOf(post?.url ?? '')).toBe('/w/task-folder')
    // The field is a query parameter, never a body field.
    expect('workspace' in (post?.body as object)).toBe(false)
  })
})

describe('the request always names its agent', () => {
  // `agentMode` is required by the server: a body without it is the 422 naming the
  // field, not a turn that runs as some agent nobody chose. The store sends it on
  // every turn, and a refusal is one final line — no retry, and the empty bubble
  // the turn opened goes back.
  it('sends it on every turn, and shows the server’s 422 when it is refused', async () => {
    const calls = stubRoutes({
      onChat: () =>
        jsonResponse(
          {
            detail: [
              {
                loc: ['body', 'agentMode'],
                msg: 'Field required',
              },
            ],
          },
          false,
          422,
        ),
    })

    await chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })

    const [post] = chatPosts(calls)
    expect((post?.body as { agentMode: string }).agentMode).toBe('code')
    // One attempt: a refusal is an answer, and a retry would double the budget.
    expect(chatPosts(calls)).toHaveLength(1)
    // The server's sentence, naming the field.
    expect(chat().error).toBe('agentMode: Field required')
    expect(transcript().map((message) => message.raw)).toEqual(['ask'])
    // A refused send did not start a conversation, so the toggles stay unlocked.
    expect(useHubStore.getState().mcp.locked).toBe(false)
  })

  it('carries the lot’s big picture when a task turn has one', async () => {
    const calls = stubRoutes()

    await chat().send({
      userMessages: [userTurn('one task')],
      history: [{ role: 'user', content: 'one task' }],
      batchContext: 'the lot is rewriting the mockups',
      agentMode: 'code',
      fromLot: true,
    })

    const body = chatPosts(calls)[0]?.body as { batchContext: string }
    expect(body.batchContext).toBe('the lot is rewriting the mockups')
  })

  it('tells the server a task turn is machine-written, and an interactive send does not', async () => {
    const calls = stubRoutes()

    await chat().send({
      userMessages: [userTurn('one task')],
      history: [{ role: 'user', content: 'one task' }],
      agentMode: 'code',
      fromLot: true,
    })
    await flush([userTurn('what I typed')])

    const [task, interactive] = chatPosts(calls)
    expect((task?.body as { fromLot: boolean }).fromLot).toBe(true)
    // Absent, not false: the field says nothing about an interactive send.
    expect('fromLot' in (interactive?.body as object)).toBe(false)
  })
})

describe('a flush is one turn, and the strip never reaches the request another way', () => {
  it('sends the thread shape alone: no row id, no strip field, nothing to persist', async () => {
    const calls = stubRoutes()
    await flush([userTurn('one', [image('a.png', 1)]), userTurn('two')])

    const body = chatPosts(calls)[0]?.body as { messages: Record<string, unknown>[] }
    // The strip's own address (the id that lets a row be removed) is browser state
    // and stops at the wire: a flush is a longer thread, nothing more.
    expect(JSON.stringify(body)).not.toContain('staged-')
    expect(JSON.stringify(body)).not.toContain('"staged"')
    for (const message of body.messages) {
      expect(Object.keys(message).sort()).toEqual(['content', 'role'])
      expect(message.role).toBe('user')
    }
    // The body holds the thread and the request's own fields — the agent this turn
    // runs as, and the two hub allowlists when they loaded.
    expect(Object.keys(body as object).sort()).toEqual(['agentMode', 'messages'])
  })
})

describe('coalescing: a burst of frames is one transcript update', () => {
  it('publishes once per frame clock, not once per token', async () => {
    // The clock is installed after the reset, which put the immediate one back.
    const clock = manualClock()
    // The tokens land in the stream's first chunk and the `done` is held behind a
    // gate, so the assertion runs with the burst applied and not yet drawn.
    const stream = gatedStream(
      `${token('one ')}${token('two ')}${token('three ')}`,
      `${frame('usage', { tokens: 3, decode: 0.3, contextTokens: 40, contextEstimated: false })}${DONE}`,
    )
    stubRoutes({ onChat: () => ({ ok: true, status: 200, body: stream.body }) as Response })

    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('answering'))
    // Nothing is published yet: the frames were applied to the working copy, and
    // the clock has not run.
    const streaming = transcript().find((message) => message.role === 'assistant')
    expect(streaming?.raw).toBe('')
    // …and the whole burst scheduled **one** draw.
    expect(clock.pending()).toBe(1)
    expect(clock.run()).toBe(1)
    expect(transcript().find((message) => message.role === 'assistant')?.raw).toBe('one two three ')

    stream.release()
    await turn
    const done = transcript().find((message) => message.role === 'assistant')
    expect(done?.raw).toBe('one two three ')
    expect(done?.streaming).toBe(false)
  })

  // The invariant the whole streaming path rests on: a token arriving must not
  // disturb a message that did not change. Two cards subscribe to their own
  // message by id, and only the streaming one's reference moves.
  it('leaves a message that did not change on its own reference', async () => {
    const clock = manualClock()
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const first = userTurn('first brief')
    useChatStore.setState({ messages: [first] })

    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    const assistantId = transcript().find((message) => message.role === 'assistant')?.id ?? ''

    const counts = renderCounters([first.id, assistantId])
    const before = counts.read()

    // Three tokens, one published flush: the burst is one transcript update.
    act(() => {
      chat().appendToken('a')
      chat().appendToken('b')
      chat().appendToken('c')
      clock.run()
    })

    const after = counts.read()
    // The user turn never re-rendered, whatever the token count.
    expect(after[first.id]).toBe(before[first.id])
    // The streaming reply re-rendered exactly once for the whole burst.
    expect(after[assistantId]).toBe((before[assistantId] ?? 0) + 1)
    expect(transcript().find((message) => message.id === assistantId)?.raw).toBe('abc')

    chat().stop()
    await turn
    counts.unmount()
  })
})

// -- the helpers -------------------------------------------------------------

function imageParts(message: unknown): unknown[] {
  const content = (message as { content?: unknown })?.content
  return Array.isArray(content)
    ? content.filter((part) => (part as { type?: string }).type === 'image_url')
    : []
}

/**
 * One component per message id, each counting its own renders.
 *
 * A card subscribes through a selector on its id, which is exactly what
 * `MessageCard` does: React only re-renders it when the selected reference
 * changes, so the counter is the render count.
 */
function renderCounters(ids: string[]) {
  const counts: Record<string, number> = {}
  for (const id of ids) counts[id] = 0

  function Card({ id }: { id: string }) {
    counts[id] = (counts[id] ?? 0) + 1
    useChatStore((state) => state.messages.find((message) => message.id === id)?.raw ?? '')
    return null
  }

  const view = render(
    createElement(
      'div',
      null,
      ids.map((id) => createElement(Card, { key: id, id })),
    ),
  )
  return {
    read: () => ({ ...counts }),
    unmount: () => view.unmount(),
  }
}
