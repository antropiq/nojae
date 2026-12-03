import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useChatStore, type ChatPhase } from '../src/store/chat'
import {
  DONE,
  chatResponse,
  frame,
  gatedStream,
  resetChat,
  stubRoutes,
  token,
  toolCall,
  toolResult,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The tool loop's two phases.
//
// The app bar's badge answers "what is this reply doing right now?", and a turn
// that runs tools spends real time in two states the phase union did not name:
// a call is executing, and its result has just landed. Without them the badge
// keeps reading `answering` — the phase the round's first token set — while a
// connector works for tens of seconds.
//
// These cases pin the sequence the frames drive, and that the states in between
// still belong to the turn: the badge never falls back to idle mid-loop.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

const REASONING = frame('reasoning', {})
const REASONING_DELTA = (text: string) => frame('reasoning_delta', { text })

async function send(frames: string, body?: ReadableStream<Uint8Array>) {
  stubRoutes({
    onChat: () =>
      ({
        ok: true,
        status: 200,
        body: body ?? chatResponse(frames).body,
      }) as Response,
  })
  return chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
}

/** Every phase the turn moves through, in order. */
function watchPhases(): { seen: ChatPhase[]; stop: () => void } {
  const seen: ChatPhase[] = []
  const stop = useChatStore.subscribe((state, previous) => {
    if (state.phase !== previous.phase) seen.push(state.phase)
  })
  return { seen, stop }
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetChat()
})

describe('a tool round drives the phase', () => {
  it('names the call, then its result, then the answer that follows', async () => {
    const { seen, stop } = watchPhases()
    await send(
      `${token('working')}${toolCall('c1', 'read_file')}${toolResult('c1', true, '3 lines')}${token('done')}${DONE}`,
    )
    stop()

    expect(seen).toEqual([
      'waiting',
      'answering',
      'tool_call',
      'tool_result',
      'answering',
      'idle',
    ])
  })

  // Each of the two states is what the bar shows while the turn sits in it, so
  // the assertion runs with the reply genuinely still in flight.
  it('holds the call state while the connector works, and the result state after it', async () => {
    const running = gatedStream(toolCall('c1', 'read_file'), `${toolResult('c1', true)}${DONE}`)
    const first = send('', running.body)
    await vi.waitFor(() => expect(chat().phase).toBe('tool_call'))
    expect(chat().busy()).toBe(true)
    running.release()
    await first

    const landed = gatedStream(
      `${toolCall('c2', 'read_file')}${toolResult('c2', true)}`,
      `${token('next round')}${DONE}`,
    )
    const second = send('', landed.body)
    await vi.waitFor(() => expect(chat().phase).toBe('tool_result'))
    expect(chat().busy()).toBe(true)
    landed.release()
    await second
    expect(chat().phase).toBe('idle')
  })

  it('a round that only thinks still reaches the call state', async () => {
    const { seen, stop } = watchPhases()
    await send(
      `${REASONING}${REASONING_DELTA('planning')}${toolCall('c1', 'read_file')}${toolResult('c1', false, 'boom')}${token('recovered')}${DONE}`,
    )
    stop()

    expect(seen).toEqual([
      'waiting',
      'reasoning',
      'tool_call',
      'tool_result',
      'answering',
      'idle',
    ])
  })

  // The backend flags thinking with ONE `reasoning` marker per turn, so a round
  // after a tool result streams only `reasoning_delta` frames. The badge has to
  // read that thinking as thinking, or the reasoning panel runs under a pill
  // still saying `tool result`.
  it('a round after a tool result reads its thinking as reasoning', async () => {
    const { seen, stop } = watchPhases()
    await send(
      `${token('working')}${toolCall('c1', 'read_file')}${toolResult('c1', true, '3 lines')}${REASONING_DELTA('planning again')}${token('done')}${DONE}`,
    )
    stop()

    expect(seen).toEqual([
      'waiting',
      'answering',
      'tool_call',
      'tool_result',
      'reasoning',
      'answering',
      'idle',
    ])
  })

  // The never-downgrade rule the `reasoning` marker holds still answers for the
  // deltas: thinking that lands inside a round already answering does not move the
  // badge back.
  it('does not take an answering round back to reasoning', async () => {
    const { seen, stop } = watchPhases()
    await send(`${token('answering')}${REASONING_DELTA('stray')}${token(' still')}${DONE}`)
    stop()

    expect(seen).toEqual(['waiting', 'answering', 'idle'])
  })

  // The badge is never idle between the two halves of a loop: every phase the
  // tool round passes through is one the app's busy verdicts read.
  it('keeps the turn in flight through every state of the round', async () => {
    for (const phase of ['tool_call', 'tool_result'] as const) {
      useChatStore.setState({ phase })
      expect(chat().busy()).toBe(true)
    }
  })
})
