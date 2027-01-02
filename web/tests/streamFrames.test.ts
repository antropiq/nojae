import { describe, expect, it } from 'vitest'

import {
  assertNeverFrame,
  dispatchFrame,
  isTerminalFrame,
  serverFrame,
  type FrameHandlers,
  type ServerFrame,
} from '../src/shared/stream/frames'

// One payload per frame, shaped as the backend emits it.
const token: ServerFrame = { event: 'token', text: 'hello' }
const reasoning: ServerFrame = { event: 'reasoning' }
const reasoningDelta: ServerFrame = { event: 'reasoning_delta', text: 'thinking' }
const toolCall: ServerFrame = {
  event: 'tool_call',
  id: 'call-1',
  tool: 'read_file',
  server: 'filesystem',
  argsPreview: '{"path":"a.ts"}',
  iteration: 2,
  maxIterations: 8,
}
const toolResult: ServerFrame = { event: 'tool_result', id: 'call-1', ok: true, preview: '3 lines' }
const interaction: ServerFrame = {
  event: 'interaction',
  id: 'q-1',
  question: 'Which of the two should I refactor first?',
  options: ['the parser', 'the renderer'],
}
const usage: ServerFrame = {
  event: 'usage',
  tokens: 120,
  decode: 3.5,
  contextTokens: 4200,
  contextEstimated: false,
}
// A turn that spent 40 of its 61.2 seconds waiting on a refused endpoint: the
// two figures travel separately and neither is derived from the other.
const done: ServerFrame = {
  event: 'done',
  took: 61.2,
  ttft: 1.4,
  decode: 21.8,
  waited: 40,
  tokens: 512,
  tokensEstimated: false,
  contextTokens: 4200,
  contextEstimated: false,
}
const pauseAck: ServerFrame = { event: 'pause_ack', partial: true }
const reconnecting: ServerFrame = {
  event: 'reconnecting',
  attempt: 2,
  budget: 3,
  waitSeconds: 10,
  message: 'the model endpoint answered HTTP 502',
}
const error: ServerFrame = { event: 'error', message: 'LLM call failed: connection reset' }

const frames: ServerFrame[] = [
  token,
  reasoning,
  reasoningDelta,
  toolCall,
  toolResult,
  interaction,
  usage,
  done,
  pauseAck,
  reconnecting,
  error,
]

describe('the frame union', () => {
  it('accepts every frame the backend emits', () => {
    for (const frame of frames) {
      const parsed = serverFrame.safeParse(frame)
      expect(parsed.success, `${frame.event} should parse`).toBe(true)
    }
  })

  it('keeps the optional flags optional', () => {
    expect(serverFrame.safeParse({ ...toolCall, bad: true }).success).toBe(true)
    expect(serverFrame.safeParse({ ...error, truncated: true }).success).toBe(true)
    expect(serverFrame.safeParse({ ...error, contextOverflow: true }).success).toBe(true)
  })

  it('refuses a frame whose name the contract does not have', () => {
    expect(serverFrame.safeParse({ event: 'thinking', text: 'x' }).success).toBe(false)
  })

  it('refuses a frame missing a field the server always sends', () => {
    // `waited` is never omitted, so a `done` without it breaks the contract.
    const withoutWaited = { ...done } as Record<string, unknown>
    delete withoutWaited.waited
    expect(serverFrame.safeParse(withoutWaited).success).toBe(false)

    // A figure that arrives as a string is not a figure.
    expect(serverFrame.safeParse({ ...usage, tokens: '120' }).success).toBe(false)
  })

  it('refuses a question frame that carries no options, or a label that is not text', () => {
    const withoutOptions = { ...interaction } as Record<string, unknown>
    delete withoutOptions.options
    expect(serverFrame.safeParse(withoutOptions).success).toBe(false)
    expect(serverFrame.safeParse({ ...interaction, options: [] }).success).toBe(true)

    expect(serverFrame.safeParse({ ...interaction, options: ['yes', 42] }).success).toBe(false)
  })

  it('names the field that broke', () => {
    const parsed = serverFrame.safeParse({ ...toolResult, ok: 'yes' })
    expect(parsed.success).toBe(false)
    const issue = parsed.success ? undefined : parsed.error.issues[0]
    expect(issue?.path).toEqual(['ok'])
  })

  it('knows which frames end a turn', () => {
    const terminal = frames.filter(isTerminalFrame).map((frame) => frame.event)
    expect(terminal).toEqual(['done', 'pause_ack', 'error'])
  })
})

describe('the dispatch', () => {
  it('routes every frame to its own handler, with its own payload', () => {
    const seen: string[] = []
    const handlers: FrameHandlers = {
      token: (frame) => seen.push(`token:${frame.text}`),
      reasoning: () => seen.push('reasoning'),
      reasoning_delta: (frame) => seen.push(`reasoning_delta:${frame.text}`),
      tool_call: (frame) => seen.push(`tool_call:${frame.id}/${frame.iteration}`),
      tool_result: (frame) => seen.push(`tool_result:${frame.id}/${frame.ok}`),
      interaction: (frame) => seen.push(`interaction:${frame.id}/${frame.options.length}`),
      usage: (frame) => seen.push(`usage:${frame.tokens}`),
      done: (frame) => seen.push(`done:${frame.took}/${frame.waited}`),
      pause_ack: (frame) => seen.push(`pause_ack:${frame.partial}`),
      reconnecting: (frame) => seen.push(`reconnecting:${frame.attempt}/${frame.budget}`),
      error: (frame) => seen.push(`error:${frame.message}`),
    }
    const dispatch = dispatchFrame(handlers)
    for (const frame of frames) dispatch(frame)

    expect(seen).toEqual([
      'token:hello',
      'reasoning',
      'reasoning_delta:thinking',
      'tool_call:call-1/2',
      'tool_result:call-1/true',
      'interaction:q-1/2',
      'usage:120',
      'done:61.2/40',
      'pause_ack:true',
      'reconnecting:2/3',
      'error:LLM call failed: connection reset',
    ])
  })

  it('throws on a frame that reached no branch', () => {
    // Unreachable while the switch covers the union: the only way in is a frame
    // the type system does not know.
    expect(() => assertNeverFrame({ event: 'future_frame' } as never)).toThrow(/future_frame/)
  })
})

// The compile-time half of the rule, kept as code rather than as a comment:
// these fixtures must NOT type-check, and `tsc --noEmit` fails the build if they
// ever do. Deleting a frame from the union is what turns each line below into
// that error.

export function handlersMissingOneFrame(): FrameHandlers {
  // @ts-expect-error a handler map that leaves `usage` out does not compile
  const handlers: FrameHandlers = {
    token: () => undefined,
    reasoning: () => undefined,
    reasoning_delta: () => undefined,
    tool_call: () => undefined,
    tool_result: () => undefined,
    interaction: () => undefined,
    done: () => undefined,
    pause_ack: () => undefined,
    reconnecting: () => undefined,
    error: () => undefined,
  }
  return handlers
}

export function switchWithoutFullCoverage(frame: ServerFrame): void {
  switch (frame.event) {
    case 'token':
      return
    default:
      // @ts-expect-error the switch covers one frame, so `frame` is not `never` here
      assertNeverFrame(frame)
  }
}
