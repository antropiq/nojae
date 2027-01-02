// The chat stream's contract, as a type.
//
// The backend serialises each frame with the frame name in two places: the
// `event:` line, and an `event` key inside the JSON payload (see
// `src/api/events.py`). The payload is therefore a complete description of the
// frame, and one discriminated union keyed on `event` describes the whole wire.
//
// The field lists are read from `src/core/chat.py`, which is what emits them.
// Three of those figures must not be re-derived by the UI:
//
// * `done.took` is the turn's whole span and **includes** the waits on a refused
//   endpoint; `done.waited` is the part that was waiting. Neither is obtained by
//   subtracting the other.
// * `done.decode` is cumulative across every tool round, and is the tok/s
//   denominator. `took - ttft` is wrong once tools ran: it would count tool
//   execution and the gaps between rounds.
// * `contextTokens` is the occupancy of the **final** round, never a sum, which
//   is what makes it comparable against the endpoint's context window.

import { z } from 'zod'

/** Answer text of the round, as it arrives. */
export const tokenFrame = z.object({
  event: z.literal('token'),
  text: z.string(),
})

/** The round started thinking. A marker: it carries no text of its own. */
export const reasoningFrame = z.object({
  event: z.literal('reasoning'),
})

/** Streamed thinking, kept apart from answer text by the panel that draws it. */
export const reasoningDeltaFrame = z.object({
  event: z.literal('reasoning_delta'),
  text: z.string(),
})

/** A tool call the round submitted — or wrote as text, which is the `bad` one. */
export const toolCallFrame = z.object({
  event: z.literal('tool_call'),
  id: z.string(),
  tool: z.string(),
  server: z.string(),
  argsPreview: z.string(),
  // The whole arguments, `argsPreview` being their cut for the hover.
  args: z.string().optional(),
  // Server-authoritative tool-loop position, for the iteration gauge.
  iteration: z.number(),
  maxIterations: z.number(),
  bad: z.boolean().optional(),
})

/** How that call ended, matched to it by `id`. */
export const toolResultFrame = z.object({
  event: z.literal('tool_result'),
  id: z.string(),
  ok: z.boolean(),
  preview: z.string(),
  // The whole text, `preview` being its cut for the badge's hover.
  result: z.string().optional(),
})

/** A question the round asks the user, and the labels they may click. */
export const interactionFrame = z.object({
  event: z.literal('interaction'),
  id: z.string(),
  question: z.string(),
  options: z.array(z.string()),
})

/** Cumulative generation figures, as soon as a round stops generating. */
export const usageFrame = z.object({
  event: z.literal('usage'),
  tokens: z.number(),
  decode: z.number(),
  contextTokens: z.number(),
  contextEstimated: z.boolean(),
})

/** Terminal frame of a normal turn. */
export const doneFrame = z.object({
  event: z.literal('done'),
  took: z.number(),
  ttft: z.number(),
  decode: z.number(),
  waited: z.number(),
  tokens: z.number(),
  tokensEstimated: z.boolean(),
  contextTokens: z.number(),
  contextEstimated: z.boolean(),
})

/** Terminal frame of a turn the user interrupted. */
export const pauseAckFrame = z.object({
  event: z.literal('pause_ack'),
  partial: z.boolean(),
})

/** The endpoint refused this round and the server is waiting before replaying. */
export const reconnectingFrame = z.object({
  event: z.literal('reconnecting'),
  attempt: z.number(),
  budget: z.number(),
  waitSeconds: z.number(),
  // The endpoint's own sentence, verbatim: the UI quotes it and never re-words it.
  message: z.string(),
})

/** Terminal frame of a turn the server could not complete. */
export const errorFrame = z.object({
  event: z.literal('error'),
  message: z.string(),
  // The server ended the stream before the reply was finished, so the partial
  // that arrived is a fragment and stays in the conversation.
  truncated: z.boolean().optional(),
  // The endpoint refused the round because the prompt does not fit its context
  // window. Nothing was generated, and re-sending the same prompt cannot help —
  // but a fresh context can, which is what a batch lot relaunches a task on.
  contextOverflow: z.boolean().optional(),
})

export const serverFrame = z.discriminatedUnion('event', [
  tokenFrame,
  reasoningFrame,
  reasoningDeltaFrame,
  toolCallFrame,
  toolResultFrame,
  interactionFrame,
  usageFrame,
  doneFrame,
  pauseAckFrame,
  reconnectingFrame,
  errorFrame,
])

export type ServerFrame = z.infer<typeof serverFrame>

export type ServerFrameEvent = ServerFrame['event']

/** The frames that end a turn: the backend sends exactly one of these. */
export const TERMINAL_FRAME_EVENTS: readonly ServerFrameEvent[] = ['done', 'error', 'pause_ack']

export function isTerminalFrame(frame: ServerFrame): boolean {
  return TERMINAL_FRAME_EVENTS.includes(frame.event)
}

/** The member of the union that carries one event name. */
export type FrameFor<E extends ServerFrameEvent> = Extract<ServerFrame, { event: E }>

/**
 * Prove that every frame of the union has a branch.
 *
 * Reaching this line only compiles while the `switch` above it covers every
 * member of the union: add a frame to the schema without covering it here and
 * this is the argument that fails.
 */
export function assertNeverFrame(frame: never): never {
  const event = (frame as { event?: unknown } | undefined)?.event
  throw new Error(`Unhandled chat frame: ${String(event)}`)
}

/** One handler per frame, keyed by the wire name, each seeing its own payload. */
export type FrameHandlers = {
  [E in ServerFrameEvent]: (frame: FrameFor<E>) => void
}

/**
 * Route a frame to its handler.
 *
 * The `default` branch is unreachable for as long as every frame has a case, and
 * the handler map is a mapped type over the union's event names: a frame added
 * to the schema breaks both this switch and every caller that forgot it.
 */
export function dispatchFrame(handlers: FrameHandlers): (frame: ServerFrame) => void {
  return (frame) => {
    switch (frame.event) {
      case 'token':
        handlers.token(frame)
        return
      case 'reasoning':
        handlers.reasoning(frame)
        return
      case 'reasoning_delta':
        handlers.reasoning_delta(frame)
        return
      case 'tool_call':
        handlers.tool_call(frame)
        return
      case 'tool_result':
        handlers.tool_result(frame)
        return
      case 'interaction':
        handlers.interaction(frame)
        return
      case 'usage':
        handlers.usage(frame)
        return
      case 'done':
        handlers.done(frame)
        return
      case 'pause_ack':
        handlers.pause_ack(frame)
        return
      case 'reconnecting':
        handlers.reconnecting(frame)
        return
      case 'error':
        handlers.error(frame)
        return
      default:
        assertNeverFrame(frame)
    }
  }
}
