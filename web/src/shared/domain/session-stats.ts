// The session meters: one elapsed clock, two counters (token rate, context
// occupancy) and one caption stating the last turn's own span.
//
// The app can only ever have one session at a time — the WorkBench reply or a
// batch turn, and a lot owns the conversation across the gap between its turns —
// so the bar shows a single clock and a single pair of counters.
//
// **The figures outlive the reply they describe.** A session continues as long as
// the conversation does, so every reading here comes off the conversation's
// carried-over values (the clock's `spentMs`, the last measured reply, the newest
// occupancy figure) rather than blanking when an answer lands; only Restart —
// the chat store's `reset()` — clears them. `running` stays "an inference is in
// flight right now" and drives the clock's emphasis and its label, never whether
// a figure is shown.
//
// "Is anything running at all" is the shared `inferenceRunning` predicate, which
// the tab glyph, the chime and the bar's pill read too, so no two surfaces can
// disagree about a session.
//
// These are pure functions over the state they are handed: no store import, no
// rendering, no ticking. The component that displays a figure owns the clock that
// drives it.
//
// Three figures come off the wire and are never re-derived here: `took` is the
// turn's whole span **including** the endpoint waits and `waited` is the waiting
// part (the two are read together, never netted against each other), `decode` is
// the tok/s denominator, and `contextTokens` is the final round's occupancy.

import type { AssistantMessage, ChatMessage } from './chat-message'
import { inferenceRunning, phaseInFlight, type ChatPhase } from './inference-state'
import { liveTokenRate } from '../stream/turn-writer'

/** The clock half of the conversation, as the chat store holds it. */
export interface SessionClockState {
  startedAt: number
  spentMs: number
  /** The agent **this** turn was sent as, recorded when the request opened. */
  agentMode: string | null
}

/**
 * The turn half — everything but the transcript. The clock reads this and nothing
 * more, so a published token costs it no re-render.
 */
export interface SessionActivityState {
  phase: ChatPhase
  /** A batch lot owns the conversation: the phase rests between two task turns. */
  lotActive: boolean
  session: SessionClockState
}

/** The state the meters are derived from — a selector, not the store. */
export interface SessionStatsState extends SessionActivityState {
  messages: readonly ChatMessage[]
}

/** Which session the meters describe right now, or null when nothing generates. */
export type SessionSource = 'chat' | null

/** A reply's speed, and whether it is a client-side estimate rather than a count. */
export interface TokenRate {
  value: number
  estimated: boolean
}

/** A turn's own span, in seconds, and the part of it spent waiting. */
export interface TurnSpan {
  span: number
  waited: number
}

/** The newest occupancy figure the conversation reported, and its cap. */
export interface ContextUsage {
  tokens: number
  estimated: boolean
  cap: number | null
}

/** A meter's tone, named by what it says, never by a colour. */
export type MeterBand = 'quiet' | 'ok' | 'warning' | 'critical'

// -- which session, and whether it runs ---------------------------------------

/**
 * A batch lot counts as 'chat': its turns stream through the chat store, and the
 * lot keeps this true across the gap between two task turns, where the chat phase
 * is briefly back to 'idle'. Emphasis and labelling only — the figures below keep
 * describing the conversation's finished turns, because the conversation is still
 * the one they measured.
 */
export function sessionSource({
  phase,
  lotActive,
}: {
  phase: ChatPhase
  lotActive: boolean
}): SessionSource {
  return inferenceRunning({ chat: { phase }, batch: { active: lotActive } }) ? 'chat' : null
}

export function sessionRunning(state: SessionActivityState): boolean {
  return sessionSource(state) !== null
}

/**
 * Which agent's model the context cap is read off — the same question the brand's
 * `Running <model> on <server>` line answers, and answered the same way: the
 * agent the turn in flight was **sent** as, not the composer's current selection.
 * A lot runs every task under its own pin, which is the agent each of its turns
 * carries. With nothing running, the answer is the selection, because that is the
 * model the next turn will land on.
 */
export function capAgentId(state: SessionActivityState, selected: string | null): string | null {
  if (state.lotActive || phaseInFlight(state.phase)) return state.session.agentMode
  return selected
}

// -- the clock ----------------------------------------------------------------

/**
 * Elapsed milliseconds of the conversation at instant `now`: every reply already
 * banked in `spentMs`, plus the open one counted from `startedAt` — thinking and
 * every tool round included, but **not the seconds a turn spent waiting on a
 * refused endpoint**: the store banks `span − waited` rather than the raw span,
 * because a wait is neither inference nor thinking and a 40-minute provider
 * outage must not read as a 40-minute session. The open turn counts wall time
 * until it banks, since the wait it will spend is not known yet.
 *
 * `startedAt` is itself the "a turn is open" marker, so asking `running` as well
 * would drop the digits for the instant between a `pause_ack` and the stream
 * closing.
 */
export function sessionElapsedMs(state: SessionActivityState, now: number): number {
  const spent = Math.max(state.session.spentMs, 0)
  if (state.session.startedAt > 0) {
    return spent + Math.max(now - state.session.startedAt, 0)
  }
  return spent
}

/** The clock's running total: `hh:mm:ss`, wide on purpose. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60]
  return parts.map((n) => String(n).padStart(2, '0')).join(':')
}

// -- the turn span ------------------------------------------------------------

/**
 * The newest reply that reported a span (`took`, off its `done` frame). It holds
 * between turns and is cleared by reset() with the rest. A turn still streaming
 * but past its `done` frame counts too, so the figure does not flicker back to
 * the previous turn while the stream closes. A turn that never got a `done` frame
 * (Stop, an abort, a dropped connection) reported no span, so it is skipped
 * rather than invented.
 */
function lastMeasuredSpan(messages: readonly ChatMessage[]): AssistantMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message?.role === 'assistant' && message.took > 0) return message
  }
  return null
}

/**
 * `{ span, waited }` in seconds, `waited` always a number: a payload from an older
 * server, or a paused turn whose `pause_ack` carries no `waited`, reads as no
 * wait. `span` is the **whole request, waiting included** — the figure that
 * answers "this turn took 41 minutes" — and `waited` is what separates it from
 * "took 1 minute and waited 40".
 */
export function turnSpan(state: SessionStatsState): TurnSpan | null {
  const message = lastMeasuredSpan(state.messages)
  if (!message) return null
  return { span: message.took, waited: message.waited }
}

/**
 * Terse wall-clock shape for a turn's figures: `8s`, `2m 02s`, `40m`, `01h 04m`.
 * The clock's own format is `hh:mm:ss`, right for a running total and too wide for
 * a figure beside it. Each unit is stated once and a zero unit left out, so a
 * 40-minute wait reads `40m` rather than `40m 00s`; the stated parts are padded,
 * the way the clock's digits are.
 */
export function formatSpan(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total}s`
  const mins = Math.floor(total / 60)
  const secs = String(total % 60).padStart(2, '0')
  if (mins < 60) return total % 60 ? `${mins}m ${secs}s` : `${mins}m`
  // Past an hour the minutes are always stated: dropping a zero minute unit there
  // would lose a real figure (`1h 04m` must not read as `1h`).
  const hours = String(Math.floor(mins / 60)).padStart(2, '0')
  return `${hours}h ${String(mins % 60).padStart(2, '0')}m`
}

/**
 * The pair as one short line: `turn 41m · 40m waited`. The wait segment appears
 * only when the turn actually waited, and the whole caption is absent when no turn
 * has reported a span.
 */
export function turnSpanText(state: SessionStatsState): string {
  const turn = turnSpan(state)
  if (!turn) return ''
  const head = `turn ${formatSpan(turn.span)}`
  return turn.waited > 0 ? `${head} · ${formatSpan(turn.waited)} waited` : head
}

/**
 * The tooltip that keeps the pair readable: the clock above excludes the waiting,
 * this figure keeps it, and the two must not be read as the same number twice.
 */
export function turnSpanTitle(state: SessionStatsState): string {
  return turnSpan(state)
    ? 'The last WorkBench turn: its whole span — endpoint waits, thinking and every tool round included — and the part of it spent waiting on a refused endpoint. The clock above excludes that waiting; this figure keeps it.'
    : 'No turn has reported its span yet.'
}

// -- the token rate -----------------------------------------------------------

/**
 * tokens / decode window. The server-side `decode` (cumulative generation seconds
 * across all tool rounds, with tool execution and the re-prefill gaps excluded) is
 * the denominator; `took - ttft` only backs up payloads without it — old servers,
 * which ran no tool rounds, so there the window is exact. `waited` is in none of
 * it: a wait has no chunk arrival and enters neither the decode window nor the
 * estimate, so the rate is the same figure waited or not.
 */
function exactRate(message: AssistantMessage): number | null {
  const secs = message.decode > 0 ? message.decode : message.took - message.ttft
  return secs > 0 ? message.tokens / secs : null
}

/** The last assistant reply that finished with usable figures. */
function lastMeasuredReply(messages: readonly ChatMessage[]): AssistantMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (
      message?.role === 'assistant' &&
      !message.streaming &&
      message.tokens > 0 &&
      exactRate(message) !== null
    ) {
      return message
    }
  }
  return null
}

/**
 * The rate the badge rests on between two turns of a conversation: the last
 * measured reply, so the badge keeps reporting the conversation's speed until the
 * conversation itself is reset.
 */
export function bankedTokenRate(messages: readonly ChatMessage[]): TokenRate | null {
  const finished = lastMeasuredReply(messages)
  if (!finished) return null
  const value = exactRate(finished)
  if (value === null) return null
  return { value, estimated: finished.tokensEstimated }
}

/**
 * The conversation's speed. The reply in flight always wins (its live figure beats
 * a banked one): `done` may already have arrived while the stream is still
 * closing, which is exact, and while it is still generating the live rate covers
 * the reasoning phase as well as the answer, so the badge ticks while the model
 * thinks instead of freezing on the previous reply's figure.
 */
export function tokenRate(state: SessionStatsState): TokenRate | null {
  for (const message of state.messages) {
    if (message.role !== 'assistant' || !message.streaming) continue
    if (message.tokens > 0) {
      const value = exactRate(message)
      if (value !== null) return { value, estimated: message.tokensEstimated }
    }
    const live = liveTokenRate(message)
    if (live) return live
  }
  return bankedTokenRate(state.messages)
}

/**
 * The speed always carries its approximation marker: the figure is a rate over a
 * measured window and is rounded to one decimal, whether the token count behind it
 * came from the server or from the client-side estimate.
 */
export function formatTokenRate(rate: TokenRate | null): string {
  if (!rate) return '— t/s'
  return `≈ ${rate.value.toFixed(1)} t/s`
}

// -- context occupancy --------------------------------------------------------

/**
 * Context-window occupancy: the LAST round's prompt + completion (exactly what the
 * server slots into its window — template, tool schemas and thinking-round history
 * included), never summed across rounds or turns. Fed by `done`, refreshed between
 * tool rounds by `usage`. It is read from the newest reply that reported one, so it
 * survives the end of the turn — the window keeps holding that conversation until
 * the conversation is reset.
 */
export function contextUsage(
  messages: readonly ChatMessage[],
  cap: number | null,
): ContextUsage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message?.role === 'assistant' && message.contextTokens > 0) {
      return { tokens: message.contextTokens, estimated: message.contextEstimated, cap }
    }
  }
  return null
}

/** The window's fill, or null when there is no occupancy or no cap to fill. */
export function contextFill(usage: ContextUsage | null): number | null {
  if (!usage) return null
  return usage.cap ? usage.tokens / usage.cap : null
}

/** `4k`, `8.2k`, `204.8k` — the cap and the occupancy are stated the same way. */
export function formatTokenCount(tokens: number): string {
  return tokens >= 1000 ? `${(tokens / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${tokens}`
}

export function formatContextUsage(usage: ContextUsage | null): string {
  if (!usage) return '— ctx'
  const head = `${usage.estimated ? '≈ ' : ''}ctx ${formatTokenCount(usage.tokens)}`
  return usage.cap ? `${head} / ${formatTokenCount(usage.cap)}` : head
}

/**
 * How full a meter is, as a band rather than a colour: the badge and the gauge
 * both answer with it, so the two cannot disagree about where the edge of the
 * window is. A band is then resolved to a theme role by whoever paints it.
 */
export function levelBand(fill: number | null): MeterBand {
  if (fill === null) return 'quiet'
  if (fill >= 0.9) return 'critical'
  if (fill >= 0.7) return 'warning'
  return 'ok'
}

/** The occupancy band: a figure with no cap to fill is not a warning either. */
export function occupancyBand(fill: number | null, usage: ContextUsage | null): MeterBand {
  if (fill === null) return usage ? 'ok' : 'quiet'
  return levelBand(fill)
}

/** The share of the window in use, spelled for a tooltip: `<1%`, `78%`. */
export function formatFillPercent(fill: number): string {
  return fill > 0 && fill < 0.01 ? '<1%' : `${Math.round(fill * 100)}%`
}

// -- what the meters say about themselves -------------------------------------

export const RATE_TITLE =
  'Generation speed of the last measured WorkBench reply (decode time only — tool execution excluded). Kept until the conversation is restarted.'

const CONTEXT_TITLE_HEAD =
  'Tokens in the model context window (last round: prompt + generation, tool schemas included). Kept until the conversation is restarted.'

/** The occupancy tooltip: the head sentence, then the share in use when there is one. */
export function contextTitle(fill: number | null): string {
  if (fill === null) return CONTEXT_TITLE_HEAD
  return `${CONTEXT_TITLE_HEAD} ${formatFillPercent(fill)} of the window used.`
}

/** Everything the occupancy meter states: the figure, its band, its caption. */
export interface ContextMeter {
  usage: ContextUsage | null
  fill: number | null
  band: MeterBand
  text: string
  title: string
}

export function contextMeter(messages: readonly ChatMessage[], cap: number | null): ContextMeter {
  const usage = contextUsage(messages, cap)
  const fill = contextFill(usage)
  return {
    usage,
    fill,
    band: occupancyBand(fill, usage),
    text: formatContextUsage(usage),
    title: contextTitle(fill),
  }
}

/** The clock's name: running or resting, because the same digits answer two questions. */
export function clockLabel(running: boolean): string {
  return running
    ? 'Elapsed time of the WorkBench session'
    : 'Total time this conversation has spent (no reply running)'
}

export function clockTitle(running: boolean): string {
  const head = running
    ? '— the app has one session at a time.'
    : '— restart the conversation to start it over.'
  return `${clockLabel(running)} ${head} It excludes the time a turn spent waiting on the model endpoint.`
}
