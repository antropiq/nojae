import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { conversationMarkdown, useChatStore, type UserMessage } from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import {
  DONE,
  PAUSE_ACK,
  chatPosts,
  chatResponse,
  frame,
  gatedStream,
  hangUntilAborted,
  image,
  jsonResponse,
  resetChat,
  stubRoutes,
  token,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The turn's lifecycle, and what each of its endings does to the conversation.
//
// The rule behind every case: the thread is what the model has seen, and the
// composer's strip is *uncommitted* input. So the one gesture that wipes
// everything (Restart, and batch mode's between-task wipe) wipes the thread and
// the meters with it, while the gestures that end a turn in flight (Stop, Pause,
// and Pause's local fallback) end **only** that turn: the user turns stay in the
// thread byte-identical, and nothing the user has typed moves anywhere. The copy
// renders the thread alone, and shows a flushed group as consecutive sections,
// which is the honest rendering of what was sent.
//
// The cases that act on other state live with that state: the staged strip's rows
// are the composer slice's, and the session-file round-trip is the composer's
// Save/Load. The folder-move cases belonged to the re-root registry, which a
// query-key change replaced.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

function transcript() {
  return chat().messages
}

function userTurns() {
  return transcript().filter((message) => message.role === 'user')
}

function reply() {
  return transcript().find((message) => message.role === 'assistant')
}

/** Three user turns with their images, as a flush would carry them. */
function flushTurns() {
  return [
    userTurn('kept one', [image('a.png', 1)]),
    userTurn('kept two'),
    userTurn('kept three', [image('b.png', 2), image('c.png', 3)]),
  ]
}

function snapshot(turns: { id: string; raw: string; images: unknown[] }[]): string {
  return JSON.stringify(turns.map((row) => ({ id: row.id, raw: row.raw, images: row.images })))
}

/**
 * The rows the composer held when the turn opened, read back out of the thread.
 *
 * The lot's own instruction is a user turn too, so the comparison is by the ids
 * the rows carried in — that is the byte-identical answer the gesture owes.
 */
function keptRows(staged: UserMessage[]): UserMessage[] {
  const ids = new Set(staged.map((row) => row.id))
  return userTurns().filter((row) => ids.has(row.id))
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetChat()
})

describe('Restart clears the conversation, and the strip goes with it', () => {
  it('wipes the thread, the meters and the hub locks', () => {
    stubRoutes()
    useChatStore.setState({
      messages: [userTurn('already asked')],
      session: { startedAt: 1, spentMs: 4_000, agentMode: 'code' },
    })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, locked: true },
      lsp: { ...state.lsp, locked: true },
    }))

    chat().reset()

    expect(transcript()).toEqual([])
    // Deliberate and silent: Restart already means wipe, so a discarded row needs
    // no sentence the user has to read.
    expect(chat().error).toBeNull()
    expect(chat().session.spentMs).toBe(0)
    expect(chat().session.startedAt).toBe(0)
    expect(chat().session.agentMode).toBeNull()
    // Restart is also the only thing that unfreezes the toggles.
    expect(useHubStore.getState().mcp.locked).toBe(false)
    expect(useHubStore.getState().lsp.locked).toBe(false)
  })

  it('wipes both on batch mode’s between-task route too', () => {
    useChatStore.setState({ messages: [userTurn('task one')] })
    const calls = stubRoutes()

    // `refetchHubs: false` is the same function as Restart's, and both mean "this
    // conversation is gone".
    chat().reset({ refetchHubs: false })

    expect(transcript()).toEqual([])
    // The wipe refetches nothing, exactly as before.
    expect(calls).toEqual([])
    // A locked conversation stays locked when the wipe refetches nothing.
    expect(useHubStore.getState().mcp.locked).toBe(false)
  })

  it('is the only thing that zeroes the meters', async () => {
    stubRoutes()
    expect(await chat().send({ userMessages: [userTurn('one')], agentMode: 'code' })).toBe(true)

    // A finished turn banks its span instead of clearing it, and names no agent
    // any more: the bar's running line goes blank rather than keeping the last
    // model's name.
    expect(chat().session.startedAt).toBe(0)
    expect(chat().session.agentMode).toBeNull()
    const banked = chat().session.spentMs
    expect(banked).toBeGreaterThanOrEqual(0)

    // A second turn adds to it rather than replacing it.
    await chat().send({ userMessages: [userTurn('two')], agentMode: 'code' })
    expect(chat().session.spentMs).toBeGreaterThanOrEqual(banked)

    chat().reset({ refetchHubs: false })
    expect(chat().session.spentMs).toBe(0)
  })
})

describe('Stop and Pause end the turn in flight and touch nothing else', () => {
  // The one window in which a reply streams while rows are staged: a lot's turn.
  // A flush empties the strip, and staging is refused while a reply streams, so a
  // launch with rows already staged is how that window is reached — and it is the
  // one an over-eager `phase` reset would silently eat. The three paths below are
  // the store's own (Stop's abort, Pause's ack, Pause's local abort): whatever
  // reaches them, none may touch the composer's staged rows.
  // Not an `async` helper: awaiting a function that returns the turn's promise
  // would wait for the whole turn, which is exactly what Stop and Pause cut short.
  function startLotTurn() {
    // The lot owns the conversation, so the strip is read-only while this runs.
    useChatStore.setState({ lotActive: true })
    return chat().send({
      userMessages: [userTurn('one task')],
      history: [{ role: 'user', content: 'one task' }],
      agentMode: 'code',
      workspace: '/w/task-folder',
      fromLot: true,
    })
  }

  it('Stop ends the turn and leaves every user turn, in order, with its images', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const staged = flushTurns()
    const before = snapshot(staged)
    // The thread already holds the flushed turns; what Stop owes is that they stay.
    useChatStore.setState({ messages: staged })
    const turn = startLotTurn()
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    chat().stop()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(snapshot(keptRows(staged))).toBe(before)
    expect(keptRows(staged).map((row) => row.raw)).toEqual(['kept one', 'kept two', 'kept three'])
    // Stop discards the partial reply, tool badges included.
    expect(reply()).toBeUndefined()
  })

  it('Pause, ending on its own ack, leaves every user turn', async () => {
    const stream = gatedStream(token('part of an answer'), PAUSE_ACK)
    stubRoutes({ onChat: () => ({ ok: true, status: 200, body: stream.body }) as Response })
    const staged = flushTurns()
    const before = snapshot(staged)
    useChatStore.setState({ messages: staged })
    const turn = startLotTurn()
    // The request is opened once the tab's session is minted, so by the time it is
    // in flight the first token may already have landed.
    await vi.waitFor(() => expect(chat().phase).not.toBe('idle'))

    await chat().pause()
    expect(chat().pausePending).toBe(true)
    stream.release()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(chat().pausePending).toBe(false)
    expect(snapshot(keptRows(staged))).toBe(before)
    // The fragment stays, and carries the flag that drives its caption.
    expect(reply()?.raw).toBe('part of an answer')
    expect(reply()?.paused).toBe(true)
  })

  it('Pause’s local fallback leaves every user turn and flags the fragment', async () => {
    // A reply that has streamed something: an empty fragment is dropped, so the
    // flag is only observable once there is a fragment to carry it.
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    // The pause route unreachable: the store aborts locally instead, and that abort
    // is the second end-of-turn path that must not touch the strip.
    const fetchMock = vi.mocked(fetch)
    const fallback = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) => {
      if (String(url).startsWith('/api/chat/pause')) throw new TypeError('Failed to fetch')
      return (await fallback?.(url as RequestInfo, init)) ?? new Response()
    })
    const staged = flushTurns()
    const before = snapshot(staged)
    useChatStore.setState({ messages: staged })
    const turn = startLotTurn()
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    // Some of the answer arrived, so there is a fragment to keep.
    chat().applyFrame({ event: 'token', text: 'part of an answer' })
    chat().flush()

    await chat().pause()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(chat().pausePending).toBe(false)
    expect(snapshot(keptRows(staged))).toBe(before)
    // Flagged here, since no `pause_ack` will: the fragment gets its caption, and
    // the payload note that tells the model this turn is unfinished.
    expect(reply()?.raw).toBe('part of an answer')
    expect(reply()?.paused).toBe(true)
  })

  it('a turn the user stopped keeps the message it was answering', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('the brief')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    chat().stop()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(transcript().map((message) => message.raw)).toEqual(['the brief'])
  })

  it('a pause before anything was generated leaves no empty turn behind', async () => {
    const stream = gatedStream('', PAUSE_ACK)
    stubRoutes({ onChat: () => ({ ok: true, status: 200, body: stream.body }) as Response })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    await chat().pause()
    stream.release()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    // An empty turn would sit in the thread and be re-posted, so it goes.
    expect(transcript().map((message) => message.raw)).toEqual(['ask'])
  })
})

describe('the session clock banks the turn, less what it waited', () => {
  // The rule the current comment states, and the one an e2e run cannot pin to a
  // number: a turn's span banked into `spentMs` **less** the seconds it waited on
  // a refused endpoint, while the turn's own displayed span **keeps** them. A wait
  // is neither inference nor thinking, so a provider outage must not read as
  // session time — and the turn beside the clock still says how long it took.
  it('excludes the wait from the banked span and keeps it on the turn', async () => {
    const wait = frame('reconnecting', {
      attempt: 2,
      budget: 3,
      waitSeconds: 40,
      message: 'the model endpoint answered HTTP 502',
    })
    const done = frame('done', {
      tokens: 12,
      took: 61.5,
      ttft: 0.4,
      decode: 21.5,
      waited: 40,
      tokensEstimated: false,
      contextTokens: 120,
      contextEstimated: false,
    })
    stubRoutes({ onChat: () => chatResponse(`${token('answer')}${wait}${done}`) })

    await chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })

    // The turn's own figures keep both: `took` is the whole span and `waited` is
    // the waiting part. Neither is obtained by subtracting the other.
    const turn = chat().turn
    expect(turn?.took).toBe(61.5)
    expect(turn?.waited).toBe(40)
    // `done.decode` is cumulative across the tool rounds and is the tok/s
    // denominator — never `took - ttft`.
    expect(turn?.decode).toBe(21.5)
    // `contextTokens` is the final round's occupancy, not a sum.
    expect(turn?.contextTokens).toBe(120)

    // The banked session span is the wall-clock span less the 40 s of waiting, so
    // it cannot have grown by the wait.
    expect(chat().session.spentMs).toBeLessThan(40_000)
    expect(chat().session.startedAt).toBe(0)
  })

  // A turn that ended with no `done` frame banks its whole span: the app cannot
  // know what such a turn waited, and inventing a figure would be worse.
  it('banks the whole span when no `done` frame arrived', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    chat().applyFrame({
      event: 'reconnecting',
      attempt: 1,
      budget: 3,
      waitSeconds: 30,
      message: 'HTTP 503',
    })

    chat().stop()
    await turn

    expect(chat().turn?.waited).toBe(0)
    expect(chat().session.spentMs).toBeGreaterThanOrEqual(0)
    expect(chat().endpointWait).toBeNull()
  })

  it('names the agent the turn was sent as, for the length of the stream', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'architect' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    // Recorded when the request opened, so a dropdown moved mid-reply cannot make
    // the running line name an agent the stream is not answering as.
    expect(chat().session.agentMode).toBe('architect')

    chat().stop()
    await turn
    // The turn is over, so nothing is running on any agent: the line goes blank.
    expect(chat().session.agentMode).toBeNull()
  })
})

describe('a refused request is an answer, shown where the reply would have streamed', () => {
  // One reply per folder: a second post naming a busy folder is a 409 carrying
  // the server's own sentence. The turn opened no reply, so nothing is left half
  // done — the error line says it, and the tab is idle and sendable again.
  const SENTENCE = 'Cannot start a chat reply: /w/tab-a has a chat reply streaming in it'

  it('shows the server’s sentence verbatim, and leaves no half turn behind', async () => {
    stubRoutes({
      onChat: () => jsonResponse({ detail: SENTENCE }, false, 409),
    })

    await chat().send({ userMessages: [userTurn('ask again')], agentMode: 'code' })

    expect(chat().error).toBe(SENTENCE)
    expect(chat().phase).toBe('idle')
    expect(chat().pausePending).toBe(false)
    // The empty bubble the turn opened goes back; the user's own turn stays.
    expect(transcript().map((message) => message.raw)).toEqual(['ask again'])
    expect(reply()).toBeUndefined()
  })
})

describe('the copy renders the thread alone', () => {
  it('carries no section for anything that is not in the thread', () => {
    useChatStore.setState({ messages: [userTurn('a turn the model saw')] })

    const copy = conversationMarkdown(chat().messages)

    expect(copy).toBe('## user\n\na turn the model saw')
    // The strip is composer state: no reader of `messages` ever sees a row.
    expect(copy).not.toContain('typed but never sent')
  })

  it('shows a flushed group as consecutive user sections, in flush order', async () => {
    stubRoutes({ onChat: () => chatResponse(`${token('on it')}${DONE}`) })
    await chat().send({
      userMessages: [userTurn('first brief'), userTurn('second brief'), userTurn('and the draft')],
      agentMode: 'code',
    })

    const copy = conversationMarkdown(chat().messages)
    const sections = copy.split('\n\n').filter((part) => part.startsWith('## '))
    expect(sections).toEqual(['## user', '## user', '## user', '## assistant'])
    // Consecutive, in flush order: the honest rendering of what was sent.
    expect(copy.startsWith('## user\n\nfirst brief\n\n## user\n\nsecond brief')).toBe(true)
    expect(copy).toContain('## user\n\nand the draft')
    expect(copy).toContain('## assistant\n\non it')
  })

  it('names one POST for the whole group', async () => {
    const calls = stubRoutes()
    await chat().send({
      userMessages: [userTurn('one'), userTurn('two')],
      agentMode: 'code',
    })
    expect(chatPosts(calls)).toHaveLength(1)
  })
})
