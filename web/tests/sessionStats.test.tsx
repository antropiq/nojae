import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { SessionClock } from '../src/features/workbench/stats/SessionClock'
import { App } from '../src/app/App'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { StatBadges } from '../src/features/workbench/stats/StatBadges'
import { GaugeBar } from '../src/features/workbench/stats/GaugeBar'

import { Providers } from '../src/app/providers'
import { queryKeys } from '../src/shared/api/keys'
import { queryClient } from '../src/app/query-client'
import { useAgentsStore } from '../src/store/agents'
import {
  bankedTokenRate,
  capAgentId,
  contextFill,
  contextMeter,
  contextTitle,
  contextUsage,
  formatContextUsage,
  formatElapsed,
  formatSpan,
  formatTokenRate,
  occupancyBand,
  sessionElapsedMs,
  sessionRunning,
  sessionSource,
  tokenRate,
  turnSpan,
  turnSpanText,
  turnSpanTitle,
  type SessionStatsState,
} from '../src/shared/domain/session-stats'
import { contextWindowCap, modelInView } from '../src/shared/domain/model-in-view'
import {
  emptyAssistant,
  nextMessageId,
  type AssistantMessage,
  type ChatMessage,
} from '../src/shared/domain/chat-message'
import type { AgentRow, AgentsPayload } from '../src/shared/api/schema/agents'
import type { ConfigModel, ConfigPayload } from '../src/shared/api/schema/config'
import { useChatStore } from '../src/store/chat'
import { applySession } from '../src/features/workbench/composer/use-session-loader'
import { tabSessionId } from '../src/shared/api/tab-session'
import {
  DONE,
  PAUSE_ACK,
  frame,
  gatedStream,
  resetChat,
  stubRoutes,
  token,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The rules behind the session meters — which session they describe, and when
// they read blank. They are a domain module rather than computeds inside the bar
// because the app can only ever have one session at a time (the WorkBench reply
// or a batch turn), so one clock and one pair of counters serve the whole app.
// What is asserted here is the resolution, not the pixels — the bar's look stays
// an e2e concern.
//
// The figures are **the conversation's**, not the reply's: a session continues
// for as long as the thread does, so the meters keep answering after an answer
// has landed, and only the Restart button (the chat store's reset) clears them.
// ---------------------------------------------------------------------------

// Two models on two servers, the shape a real install has: an agent row's
// `modelId` is the only thing that says which of them a turn runs on, so a meter
// that ignores it reads a cap belonging to another model.
const CATALOGUE: ConfigModel[] = [
  { id: 11, name: 'big-on-hpz', serverId: 1, serverName: 'hpz', contextWindow: 524288 },
  { id: 2, name: 'small-on-aipc', serverId: 2, serverName: 'aipc', contextWindow: 262144 },
]

const AGENTS: AgentRow[] = [
  { id: 'code', label: 'Code', modelId: 11, modelName: 'big-on-hpz' },
  { id: 'chat', label: 'Chat', modelId: 2, modelName: 'small-on-aipc' },
  { id: 'bare', label: 'Bare', modelId: null, modelName: null },
]

/** A finished reply carrying every figure the meters read. */
function measuredReply(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    ...emptyAssistant(nextMessageId()),
    streaming: false,
    tokens: 100,
    took: 4,
    ttft: 1,
    decode: 3,
    contextTokens: 4000,
    ...overrides,
  }
}

function statsOf({
  phase = 'idle',
  lotActive = false,
  startedAt = 0,
  spentMs = 0,
  agentMode = null,
  messages = [],
}: {
  phase?: SessionStatsState['phase']
  lotActive?: boolean
  startedAt?: number
  spentMs?: number
  agentMode?: string | null
  messages?: readonly ChatMessage[]
} = {}): SessionStatsState {
  return { phase, lotActive, session: { startedAt, spentMs, agentMode }, messages }
}

/** The store's own state, read as the meters read it. */
function liveStats(): SessionStatsState {
  const { phase, lotActive, session, messages } = useChatStore.getState()
  return { phase, lotActive, session, messages }
}

/** A conversation with one turn open. */
function runningChat(
  overrides: { agentMode?: string | null; messages?: readonly ChatMessage[] } = {},
): SessionStatsState {
  return statsOf({ phase: 'answering', startedAt: 1000, ...overrides })
}

/** The occupancy meter for a conversation, capped by the agent in play. */
function contextOf(messages: readonly ChatMessage[], agentId: string | null) {
  return contextMeter(messages, contextWindowCap(CATALOGUE, AGENTS, agentId))
}

describe('the session meters: one clock and two counters, whichever session is live', () => {
  it('reads blank with no lot and no reply', () => {
    const state = statsOf()
    expect(sessionSource(state)).toBe(null)
    expect(sessionRunning(state)).toBe(false)
    expect(sessionElapsedMs(state, 5000)).toBe(0)
    expect(formatTokenRate(tokenRate(state))).toBe('— t/s')
    expect(formatContextUsage(contextUsage(state.messages, 8192))).toBe('— ctx')
  })

  it('keeps the figures once the answer has landed, until the conversation is reset', () => {
    const live = runningChat({ messages: [measuredReply()] })
    expect(formatTokenRate(tokenRate(live))).toBe('≈ 33.3 t/s')
    expect(formatContextUsage(contextUsage(live.messages, 8192))).toBe('ctx 4k / 8.2k')

    // The reply ended: it is no longer live, but the conversation it measured is
    // still the one on screen — so the meters hold their answer.
    const idle = statsOf({ messages: live.messages })
    expect(sessionRunning(idle)).toBe(false)
    expect(formatTokenRate(tokenRate(idle))).toBe('≈ 33.3 t/s')
    expect(formatContextUsage(contextUsage(idle.messages, 8192))).toBe('ctx 4k / 8.2k')

    // Only the conversation being reset (Restart) blanks them again.
    expect(formatTokenRate(tokenRate(statsOf()))).toBe('— t/s')
    expect(formatContextUsage(contextUsage([], 8192))).toBe('— ctx')
  })

  it('always marks the speed as approximate, exact or estimated alike', () => {
    // The figure is a rate over a measured window and is rounded, so the marker
    // never leaves the badge — whatever the token count behind it is based on.
    const exact = statsOf({ messages: [measuredReply({ tokensEstimated: false })] })
    const estimated = statsOf({ messages: [measuredReply({ tokensEstimated: true })] })
    expect(tokenRate(exact)?.estimated).toBe(false)
    expect(formatTokenRate(tokenRate(exact))).toBe('≈ 33.3 t/s')
    expect(formatTokenRate(tokenRate(estimated))).toBe('≈ 33.3 t/s')
  })

  it('counts a chat session from its startedAt, tool rounds included', () => {
    const state = runningChat()
    expect(sessionSource(state)).toBe('chat')
    expect(sessionElapsedMs(state, 4500)).toBe(3500)
    expect(formatElapsed(sessionElapsedMs(state, 4500))).toBe('00:00:03')
  })

  it('adds a finished turn to the clock instead of dropping it', () => {
    // 2s already banked by an earlier reply, then a turn that ran 1000 → 3500.
    const open = statsOf({ phase: 'answering', startedAt: 1000, spentMs: 2000 })
    expect(sessionElapsedMs(open, 3500)).toBe(4500)

    // The turn ended: the store banked its span and cleared startedAt, so the
    // clock holds the total no matter how long the conversation sits idle.
    const closed = statsOf({ spentMs: 4500 })
    expect(sessionRunning(closed)).toBe(false)
    expect(sessionElapsedMs(closed, 999_999)).toBe(4500)
    expect(formatElapsed(sessionElapsedMs(closed, 999_999))).toBe('00:00:04')
  })

  it('keeps a batch lot between two task turns, when the phase is back to idle', () => {
    const state = statsOf({ lotActive: true, startedAt: 1000 })
    expect(sessionSource(state)).toBe('chat')
    expect(sessionElapsedMs(state, 3000)).toBe(2000)
  })

  it('flags the fill band as the window fills up', () => {
    const usage = contextUsage([measuredReply({ contextTokens: 6144 })], 8192)
    expect(occupancyBand(contextFill(usage), usage)).toBe('warning')
    expect(contextTitle(contextFill(usage))).toContain('75%')

    const fuller = contextUsage([measuredReply({ contextTokens: 7400 })], 8192) // 90 %
    expect(occupancyBand(contextFill(fuller), fuller)).toBe('critical')
  })
})

// ---------------------------------------------------------------------------
// The cap is the **agent's**, not the catalogue's first entry.
//
// `GET /api/config` answers the window per model and names no default, so the
// only thing that says which model a turn runs on is the agent row's `modelId`.
// Reading `models[0]` instead pins the badge to one server whatever the agent is:
// a 256k model shows `ctx 12.4k / 524.3k`, and the ≥70 % / ≥90 % warnings never
// fire because the fill is divided by a window twice as wide as the real one.
// ---------------------------------------------------------------------------

describe('the context cap follows the agent, not the first model of the catalogue', () => {
  const reply = [measuredReply({ contextTokens: 204800 })]

  it('reads the selected agent model, and changes with the selection', () => {
    expect(contextWindowCap(CATALOGUE, AGENTS, 'chat')).toBe(262144)
    expect(contextOf(reply, 'chat').text).toBe('ctx 204.8k / 262.1k')

    // The reported bug, in one keystroke: the dropdown moved to the other agent.
    expect(contextOf(reply, 'code').text).toBe('ctx 204.8k / 524.3k')
  })

  it('fills against the real window, so the warning band fires', () => {
    // 204800 of 262144 is 78 % of the window the turn runs on — but 39 % of the
    // other model's, which is why the badge used to stay green at the edge.
    const meter = contextOf(reply, 'chat')
    expect(meter.fill).toBeCloseTo(0.78125, 5)
    expect(meter.band).toBe('warning')
    expect(meter.title).toContain('78%')
  })

  // A turn in flight is answered by the agent it was **sent** as, never by the
  // composer's current selection: the cap of a running stream belongs to the
  // model that stream is actually on.
  it('follows the running turn, not a mid-reply agent switch', () => {
    const state = runningChat({ agentMode: 'chat' })
    // The dropdown is moved to the other agent while the reply streams: that
    // change reaches no turn in flight, so the cap stays the running one's.
    expect(capAgentId(state, 'code')).toBe('chat')
    expect(contextOf(reply, capAgentId(state, 'code')).text).toBe('ctx 204.8k / 262.1k')
  })

  it('reads the agent a running lot was launched with', () => {
    // A lot runs every task under its own pin; the selection is not its answer.
    const state = statsOf({ lotActive: true, agentMode: 'chat' })
    expect(capAgentId(state, 'code')).toBe('chat')
    expect(contextOf(reply, capAgentId(state, 'code')).text).toBe('ctx 204.8k / 262.1k')
  })

  // The agent row names a model the catalogue no longer holds (deleted in the
  // Settings dialog): there is no window to state, so the badge says `ctx 204.8k`
  // alone. Falling back to another entry is the mistake being fixed here.
  it('states no cap for an agent whose model is gone', () => {
    const rows: AgentsPayload = {
      agents: [{ id: 'ghost', label: 'Ghost', modelId: 99, modelName: 'deleted-model' }],
    }
    const cap = contextWindowCap(CATALOGUE, rows.agents, 'ghost')
    const meter = contextMeter(reply, cap)
    expect(cap).toBe(null)
    expect(meter.text).toBe('ctx 204.8k')
    expect(meter.fill).toBe(null)
  })
})

describe('modelInView: the agent row is the pointer', () => {
  it('resolves the agent model by id, whatever its place in the list', () => {
    expect(modelInView(CATALOGUE, AGENTS[0] ?? null)?.id).toBe(11)
    expect(modelInView(CATALOGUE, AGENTS[1] ?? null)?.id).toBe(2)
  })

  it('answers null rather than a stranger for a model the catalogue lost', () => {
    expect(modelInView(CATALOGUE, { id: 'x', label: 'X', modelId: 99 })).toBe(null)
  })

  it('falls back to the first entry only when no agent is named at all', () => {
    // Nothing read yet, or a store with no row: there is no better answer, and
    // the composer refuses the send either way.
    expect(modelInView(CATALOGUE, null)?.id).toBe(11)
    expect(modelInView(CATALOGUE, AGENTS[2] ?? null)?.id).toBe(11)
  })

  it('answers null for an install with no model', () => {
    expect(modelInView([], AGENTS[0] ?? null)).toBe(null)
    expect(modelInView(undefined, AGENTS[0] ?? null)).toBe(null)
  })
})

// ---------------------------------------------------------------------------
// The clock and the wait.
//
// The session total **excludes** the seconds a turn spent waiting on a refused
// endpoint (a 40-minute provider outage must not read as a 40-minute session),
// while the turn's **own span keeps them** and states the waited part separately
// ("took 41 minutes" vs "took 1 minute and waited 40"). The token rate is in
// neither rule and must not move: a wait has no chunk arrival, so it enters no
// decode window.
//
// Asserted on the figures, not the pixels — the caption's look stays an e2e
// concern, exactly like the rest of the meters.
// ---------------------------------------------------------------------------

describe('the wait: excluded from the session total, kept in the turn span', () => {
  it('answers no span at all until a turn reports one', () => {
    const state = statsOf()
    expect(turnSpan(state)).toBe(null)
    expect(turnSpanText(state)).toBe('')
  })

  it('keeps the whole span and exposes the waited part separately', () => {
    const state = statsOf({
      messages: [measuredReply({ took: 2460, ttft: 30, decode: 25, waited: 2400 })],
    })
    expect(turnSpan(state)).toEqual({ span: 2460, waited: 2400 })
    expect(turnSpanText(state)).toBe('turn 41m · 40m waited')
    // The tooltip spells out which of the two figures excludes the wait, so the
    // pair cannot be read as the same number twice.
    expect(turnSpanTitle(state)).toContain('spent waiting')
    expect(turnSpanTitle(state)).toContain('excludes')
  })

  it('says nothing about waiting for a turn that waited nothing', () => {
    const state = statsOf({ messages: [measuredReply({ took: 8.2, waited: 0 })] })
    expect(turnSpan(state)).toEqual({ span: 8.2, waited: 0 })
    expect(turnSpanText(state)).toBe('turn 8s')
  })

  it('reads a payload with no waited figure as no wait', () => {
    // A turn that ended on `pause_ack` reported no wait, and an older server's
    // payload carries no such key: both read as 0 rather than as nothing.
    const reply = measuredReply({ took: 90 })
    expect(reply.waited).toBe(0)
    const state = statsOf({ messages: [reply] })
    expect(turnSpan(state)).toEqual({ span: 90, waited: 0 })
    expect(turnSpanText(state)).toBe('turn 1m 30s')
  })

  it('leaves the token rate untouched: the same tokens over the same decode', () => {
    // One turn waited 40 minutes of a 41-minute span, the other never waited;
    // both generated the same tokens in the same decode window, so both must
    // read the same t/s. The wait is a third category: it enters the turn's span
    // and the session clock's exclusion, and nothing else.
    const unwaited = statsOf({
      messages: [measuredReply({ tokens: 100, took: 5, ttft: 1, decode: 4 })],
    })
    const waited = statsOf({
      messages: [measuredReply({ tokens: 100, took: 2465, ttft: 1, decode: 4, waited: 2460 })],
    })

    expect(formatTokenRate(tokenRate(unwaited))).toBe('≈ 25.0 t/s')
    expect(formatTokenRate(tokenRate(waited))).toBe('≈ 25.0 t/s')
    expect(tokenRate(waited)?.value).toBe(tokenRate(unwaited)?.value)
  })

  it('formats a span tersely, since the clock beside it is already hh:mm:ss', () => {
    expect(formatSpan(0)).toBe('0s')
    expect(formatSpan(8.2)).toBe('8s')
    expect(formatSpan(59.6)).toBe('1m')
    expect(formatSpan(122)).toBe('2m 02s')
    expect(formatSpan(2400)).toBe('40m')
    expect(formatSpan(3840)).toBe('01h 04m')
    expect(formatSpan(86_400)).toBe('24h 00m')
  })
})

const SESSION_ID = '3f2a1c00-0000-4000-8000-000000000002'

// The other half of the rule: the carrying-over is driven by the chat store — a
// turn banks its span when it ends, and reset() is the only thing that zeroes the
// total. Asserted against a stubbed stream so the real start/finish path is the
// thing under test.
describe('the chat store keeps the session total across turns', () => {
  // A clock the case moves by hand: the turn opens at `fakeNow`, and the case
  // advances it while the stream is still held open, so each turn's span is exact
  // whatever else reads the clock in between.
  let fakeNow = 0

  function startClock(at: number): void {
    fakeNow = at
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow)
  }

  /**
   * One turn against a scripted stream, ending at `endsAt`.
   *
   * The stream is held open behind a gate so the clock can be moved *while the
   * turn is in flight*: the span the store banks is the wall clock between the
   * send and the close, and that is the figure under test.
   */
  async function turn(frames: string, endsAt: number): Promise<void> {
    const stream = gatedStream(frames, '')
    stubRoutes({ onChat: () => ({ ok: true, status: 200, body: stream.body }) as Response })
    const pending = useChatStore.getState().send({
      userMessages: [userTurn('ask')],
      agentMode: 'code',
    })
    // The turn opens once the tab's session is at hand, so the clock moves when
    // the turn is in flight rather than when the send was called.
    await opened()
    fakeNow = endsAt
    stream.release()
    await pending
  }

  /** The request is opened once the mint it waits on resolves. */
  async function opened(): Promise<void> {
    for (let hop = 0; hop < 5; hop += 1) await Promise.resolve()
  }

  beforeEach(async () => {
    resetChat()
    stubRoutes()
    // Minted once here, so a turn's span is never the mint's wait.
    await tabSessionId()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    resetChat()
  })

  it('banks a turn with no wait at all as exactly its span', async () => {
    // The shape before this feature, restated so the exclusion is proven to
    // change only the waited case: `waited: 0` banks the whole span.
    startClock(10_000)
    await turn(DONE, 11_500)
    expect(useChatStore.getState().session.spentMs).toBe(1500)
  })

  it('banks the span less the seconds the turn waited on the endpoint', async () => {
    // A 41-minute turn that spent 40 of them waiting on a refused endpoint
    // credits the conversation with 1 minute, not 41 — a provider outage is not
    // a session.
    const wait = frame('reconnecting', {
      attempt: 2,
      budget: 3,
      waitSeconds: 40,
      message: 'the model endpoint answered HTTP 502',
    })
    const done = frame('done', {
      tokens: 12,
      took: 2460.0,
      ttft: 0.4,
      decode: 1.1,
      waited: 2400.0,
      tokensEstimated: false,
      contextTokens: 120,
      contextEstimated: false,
    })
    startClock(10_000)
    await turn(`${token('late but fine')}${wait}${done}`, 2_470_000)

    const state = liveStats()
    expect(state.session.spentMs).toBe(60_000) // 2460s of span − 2400s of wait
    // The same turn's own figures keep the wait and say it separately, and the
    // clock's total is what excludes it.
    expect(turnSpan(state)).toEqual({ span: 2460, waited: 2400 })
    expect(turnSpanText(state)).toBe('turn 41m · 40m waited')
    expect(sessionElapsedMs(state, 99_000)).toBe(60_000)
    // The clock reads the excluded total, and the turn line beside it keeps the
    // whole span: the two readings that must never be conflated.
    expect(formatElapsed(sessionElapsedMs(state, 99_000))).toBe('00:01:00')
  })

  it('banks the whole span when the payload carries no waited key (older server)', async () => {
    // `waited` must read as 0 and not as `undefined`, or the bank would be NaN.
    // This frame is refused by the contract (the field is required), so the turn
    // ends at the body's end with no reported wait — and the bank is still the
    // raw span, never NaN.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    startClock(20_000)
    await turn('event: done\ndata: {"tokens":12,"took":1.5,"ttft":0.4,"decode":1.1}\n\n', 21_500)
    expect(useChatStore.getState().session.spentMs).toBe(1500)
    expect(logged).toHaveBeenCalled()
  })

  it('banks a paused turn its whole span too — no frame reported a wait for it', async () => {
    // `waited` rides on `done` only, and a paused turn ends on `pause_ack`
    // instead. So the bank is the span with `waited` read as 0: a decision, not
    // an oversight — the app cannot know what that turn waited, and inventing a
    // figure would be worse.
    startClock(30_000)
    await turn(`${token('interrupted mid-way')}${PAUSE_ACK}`, 33_000)
    const state = liveStats()
    expect(state.session.spentMs).toBe(3000)
    // The partial turn is kept in the conversation, and it reported no span.
    expect(state.messages.some((message) => message.role === 'assistant' && message.paused)).toBe(
      true,
    )
    expect(turnSpanText(state)).toBe('')
  })

  it('banks a stopped turn its whole span, since no frame told it what it waited', async () => {
    // A turn cut short before its `done` frame: the app cannot know what it
    // waited, so it banks the raw span — an honest figure rather than an invented
    // one. Nothing is subtracted from a number nobody reported.
    startClock(10_000)
    await turn(token('half an answer'), 14_000)
    const state = liveStats()
    expect(state.session.spentMs).toBe(4000)
    // No `done` frame means no reported span either, so the turn line stays out.
    expect(turnSpanText(state)).toBe('')
  })

  it('leaves the token rate exactly where a wait does not reach it', async () => {
    // The same generation figures, waited and unwaited: the badge reads the same
    // t/s, because `decode` never contains a wait and the wait changes no rate
    // arithmetic.
    const done = (extra: Record<string, unknown>) =>
      frame('done', {
        tokens: 100,
        took: 5,
        ttft: 1,
        decode: 4,
        waited: 0,
        tokensEstimated: false,
        contextTokens: 120,
        contextEstimated: false,
        ...extra,
      })

    startClock(10_000)
    await turn(done({}), 15_000)
    expect(formatTokenRate(bankedTokenRate(useChatStore.getState().messages))).toBe('≈ 25.0 t/s')

    fakeNow = 20_000
    await turn(`${token('x')}${done({ took: 2465, waited: 2460 })}`, 25_000)
    expect(formatTokenRate(bankedTokenRate(useChatStore.getState().messages))).toBe('≈ 25.0 t/s')
  })

  it('banks a failed turn once, even though the turn closes twice on that path', async () => {
    // A refused send closes in the error branch *and* again in `finally`; the
    // clock must not charge the same span twice.
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        if (String(url).startsWith('/api/session')) {
          return { ok: true, status: 200, json: async () => ({ id: SESSION_ID }) } as Response
        }
        // Held open, so the clock can move while the turn is in flight.
        await gate
        return {
          ok: false,
          status: 500,
          json: async () => ({ detail: 'server said no' }),
        } as Response
      }),
    )

    startClock(10_000)
    const first = useChatStore
      .getState()
      .send({ userMessages: [userTurn('doomed')], agentMode: 'code' })
    await opened()
    fakeNow = 11_000
    release()
    await first
    expect(useChatStore.getState().session.spentMs).toBe(1000)

    fakeNow = 12_000
    const second = useChatStore
      .getState()
      .send({ userMessages: [userTurn('also doomed')], agentMode: 'code' })
    await opened()
    fakeNow = 13_000
    await second
    expect(useChatStore.getState().session.spentMs).toBe(2000)
  })

  it('banks each finished turn, and only reset() clears the total', async () => {
    startClock(10_000)
    await turn(DONE, 11_500)
    expect(useChatStore.getState().session.startedAt).toBe(0) // the turn ended
    expect(useChatStore.getState().session.spentMs).toBe(1500)
    expect(formatTokenRate(tokenRate(liveStats()))).toBe('≈ 10.9 t/s')

    // The round's occupancy arrives on the `usage` frame, which is the one that
    // writes it to the reply the meters read (see the note in bugs.md: a `done`
    // frame's occupancy reaches only the turn state, not the transcript).
    const usage = frame('usage', {
      tokens: 12,
      decode: 1.1,
      contextTokens: 900,
      contextEstimated: false,
    })
    fakeNow = 20_000
    await turn(usage + DONE, 23_000)
    // The second turn did not start over: its 3s were added to the first's.
    expect(useChatStore.getState().session.spentMs).toBe(4500)
    expect(sessionElapsedMs(liveStats(), 99_000)).toBe(4500)
    expect(formatContextUsage(contextUsage(useChatStore.getState().messages, 8192))).toBe(
      'ctx 900 / 8.2k',
    )

    // Only the conversation being restarted zeroes the meters.
    useChatStore.getState().reset({ refetchHubs: false })
    expect(useChatStore.getState().session.spentMs).toBe(0)
    expect(useChatStore.getState().session.startedAt).toBe(0)
    expect(sessionElapsedMs(liveStats(), 99_000)).toBe(0)
    expect(formatTokenRate(tokenRate(liveStats()))).toBe('— t/s')
    expect(formatContextUsage(contextUsage(liveStats().messages, 8192))).toBe('— ctx')
  })

  it('a loaded session starts the meters over, since its timings are not in the file', async () => {
    // A conversation that already spent time, about to be replaced by a file.
    useChatStore.setState({
      session: { startedAt: 0, spentMs: 5000, agentMode: null },
      messages: [measuredReply()],
    })

    const loaded = applySession(
      {
        messages: [{ role: 'user', content: 'restored', images: [], reasoning: [] }],
        agentMode: null,
      },
      { agents: undefined, rows: AGENTS },
    )
    expect(loaded).toBe(true)

    // The restored turns carry no figures, so the meters read blank rather than
    // crediting them with the previous conversation's total.
    const state = liveStats()
    expect(state.session.spentMs).toBe(0)
    expect(state.session.startedAt).toBe(0)
    expect(sessionElapsedMs(state, 99_000)).toBe(0)
    expect(formatTokenRate(tokenRate(state))).toBe('— t/s')
    expect(formatContextUsage(contextUsage(state.messages, 8192))).toBe('— ctx')
  })
})

// The two counters, rendered: what they say when the conversation has reported
// nothing, and that the figures survive the end of the reply they measured. The
// cap is seeded into the two install reads the badge resolves it through — the
// same cache entries the bar reads, so the badge cannot be looking at a different
// catalogue than the running line beside it.
describe('the two counters, in the bar', () => {
  function seed(config: ConfigPayload, agents: AgentsPayload) {
    queryClient.setQueryData(queryKeys.config(), config)
    queryClient.setQueryData(queryKeys.agents(), agents)
  }

  beforeEach(() => {
    resetChat()
    queryClient.clear()
    useAgentsStore.setState({ current: 'chat' })
    seed({ models: CATALOGUE, store: { usable: true, sentence: null } }, { agents: AGENTS })
    useChatStore.setState({
      messages: [measuredReply({ contextTokens: 204800 })],
      session: { startedAt: 0, spentMs: 60_000, agentMode: null },
    })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
    resetChat()
  })

  function renderBadges() {
    render(
      <Providers>
        <StatBadges />
      </Providers>,
    )
  }

  it('states the speed and the occupancy the conversation measured', () => {
    renderBadges()
    expect(screen.getByTestId('session-rate')).toHaveTextContent('≈ 33.3 t/s')
    expect(screen.getByTestId('session-context')).toHaveTextContent('ctx 204.8k / 262.1k')
  })

  it('reads blank for a conversation that reported nothing', () => {
    useChatStore.setState({ messages: [] })
    renderBadges()
    expect(screen.getByTestId('session-rate')).toHaveTextContent('— t/s')
    expect(screen.getByTestId('session-context')).toHaveTextContent('— ctx')
  })

  it('names each figure it shows, and explains it in a tooltip', async () => {
    renderBadges()
    const context = screen.getByTestId('session-context')
    expect(context).toHaveAccessibleName('ctx 204.8k / 262.1k')

    await userEvent.hover(context)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('78% of the window used.')
  })
})

// The gauge is a meter: it states its level, and an unknown cap leaves it empty
// rather than inventing a fill.
describe('the gauge', () => {
  afterEach(cleanup)

  it('is a meter naming its value and its cap', () => {
    render(<GaugeBar value={3} max={25} label="tool loop" />)
    const meter = screen.getByRole('meter', { name: 'tool loop' })
    expect(meter).toHaveAttribute('aria-valuenow', '3')
    expect(meter).toHaveAttribute('aria-valuemax', '25')
    expect(meter).toHaveTextContent('3/25')
  })

  it('states no cap as an empty meter and a dash', () => {
    render(<GaugeBar value={4} max={0} label="tool loop" />)
    const meter = screen.getByRole('meter', { name: 'tool loop' })
    expect(meter).not.toHaveAttribute('aria-valuemax')
    expect(meter).toHaveTextContent('—')
  })
})

// The meters are mounted by the shell, not by the screen they describe: a
// conversation keeps running while the Editor is what the user is looking at, and
// the clock has to stay readable there. That is only true because the readings
// come from the chat store and never from a visible view (invariant 8), and
// because the bar that carries them is always in the DOM.
describe('the meters live in the bar, not in the screen they describe', () => {
  beforeEach(() => {
    resetChat()
    queryClient.clear()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => ({ ok: false, status: 404, json: async () => ({ detail: 'no' }) }) as Response,
      ),
    )
    useSessionStore.setState({ activeView: 'workbench' })
    useWorkspaceStore.setState({
      workspace: '/srv/app',
      field: '/srv/app',
      loading: false,
      saving: false,
      error: null,
      policyNote: null,
      poolRefusal: null,
      toolsRestarting: false,
    })
    // A turn open since five seconds ago: the digits have something to count.
    useChatStore.setState({
      phase: 'answering',
      session: { startedAt: Date.now() - 5000, spentMs: 0, agentMode: null },
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    queryClient.clear()
    resetChat()
  })

  it('is in the bar, and keeps counting while the Editor is the visible screen', async () => {
    vi.useFakeTimers()
    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(screen.getByTestId('session-clock')).toHaveTextContent('00:00:05')
    expect(screen.getByTestId('session-rate')).toHaveTextContent('— t/s')
    expect(screen.getByTestId('session-context')).toHaveTextContent('— ctx')

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByTestId('session-clock')).toHaveTextContent('00:00:06')

    await act(async () => {
      useSessionStore.getState().setActiveView('editor')
    })

    // Hidden screen, live meters: the WorkBench is out of sight and the
    // conversation it holds is still being measured.
    expect(screen.getByTestId('workbench-view')).not.toBeVisible()
    expect(screen.getByTestId('session-clock')).toBeVisible()
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByTestId('session-clock')).toHaveTextContent('00:00:07')
  })
})

// The clock renders **its digits alone**: the turn-span caption that used to sit
// under them made the actions row taller than the app bar, so it is gone from the
// bar. The figures behind it are still the derivation's answer and still asserted
// above — this suite only guards that the bar draws the digits, draws nothing
// else, and says where the exclusion lives.
describe('the app bar clock renders the digits alone', () => {
  afterEach(cleanup)

  function clock(): HTMLElement {
    return screen.getByTestId('session-clock')
  }

  it('renders no caption while no turn has reported a span', () => {
    resetChat()
    render(
      <Providers>
        <SessionClock />
      </Providers>,
    )
    expect(clock().textContent).toBe('00:00:00')
    expect(screen.queryByText(/waited/)).toBeNull()
    expect(clock().getAttribute('aria-label')).toBe(
      'Total time this conversation has spent (no reply running)',
    )
  })

  it('still renders no caption once a turn has reported a span', async () => {
    resetChat()
    useChatStore.setState({
      messages: [measuredReply({ took: 2460, ttft: 30, decode: 25, waited: 2400 })],
      // That 2460s turn banked 60s of it: the wait is what the total left out.
      session: { startedAt: 0, spentMs: 60_000, agentMode: null },
    })
    render(
      <Providers>
        <SessionClock />
      </Providers>,
    )
    expect(clock().textContent).toBe('00:01:00')
    expect(screen.queryByText(/waited/)).toBeNull()

    // The tooltip is the one place the bar states the exclusion.
    await userEvent.hover(clock())
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'It excludes the time a turn spent waiting on the model endpoint.',
    )
  })
})
