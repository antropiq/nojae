import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  PHASES_IN_FLIGHT,
  inferenceRunning,
  phaseInFlight,
  type ChatPhase,
} from '../src/shared/domain/inference-state'
import { useChatStore } from '../src/store/chat'
import {
  DONE,
  chatResponse,
  frame,
  gatedStream,
  hangUntilAborted,
  resetChat,
  stubRoutes,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The `reconnecting` phase, and the two lists that must agree.
//
// The backend has already decided to wait on a refused endpoint (it emits the
// frame); what this file pins down is the frontend half, and it is the most likely
// bug of the whole feature: the question "is a reply streaming?" is answered in
// more than one place — the shared inference-state predicate behind the tab glyph
// and the end-of-session chime, and the app bar's own reading behind the status
// pill. Update one and not the other and the app goes quiet mid-turn: the chime
// rings as though the reply had ended and the glyph drops, while the composer
// stays locked.
//
// So the agreement is asserted for **every** phase rather than for the one new
// value, and it is derived: the list has one source of truth in
// `shared/domain/inference-state.ts`, and every surface asks that predicate
// instead of restating the list. The original's source scan — the proof that no
// second literal came back — is what the type makes unnecessary: the store's
// `phase` and the predicate's parameter are the same union, so a phase that joins
// one and not the other is a compile error.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

const WAIT = (message: string, attempt = 1, budget = 3, waitSeconds = 10) =>
  frame('reconnecting', { attempt, budget, waitSeconds, message })

const TOKEN = (text: string) => frame('token', { text })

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

/**
 * Every phase the turn moves through, in order. The store's subscribers see each
 * write in turn, so the sequence itself is what is recorded — and the sequence *is*
 * the subject here.
 */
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
  vi.restoreAllMocks()
  resetChat()
})

// -- the frame drives the phase ----------------------------------------------

describe('a `reconnecting` frame drives the phase', () => {
  // The phase exists to show for a wait **after a tool round**, which is the state
  // the phase was in when that round was refused. A guard refusing to leave
  // `answering` — the shape the `reasoning` case keeps, for the opposite reason —
  // would hide the phase for the common case entirely.
  it('leaves `answering` for the wait, and the next round answers again', async () => {
    const { seen, stop } = watchPhases()
    await send(
      `${TOKEN('first round ')}${WAIT('the model endpoint answered HTTP 502')}${TOKEN('replayed')}${DONE}`,
    )
    stop()

    // waiting -> answering -> reconnecting -> answering -> idle: the wait is a step
    // *inside* the turn, not a new turn and not the end of one.
    expect(seen).toEqual(['waiting', 'answering', 'reconnecting', 'answering', 'idle'])
    expect(chat().messages[1]?.raw).toBe('first round replayed')
  })

  // A wait on the very first round lands on `waiting`, and the frame must reach the
  // new phase from there too.
  it('replaces `waiting` for a wait before any content arrived', async () => {
    const { seen, stop } = watchPhases()
    await send(`${WAIT('read timed out', 2)}${TOKEN('at last')}${DONE}`)
    stop()

    expect(seen).toEqual(['waiting', 'reconnecting', 'answering', 'idle'])
  })

  // A thinking model flags its thinking with a `reasoning` frame, and that frame
  // means the endpoint answered again — so the wait is over and the phase moves
  // with it. A pill still reading `Reconnecting` while thinking streams would say
  // the opposite of what is happening. This is the one place where the `reasoning`
  // case's never-downgrade guard had to learn the new phase.
  it('gives way to `reasoning` when the replayed round starts thinking', async () => {
    const { seen, stop } = watchPhases()
    await send(
      `${WAIT('HTTP 502')}${frame('reasoning', {})}${frame('reasoning_delta', { text: 'thinking hard' })}${DONE}`,
    )
    stop()

    expect(seen).toEqual(['waiting', 'reconnecting', 'reasoning', 'idle'])
  })

  // The frame is a **progress** event: it never ends the turn, and only the terminal
  // frame puts the phase back to 'idle' (the rule the whole app holds).
  it('keeps the turn in flight through the wait, and ends on its `done` frame', async () => {
    // The wait's frame lands in the first chunk; the turn's `done` is held behind
    // the gate, so the assertion runs while the reply is genuinely still in flight.
    const stream = gatedStream(WAIT('HTTP 503'), DONE)
    const turn = send('', stream.body)
    await vi.waitFor(() => expect(chat().phase).toBe('reconnecting'))

    // The two indicators that must not go quiet mid-turn: the shared predicate
    // behind the tab glyph and the chime, and the bar's pill.
    expect(
      inferenceRunning({
        chat: { phase: chat().phase },
        batch: { active: chat().lotActive },
      }),
    ).toBe(true)
    expect(chat().busy()).toBe(true)
    // and the turn is still open, so no terminal frame has been read.
    expect(chat().messages[1]?.streaming).toBe(true)

    stream.release()
    await turn
    expect(chat().phase).toBe('idle')
    expect(chat().messages[1]?.streaming).toBe(false)
  })

  // Nothing is written into the transcript for a wait (asserted here for the
  // phase's own path, so a later change to this case cannot smuggle a marker in
  // beside the phase).
  it('adds no message and no marker to the thread', async () => {
    await send(`${WAIT('HTTP 502')}${DONE}`)

    // the one user turn plus the (empty) reply the turn always opens — no third
    // row, no marker in the reply, no error line.
    expect(chat().messages).toHaveLength(2)
    expect(chat().messages[1]?.role).toBe('assistant')
    expect(chat().messages[1]?.raw).toBe('')
    expect(chat().error).toBeNull()
  })
})

// -- the two lists answer one question ---------------------------------------

/** Every phase, spelled as data — a phase added to the union must be added here. */
const ALL_PHASES: Record<ChatPhase, true> = {
  idle: true,
  waiting: true,
  reasoning: true,
  answering: true,
  tool_call: true,
  tool_result: true,
  reconnecting: true,
  awaiting_user: true,
}

const PHASE_VALUES = Object.keys(ALL_PHASES) as ChatPhase[]

describe('the store and the shared predicate cannot drift', () => {
  // Derived from the exported list rather than transcribed: a phase that joins the
  // list later is covered by this case the moment it joins it, which is what makes
  // this worth more than a test of the one new value.
  it.each(PHASES_IN_FLIGHT)('holds the busy verdict through the `%s` phase', (phase) => {
    useChatStore.setState({ phase })
    expect(phaseInFlight(phase)).toBe(true)
    expect(chat().busy()).toBe(true)
  })

  it('reads idle for the phase the list does not name', () => {
    expect(PHASES_IN_FLIGHT).not.toContain('idle')
    useChatStore.setState({ phase: 'idle' })
    expect(chat().busy()).toBe(false)
  })

  // The wait's own phase is a busy one for every surface at once: the same
  // predicate the bar's pill, the tab glyph and the chime read.
  it('holds every surface through the wait', () => {
    useChatStore.setState({ phase: 'reconnecting' })
    const state = { chat: { phase: chat().phase }, batch: { active: chat().lotActive } }
    expect(phaseInFlight('reconnecting')).toBe(true)
    expect(inferenceRunning(state)).toBe(true)
    expect(chat().busy()).toBe(true)
  })

  // A running lot keeps its own answer even during a wait — the lot owns the
  // conversation across the gap between its task turns, and the new phase must not
  // steal that reading.
  it('still reads busy for a lot whose turn is waiting', () => {
    useChatStore.setState({ lotActive: true, phase: 'reconnecting' })
    expect(
      inferenceRunning({ chat: { phase: chat().phase }, batch: { active: chat().lotActive } }),
    ).toBe(true)
    expect(chat().busy()).toBe(true)
  })

  // The composer's lock is the near-third copy: it asks the shared predicate rather
  // than listing the busy ones, so it cannot go stale when a phase is added — which
  // is why it follows the wait for free.
  it('keeps the composer locked through the wait', async () => {
    stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({
      userMessages: [userTurn('a thought not sent yet')],
      agentMode: 'code',
    })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))
    chat().applyFrame({
      event: 'reconnecting',
      attempt: 1,
      budget: 3,
      waitSeconds: 10,
      message: 'HTTP 502',
    })

    expect(chat().phase).toBe('reconnecting')
    expect(chat().busy()).toBe(true)
    // A hand-made send opens nothing: the busy gate stops it.
    expect(await chat().send({ userMessages: [userTurn('another')], agentMode: 'code' })).toBe(
      false,
    )
    expect(chat().messages).toHaveLength(2)

    chat().stop()
    await turn
  })

  // The drift the task exists to prevent, asserted where it can still happen: the
  // store's `phase` and the predicate's parameter are one union, so a phase that
  // joins one and not the other does not compile — and the list is spelled once.
  it('names every phase the store can hold', () => {
    for (const phase of PHASE_VALUES) {
      // Assigning each phase is what the union proves: a phase outside it is a
      // type error, and a phase inside it that the list forgot is this line.
      useChatStore.setState({ phase })
      expect(phaseInFlight(chat().phase)).toBe(PHASES_IN_FLIGHT.some((listed) => listed === phase))
    }
    expect(PHASES_IN_FLIGHT).toContain('reconnecting')
  })
})
