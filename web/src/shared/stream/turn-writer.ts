// Applying one frame to the reply it belongs to.
//
// The store owns the transcript and the published state; this is the pure half
// that answers "what does this frame do to the reply, and what does it ask the
// store to say?". Keeping it apart is what lets the frame semantics be exercised
// on plain objects, and what keeps the store's own file about the turn's
// lifecycle rather than about the arithmetic.
//
// The reply it writes is a **working copy**: mutable on purpose, because a burst
// of frames must not allocate a message each, and the store publishes an
// immutable snapshot of it when it flushes. Nothing outside this module holds
// that copy.
//
// Three figures come straight off the wire and must not be re-derived here:
// `took` includes the waits and `waited` is the waiting part (never subtract one
// from the other), `decode` is cumulative across tool rounds and is the tok/s
// denominator, and `contextTokens` is the final round's occupancy, not a sum.
//
// The dispatch itself is `shared/stream/frames.ts`'s: its handler map is a mapped
// type over the union's event names and its `default` branch is a line TypeScript
// can only reach if a frame has no case, so a frame added to the contract without
// a handler here is a compile error.

import type { ChatPhase } from '../domain/inference-state'
import {
  generatedChars,
  measuredSeconds,
  type AssistantMessage,
  type InteractionEntry,
  type ToolCallEntry,
} from '../domain/chat-message'
import { tr } from '../i18n'
import { TOOL_LINE_MARKER } from '../render/markdown'
import type { ReasoningBuffer, TimelineBlock } from './reasoning-buffer'
import { dispatchFrame, type FrameHandlers, type ServerFrame } from './frames'

/** The wait's status-line content: the four fields of the frame that announced it. */
export interface EndpointWait {
  attempt: number
  budget: number
  waitSeconds: number
  /** The endpoint's own sentence, stored as it arrived: the UI quotes it. */
  message: string
}

/** What a frame asks the store to change about the turn, beyond the message. */
export interface TurnEffects {
  phase?: ChatPhase
  /** A wait began. */
  wait?: EndpointWait
  /** The wait's line goes: an arrival proved the endpoint answered again. */
  waitOver?: boolean
  /** The one error line above the composer, verbatim from the server. */
  error?: string
  /** The reply's own terminal figures, for the turn's caption. */
  turn?: {
    took: number
    ttft: number
    decode: number
    waited: number
    tokens: number
    tokensEstimated: boolean
    contextTokens?: number
    contextEstimated?: boolean
  }
  /** The empty bubble the turn opened has nothing to keep. */
  dropEmptyTurn?: boolean
}

/** Client-side mirror of the backend's estimate heuristic (~4 chars/token). */
export function estimateTokens(charCount: number): number {
  return Math.ceil(Math.max(charCount, 0) / 4)
}

/** Generated text produced AFTER the last `usage` baseline. */
export function estimateGeneratedTail(message: AssistantMessage): number {
  return estimateTokens(generatedChars(message) - (message.usageGeneratedChars || 0))
}

/**
 * Live tok/s of a streaming reply, as `{ value, estimated }` or null.
 *
 * Preferred basis: the server's exact cumulative figures from the last `usage`
 * frame (completion tokens over summed decode seconds), extended by what arrived
 * since — those tokens char-estimated (flagging the result) over the
 * client-measured windows, so the tool loop's dead time stays out of the rate.
 * With no `usage` frame the whole reply is measured client-side.
 */
export function liveTokenRate(
  message: AssistantMessage | undefined,
): { value: number; estimated: boolean } | null {
  if (!message) return null
  const seconds = measuredSeconds(message)
  if (message.usageTokens > 0 && message.usageDecode > 0) {
    const tail = estimateGeneratedTail(message)
    const tailSeconds = Math.max(seconds - (message.usageGeneratedSeconds || 0), 0)
    const secs = message.usageDecode + tailSeconds
    if (secs <= 0) return null
    return { value: (message.usageTokens + tail) / secs, estimated: tail > 0 }
  }
  const tokens = estimateTokens(generatedChars(message))
  if (seconds <= 0 || tokens <= 0) return null
  return { value: tokens / seconds, estimated: true }
}

/**
 * The one line a wait says about itself:
 *
 *   Reconnecting 2/3 — the model endpoint answered HTTP 502 · retrying in 10s
 *
 * A plain function rather than template logic, so the strip can be held to its
 * shape. The label is the catalogue's and the only place that word survives; the
 * sentence between the separators is the endpoint's own, passed through verbatim.
 * A missing figure reads 0 rather than hiding the segment, because the label is
 * what tells the user the app is not stuck.
 */
export function endpointWaitLine(wait: EndpointWait | null | undefined): string {
  if (!wait) return ''
  const attempt = Number.isFinite(wait.attempt) ? wait.attempt : 0
  const budget = Number.isFinite(wait.budget) ? wait.budget : 0
  const seconds = Number.isFinite(wait.waitSeconds) ? wait.waitSeconds : 0
  const sentence = typeof wait.message === 'string' ? wait.message : ''
  return tr('workbench.status.state.waitLine', { attempt, budget, message: sentence, seconds })
}

// -- the writer --------------------------------------------------------------

export interface TurnWriter {
  /** The reply being written. The store snapshots it; nothing else mutates it. */
  readonly assistant: AssistantMessage
  /** One frame, applied to the working copy. */
  write: (frame: ServerFrame) => TurnEffects
  /** True when a frame changed the reply since the store last asked. */
  readonly dirty: boolean
  /** Clears the dirty flag, once the store has published the reply. */
  acknowledge: () => void
  /** Closes the turn's measurement window and freezes the reply. */
  close: () => void
}

/**
 * A writer over one reply.
 *
 * `readPhase` is a getter rather than a field: the guards on the `token` and
 * `reasoning` handlers ask what phase the turn is in *now*, and the store owns
 * that answer.
 */
export function createTurnWriter(
  assistant: AssistantMessage,
  reasoningBuffer: ReasoningBuffer,
  readPhase: () => ChatPhase,
): TurnWriter {
  let dirty = false
  let effects: TurnEffects = {}

  /**
   * Opens or extends the generation window. Every generated chunk does it —
   * thinking is generated too, so a reasoning phase counts to both the numerator
   * and the tok/s denominator, keeping the speed badge ticking instead of freezing
   * it on the previous reply.
   */
  function noteGenerated(): void {
    const now = Date.now()
    assistant.windowStartAt = assistant.windowStartAt || now
    assistant.lastTokenAt = now
  }

  /** Closes the open window so what follows it stays out of the measured seconds. */
  function closeGenerationWindow(): void {
    if (!assistant.windowStartAt) return
    assistant.generatedSeconds +=
      Math.max((assistant.lastTokenAt || 0) - assistant.windowStartAt, 0) / 1000
    assistant.windowStartAt = 0
  }

  function ask(next: TurnEffects): void {
    effects = { ...effects, ...next }
  }

  /**
   * May this arrival say "the model is thinking"? Never once answer text started
   * — a thinking chunk that lands after it belongs to a round already answering.
   * `reconnecting` is in the set because the wait is over the moment an arrival
   * lands, and the two tool phases are in it because the round that follows a
   * tool result is free to think again.
   */
  function mayReadAsReasoning(phase: ChatPhase): boolean {
    return (
      phase === 'waiting' ||
      phase === 'reasoning' ||
      phase === 'reconnecting' ||
      phase === 'tool_call' ||
      phase === 'tool_result'
    )
  }

  const handlers: FrameHandlers = {
    token: (frame) => {
      // A token is the replayed round answering: the wait is over, so its line
      // goes — it was a status line, never content.
      const phase = readPhase()
      // Tool-loop continuation: the first token after a tool result opens a fresh
      // line prefixed with the tool sentinel, so each post-tool round starts on
      // its own line instead of running onto the previous one. Consumed once per
      // tool round.
      if (assistant.pendingStreamQuote) {
        assistant.pendingStreamQuote = false
        assistant.raw += assistant.raw ? `\n\n${TOOL_LINE_MARKER}` : TOOL_LINE_MARKER
      }
      assistant.raw += frame.text
      noteGenerated()
      dirty = true
      ask({
        waitOver: true,
        ...(phase === 'answering' ? {} : { phase: 'answering' as const }),
      })
    },

    reasoning: () => {
      // The replayed round is thinking: the wait ended with this frame, and a line
      // still reading `Reconnecting` would say the opposite of what is happening.
      const phase = readPhase()
      ask({ waitOver: true, ...(mayReadAsReasoning(phase) ? { phase: 'reasoning' as const } : {}) })
    },

    reasoning_delta: (frame) => {
      // Streamed thinking is an arrival too: the endpoint answered again, so this
      // round is no longer a wait. The backend flags thinking with a single
      // `reasoning` marker per turn, so the deltas are what keep a later round's
      // thinking readable.
      if (frame.text) {
        // The buffer defers only the DRAWING. The counters stay synchronous,
        // because a `usage` frame snapshots its baseline out of them and
        // deferring would count the buffered tail a second time.
        reasoningBuffer.append(assistant.blocks as TimelineBlock[], frame.text)
        assistant.reasoningChars += frame.text.length
        noteGenerated()
        dirty = true
        const phase = readPhase()
        ask({
          waitOver: true,
          ...(mayReadAsReasoning(phase) ? { phase: 'reasoning' as const } : {}),
        })
        return
      }
      ask({ waitOver: true })
    },

    tool_call: (frame) => {
      // A call the replayed round submitted: it answered, so the wait's line is
      // stale from this frame on.
      const entry: ToolCallEntry = {
        id: frame.id || `${frame.tool}-${assistant.tools.length}`,
        tool: frame.tool || 'tool',
        server: frame.server ?? '',
        preview: frame.argsPreview ?? '',
        args: frame.args ?? '',
        // A call the model wrote as text instead of submitting it: the panel
        // paints it as a bad tool call.
        bad: frame.bad === true,
        state: 'running',
      }
      // The round's generation is over: close the client-side window so the tool
      // execution (which can take tens of seconds) never enters the live tok/s
      // denominator.
      closeGenerationWindow()
      // Draw buffered thinking before the badge: a delta still in the buffer
      // arrived before this call, so it must keep its earlier slot in the
      // timeline. One flush per tool round, not per chunk.
      reasoningBuffer.flush()
      // The block carries that same object, so a later result flip re-renders the
      // badge in place.
      assistant.tools.push(entry)
      assistant.blocks.push({ kind: 'tool', tool: entry })
      // Server-authoritative tool-loop position, for the iteration gauge.
      if (frame.iteration) assistant.mcpIteration = frame.iteration
      if (frame.maxIterations) assistant.mcpMax = frame.maxIterations
      dirty = true
      // The round stopped generating and its call is submitted: from here to the
      // result the turn is neither thinking nor answering, it is waiting on a
      // connector.
      ask({ waitOver: true, phase: 'tool_call' as const })
    },

    interaction: (frame) => {
      // A question the round asked: it joins the reply after the call's own badge,
      // in the order the calls happened. Nothing goes into `raw` — a question is
      // tool traffic, so it stays off the clipboard and out of a re-posted thread.
      const entry: InteractionEntry = {
        id: frame.id,
        question: frame.question,
        options: [...frame.options],
        state: 'pending',
        // Where the panel sits: the text as it stands right now, so the answer a
        // later round writes lands below it. Never recomputed after this.
        position: assistant.raw.length,
      }
      assistant.interactions.push(entry)
      dirty = true
      // The round is not waiting on a connector any more, it is waiting on a person.
      ask({ phase: 'awaiting_user' as const })
    },

    tool_result: (frame) => {
      const tool = assistant.tools.find((item) => item.id === frame.id)
      if (tool) {
        tool.state = frame.ok ? 'ok' : 'error'
        tool.resultPreview = frame.preview ?? ''
        // Only a whole result replaces the preview: the end-of-turn fallback must
        // not wipe what the badge already holds.
        if (frame.result !== undefined) tool.result = frame.result
      }
      // Arm the tool-icon line prefix (see the token handler).
      assistant.pendingStreamQuote = true
      dirty = true
      // The answer that follows this result is the next round's, so the badge keeps
      // saying what just landed until that round's first frame moves it.
      ask({ phase: 'tool_result' as const })
    },

    usage: (frame) => {
      // Cumulative completion tokens (tool-call arguments included) and decode
      // seconds, arriving as soon as a round stopped generating: this keeps the
      // side-panel badges live while the tool loop is still running.
      //
      // The window closes before the baseline is snapshotted, so both match the
      // server's exact figures: only what arrives after this frame is added by
      // later estimates, never double-counted and never missed.
      closeGenerationWindow()
      assistant.usageTokens = frame.tokens || assistant.usageTokens
      assistant.usageDecode = frame.decode || assistant.usageDecode
      assistant.usageGeneratedChars = generatedChars(assistant)
      assistant.usageGeneratedSeconds = measuredSeconds(assistant)
      // Occupancy of the round that just ended: refreshed between rounds, right
      // when generation stops. It never accumulates.
      if (frame.contextTokens > 0) {
        assistant.contextTokens = frame.contextTokens
        assistant.contextEstimated = frame.contextEstimated
      }
      dirty = true
      ask({})
    },

    done: (frame) => {
      // Terminal frame: whatever it carries, no wait is in progress any more, so
      // the wait's line goes with it.
      assistant.tokens = frame.tokens ?? 0
      assistant.took = frame.took ?? 0
      assistant.ttft = frame.ttft ?? 0
      // Cumulative decode seconds across all tool rounds: the accurate tok/s
      // denominator once tools ran.
      assistant.decode = frame.decode ?? 0
      // Seconds this turn waited on a refused endpoint, over every round's waits.
      // The banked session span subtracts them; the turn's own span keeps them,
      // which is why that separate figure exists.
      assistant.waited = frame.waited ?? 0
      assistant.tokensEstimated = !!frame.tokensEstimated
      // Context occupancy of the FINAL round, to compare against the server
      // window: it never accumulates across rounds.
      const occupancy =
        frame.contextTokens > 0
          ? { contextTokens: frame.contextTokens, contextEstimated: frame.contextEstimated }
          : {}
      dirty = true
      ask({
        waitOver: true,
        turn: {
          took: assistant.took,
          ttft: assistant.ttft,
          decode: assistant.decode,
          waited: assistant.waited,
          tokens: assistant.tokens,
          tokensEstimated: assistant.tokensEstimated,
          ...occupancy,
        },
      })
    },

    pause_ack: () => {
      // A late ack (the reply had already terminated on `done`/`error`, or Restart
      // wiped the conversation while the pause was in flight): the turn is closed,
      // so this frame must not re-open it.
      if (!assistant.streaming) {
        ask({})
        return
      }
      // Terminal frame of a user-interrupted reply. Its exact figures arrived as
      // the `usage` frame just before it, so all that is left is the measurement
      // bookkeeping: freeze the window, flag the fragment, reopen the composer.
      closeGenerationWindow()
      // That `usage` frame holds the cumulative exact figures for everything
      // generated, so they become the message's final numbers: the char-based
      // fallback would otherwise flag a server-reported count as estimated, and
      // the tok/s badge needs `decode` to stay exact.
      if (assistant.usageTokens > 0) {
        assistant.tokens = assistant.usageTokens
        assistant.tokensEstimated = false
        if (assistant.usageDecode > 0) assistant.decode = assistant.usageDecode
      }
      assistant.paused = true
      dirty = true
      // Paused before anything was generated (still prefilling): an empty turn
      // would sit in the thread and be re-posted, so it goes.
      ask({
        waitOver: true,
        phase: 'idle',
        ...(assistant.raw ? {} : { dropEmptyTurn: true }),
      })
    },

    reconnecting: (frame) => {
      // The endpoint refused this round and the worker is waiting before it
      // re-sends: a **progress** frame, not a terminal one, so the turn still
      // closes on exactly one of `done` / `error` / `pause_ack` (plus the store's
      // fallback for an ending that reaches none).
      //
      // Unlike the `reasoning` handler, this one deliberately *can* leave
      // `answering`: a wait after a tool round follows an `answering` phase, so a
      // phase that could not leave it would never show. A refused round genuinely
      // is not answering any more — the failure landed before a byte of the reply
      // existed, which is what makes the replay a replay — and the next round's
      // first token opens `answering` again.
      //
      // The frame's four fields become the composer strip's status line. The
      // endpoint's sentence is stored as it arrived — the UI quotes it and never
      // re-words it — and nothing is written to the thread: a status line, not
      // content.
      ask({
        phase: 'reconnecting',
        wait: {
          attempt: frame.attempt ?? 0,
          budget: frame.budget ?? 0,
          waitSeconds: frame.waitSeconds ?? 0,
          message: frame.message ?? '',
        },
      })
    },

    error: (frame) => {
      // Terminal frame: the budget ran out (or the error was final), so the wait
      // this line described is over — the failure is what the user reads now.
      //
      // A server-cut reply keeps its partial text in the conversation (unlike an
      // explicit Stop) and re-posts it on the next send, so the message itself
      // carries the marker, not just the transient error line.
      if (frame.truncated) {
        assistant.truncated = true
        dirty = true
      }
      // The prompt exceeded the endpoint's window: the turn is marked with it, so
      // a batch task can be relaunched on a fresh context instead of failing the
      // lot. The server's sentence is already the error line, so nothing is
      // re-worded here.
      if (frame.contextOverflow) {
        assistant.contextOverflow = true
        dirty = true
      }
      ask({ waitOver: true, error: frame.message || tr('editor.notices.chatFailed') })
    },
  }

  const dispatch = dispatchFrame(handlers)

  return {
    assistant,
    write: (frame) => {
      effects = {}
      dispatch(frame)
      return effects
    },
    get dirty() {
      return dirty
    },
    acknowledge: () => {
      dirty = false
    },
    close: () => {
      // Freeze the measurement window: a finished reply's live rate is never
      // recomputed.
      closeGenerationWindow()
      // Stop/abort mid tool-execution: no result will arrive, so never leave a
      // badge stuck on the pulsing "running" state.
      for (const tool of assistant.tools) {
        if (tool.state === 'running') tool.state = 'error'
      }
      // A question nobody settled because the turn ended, paused or was aborted:
      // nothing is clickable any more, so it stays as a record of what was asked.
      for (const entry of assistant.interactions) {
        if (entry.state === 'pending') entry.state = 'record'
      }
      assistant.streaming = false
      dirty = true
    },
  }
}
