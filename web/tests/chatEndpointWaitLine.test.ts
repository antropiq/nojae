import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  conversationMarkdown,
  endpointWaitLine,
  useChatStore,
  type EndpointWait,
} from '../src/store/chat'
import {
  DONE,
  PAUSE_ACK,
  chatResponse,
  frame,
  gatedStream,
  hangUntilAborted,
  resetChat,
  stubRoutes,
  token,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// What a wait shows, and what it must never write.
//
// The backend decided to wait on a refused endpoint and the phase exists to carry
// it; the two halves that belong to the store are:
//
//   * **the strip**: one status line, drawn from the frame alone, with the
//     endpoint's own sentence quoted verbatim (the app quotes it, it never
//     diagnoses it);
//   * **the transcript**: nothing. No message, no marker, no change to the reply's
//     `raw`, nothing in the copy or the saved session.
//
// Every case here drives the frames through a real turn over a stubbed SSE body —
// the line is SSE-derived (no timer and no client-side guess), so the only honest
// way to prove that is to watch what the frames do to the state, and to watch a
// clock that runs advance nothing.
//
// The component half (the line's role, its `title`, where it sits in the strip)
// belongs to the composer. The one-field-emptied-by-one-function rule is asserted
// as the behaviour it exists to protect: the line goes at the first arrival that
// proves the endpoint answered again, and on every terminal path.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

// Attempt 2 of a budget of 3. The sentence is the endpoint's, and the case asserts
// it survives whole.
const WAIT_FRAME = frame('reconnecting', {
  attempt: 2,
  budget: 3,
  waitSeconds: 10,
  message: 'the model endpoint answered HTTP 502',
})

const WAIT_LINE = 'Reconnecting 2/3 — the model endpoint answered HTTP 502 · retrying in 10s'

async function send(frames: string, body?: ReadableStream<Uint8Array>) {
  stubRoutes({
    onChat: () => ({ ok: true, status: 200, body: body ?? chatResponse(frames).body }) as Response,
  })
  return chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetChat()
})

// -- the line itself ---------------------------------------------------------

describe('the store carries one line for a wait', () => {
  // The whole chain the feature is about: a frame over a stubbed SSE body, and the
  // state the composer draws. The shape is exact — the label, the attempt over the
  // budget's own value, the endpoint's sentence, and the length of this wait.
  it('keeps the frame as its one line, with the endpoint sentence verbatim', async () => {
    const stream = gatedStream(WAIT_FRAME, DONE)
    const turn = send('', stream.body)
    await vi.waitFor(() => expect(chat().endpointWait).not.toBeNull())

    // The four fields, kept as the frame gave them.
    expect(chat().endpointWait).toEqual({
      attempt: 2,
      budget: 3,
      waitSeconds: 10,
      message: 'the model endpoint answered HTTP 502',
    })
    // The sentence survives whole: the app quotes the endpoint, never re-words it.
    const line = endpointWaitLine(chat().endpointWait)
    expect(line).toBe(WAIT_LINE)
    expect(line).toContain('the model endpoint answered HTTP 502')
    expect(line).not.toContain('network')
    // `Reconnecting` is the label and not a verb about what the app did.
    expect(line.startsWith('Reconnecting 2/3')).toBe(true)

    stream.release()
    await turn
  })

  // The plain-text rule: the endpoint's sentence is never markdown and never HTML,
  // so a sentence carrying markup arrives as words.
  it('quotes the sentence as plain text, never as markup', () => {
    const wait: EndpointWait = {
      attempt: 1,
      budget: 2,
      waitSeconds: 5,
      message: 'upstream <b>502</b> [Bad *Gateway*]',
    }
    expect(endpointWaitLine(wait)).toBe(
      'Reconnecting 1/2 — upstream <b>502</b> [Bad *Gateway*] · retrying in 5s',
    )
  })

  // Nothing to say → nothing rendered: no box, no reserved space, in the same
  // discipline the staged strip follows.
  it('says nothing at all when no wait is in progress', async () => {
    await send(DONE)
    expect(chat().endpointWait).toBeNull()
    expect(endpointWaitLine(chat().endpointWait)).toBe('')
  })

  // SSE is the UI's only source of truth: no clock fills the line in and no clock
  // takes it down. With fake timers advanced well past the wait's own length, the
  // line still appears only for a frame and still leaves only for a frame.
  it('answers no clock of its own — waiting out the seconds changes nothing', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    // SSE is the UI's only source of truth: no clock fills the line in. With the
    // real timers advanced past the wait's own length, nothing appeared.
    vi.useFakeTimers()
    vi.advanceTimersByTime(600_000)
    expect(chat().endpointWait).toBeNull()

    chat().applyFrame({
      event: 'reconnecting',
      attempt: 1,
      budget: 3,
      waitSeconds: 10,
      message: 'HTTP 503',
    })
    // …and no clock takes it down either.
    vi.advanceTimersByTime(600_000)
    expect(endpointWaitLine(chat().endpointWait)).toBe(
      'Reconnecting 1/3 — HTTP 503 · retrying in 10s',
    )
    vi.useRealTimers()

    chat().stop()
    await turn
  })

  // The wording rule, asserted where it is decided: the sentence is the frame's,
  // the shape is the store's, and it names no network and calls nothing a
  // reconnect.
  it('builds the line naming no network and no reconnect', () => {
    expect(endpointWaitLine(null)).toBe('')
    expect(endpointWaitLine({ attempt: 2, budget: 3, waitSeconds: 10, message: 'HTTP 502' })).toBe(
      'Reconnecting 2/3 — HTTP 502 · retrying in 10s',
    )
    const line = endpointWaitLine({
      attempt: 1,
      budget: 3,
      waitSeconds: 10,
      message: 'the model endpoint answered HTTP 502',
    })
    expect(line).not.toMatch(/network/i)
    // The label is the only place the word survives, and it never reads as a verb.
    expect(line.replace('Reconnecting', '')).not.toMatch(/reconnect/i)
  })

  // A missing figure reads 0 rather than hiding the segment, because the label is
  // what tells the user the app is not stuck.
  it('reads 0 for a missing figure rather than dropping the segment', () => {
    const line = endpointWaitLine({
      attempt: Number.NaN,
      budget: Number.NaN,
      waitSeconds: Number.NaN,
      message: '',
    })
    expect(line).toBe('Reconnecting 0/0 —  · retrying in 0s')
  })
})

// -- the line goes when the wait is over -------------------------------------

describe('the line never outlives the wait it described', () => {
  // The replayed round answering is what ends a wait, and its **first** arrival —
  // of any kind — is the moment the line goes.
  it('goes at the first token of the replayed round', async () => {
    const stream = gatedStream(WAIT_FRAME, `${token('at last')}${DONE}`)
    const turn = send('', stream.body)
    await vi.waitFor(() => expect(chat().endpointWait).not.toBeNull())

    stream.release()
    await turn

    expect(chat().endpointWait).toBeNull()
  })

  // Every arrival that means the endpoint answered again, from the frame's own
  // chunk: `reasoning_delta` is streamed thinking, and a `tool_call` is a call the
  // replayed round submitted.
  it.each([
    ['a `reasoning` frame', frame('reasoning', {})],
    ['a `reasoning_delta`', frame('reasoning_delta', { text: 'thinking' })],
    [
      'a `tool_call`',
      frame('tool_call', {
        id: 'c1',
        tool: 'read_file',
        server: '',
        argsPreview: '',
        iteration: 1,
        maxIterations: 5,
      }),
    ],
  ])('goes at %s instead', async (_label, arrival) => {
    await send(`${WAIT_FRAME}${arrival}${DONE}`)
    expect(chat().endpointWait).toBeNull()
  })

  // Each terminal path, in turn: the wait is inside the turn, so the frame that
  // closes the turn closes the line with it.
  it('goes on the `done` frame', async () => {
    await send(`${WAIT_FRAME}${DONE}`)
    expect(chat().phase).toBe('idle')
    expect(chat().endpointWait).toBeNull()
  })

  // A budget that ran out: the endpoint's sentence is now the **error** line, and
  // the status line that announced the last wait goes with it — two lines about one
  // failure is the drift this lot keeps refusing.
  it('goes on the `error` frame, leaving only the error line', async () => {
    await send(
      `${WAIT_FRAME}${frame('error', { message: 'the model endpoint answered HTTP 502 (retried 3 times)' })}`,
    )
    expect(chat().endpointWait).toBeNull()
    expect(chat().error).toContain('retried 3 times')
  })

  // A Pause armed during a wait does not cut the wait short — but its ack is a
  // terminal frame, so when it lands the line goes with it.
  it('goes on the `pause_ack` frame', async () => {
    const stream = gatedStream(WAIT_FRAME, PAUSE_ACK)
    const turn = send('', stream.body)
    await vi.waitFor(() => expect(chat().endpointWait).not.toBeNull())

    await chat().pause()
    expect(chat().pausePending).toBe(true)
    // Armed, not ended: the wait's line holds until the ack arrives.
    expect(chat().endpointWait).not.toBeNull()

    stream.release()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(chat().endpointWait).toBeNull()
    expect(chat().pausePending).toBe(false)
  })

  // Stop's abort reaches no terminal frame, so it clears through the end-of-turn
  // fallback: the local half of "one place, cleared in one place".
  it('goes when Stop ends a turn mid-wait', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    chat().applyFrame({
      event: 'reconnecting',
      attempt: 1,
      budget: 3,
      waitSeconds: 10,
      message: 'HTTP 502',
    })
    expect(chat().endpointWait).not.toBeNull()

    chat().stop()
    await turn
    await vi.waitFor(() => expect(chat().phase).toBe('idle'))

    expect(chat().endpointWait).toBeNull()
  })

  // A stream that ends between two waits: the last thing it sent was a
  // `reconnecting` frame, and there was no terminal frame after it. The line must
  // not survive into the idle composer.
  it('leaves nothing when a stream ends between two waits', async () => {
    await send(WAIT_FRAME)
    // The turn closed without a terminal frame; the wait's line went anyway.
    expect(chat().phase).toBe('idle')
    expect(chat().endpointWait).toBeNull()
  })

  // Restart during a wait aborts a turn that reached no terminal frame, and the
  // composer it reopens holds no turn: no stale line under it.
  it('goes when Restart wipes a conversation mid-wait', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    chat().applyFrame({
      event: 'reconnecting',
      attempt: 3,
      budget: 3,
      waitSeconds: 10,
      message: 'HTTP 504',
    })
    expect(chat().endpointWait).not.toBeNull()

    chat().reset({ refetchHubs: false })
    await turn

    expect(chat().endpointWait).toBeNull()
  })

  // The store's own verb, which is the one function the field's clearing rule
  // names: a caller that has already answered the wait can empty it directly.
  it('is emptied by the one function that clears it', () => {
    useChatStore.setState({
      endpointWait: { attempt: 1, budget: 3, waitSeconds: 10, message: 'HTTP 502' },
    })
    chat().clearEndpointWait()
    expect(chat().endpointWait).toBeNull()
  })
})

// -- and the transcript keeps no trace of it ---------------------------------

describe('a wait writes nothing into the transcript', () => {
  // The reply's own text, before, during and after a wait: a replayed round
  // produces no duplicate because the failed round produced none, and the wait
  // itself is not content.
  it('adds no message, no marker, and no character to the reply', async () => {
    await send(`${WAIT_FRAME}${token('part one ')}${WAIT_FRAME}${token('part two ')}${DONE}`)

    // one user turn plus the (empty) reply the turn always opens — no third row for
    // the two waits.
    expect(chat().messages).toHaveLength(2)
    const [user] = chat().messages
    const reply = chat().messages[1]
    expect(user?.raw).toBe('ask')
    expect(reply?.role).toBe('assistant')
    // the two rounds' text and nothing between them.
    expect(reply?.raw).toBe('part one part two ')
    // No marker of any kind: no flag, no block, no tool badge, no error line.
    if (reply?.role === 'assistant') {
      expect(reply.truncated).toBe(false)
      expect(reply.paused).toBe(false)
      expect(reply.blocks).toEqual([])
      expect(reply.tools).toEqual([])
    } else {
      expect.unreachable('the turn must have opened an assistant reply')
    }
    expect(chat().error).toBeNull()
    expect(chat().endpointWait).toBeNull()
  })

  // The same claim read across the wait's own boundary rather than after it: the
  // reply's text at the moment the line appears is the text that arrived **before**
  // the refused round, and it is still that after the replay. The wait itself
  // contributed nothing to it — which is also why a replayed round cannot duplicate
  // text.
  it('changes no character of the reply across the wait', async () => {
    const stream = gatedStream(`${token('part one ')}${WAIT_FRAME}`, `${token('part two ')}${DONE}`)
    const turn = send('', stream.body)
    await vi.waitFor(() => expect(chat().endpointWait).not.toBeNull())

    const reply = chat().messages[1]
    const duringTheWait = reply?.raw
    expect(duringTheWait).toBe('part one ')

    stream.release()
    await turn

    expect(chat().messages[1]?.raw).toBe(`${duringTheWait}part two `)
  })

  // The wait survives neither the copy nor the saved session: what leaves the
  // browser is the thread, exactly.
  it('leaves no trace in the copy or the session payload', async () => {
    await send(`${WAIT_FRAME}${token('the answer')}${DONE}`)

    const copy = conversationMarkdown(chat().messages)
    for (const text of [copy, JSON.stringify(chat().messages)]) {
      expect(text).toContain('the answer')
      expect(text).not.toMatch(/Reconnecting/i)
      expect(text).not.toContain('502')
      expect(text).not.toContain('retrying')
    }
  })
})
