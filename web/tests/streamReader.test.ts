import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  decodeBlock,
  readChatStream,
  readSseBlocks,
  type InvalidFrame,
  type SequenceGap,
} from '../src/shared/stream/reader'
import type { ServerFrame } from '../src/shared/stream/frames'
import { SESSION_HEADER, resetTabSession, tabSessionId } from '../src/shared/api/tab-session'
import { i18n } from '../src/shared/i18n'

// The wire, as `src/api/events.py` writes it: id, event, then one JSON data line.
function sse(seq: number, event: string, payload: unknown): string {
  return `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}

// A body handed over in network-sized pieces, so a chunk boundary can land
// inside a line, inside the separator, or inside the JSON.
function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let index = 0
  return {
    getReader: () => ({
      read: async () =>
        index < chunks.length
          ? { done: false, value: encoder.encode(chunks[index++]) }
          : { done: true, value: undefined },
      releaseLock: () => undefined,
    }),
  } as unknown as ReadableStream<Uint8Array>
}

function splitAt(text: string, size: number): string[] {
  const pieces: string[] = []
  for (let at = 0; at < text.length; at += size) pieces.push(text.slice(at, at + size))
  return pieces
}

const SESSION_ID = '3f2a1c00-0000-4000-8000-000000000001'

function collect() {
  const frames: ServerFrame[] = []
  const invalid: InvalidFrame[] = []
  const gaps: SequenceGap[] = []
  return {
    frames,
    invalid,
    gaps,
    handlers: {
      onFrame: (frame: ServerFrame) => frames.push(frame),
      onInvalidFrame: (frame: InvalidFrame) => invalid.push(frame),
      onSequenceGap: (gap: SequenceGap) => gaps.push(gap),
    },
  }
}

describe('decoding one block', () => {
  it('reads the event line and keeps the payload whole', () => {
    const block = sse(3, 'token', { event: 'token', text: 'hi' })
    const decoded = decodeBlock(block)
    expect('invalid' in decoded).toBe(false)
    if ('frame' in decoded) {
      expect(decoded.frame).toEqual({ event: 'token', text: 'hi' })
      expect(decoded.id).toBe(3)
    }
  })

  it('refuses a block whose two spellings of the name disagree', () => {
    // A payload that is a well-formed frame of its own, under a line naming
    // another one: dispatching on either half alone would be a guess.
    const block = 'id: 1\nevent: token\ndata: {"event":"reasoning"}\n\n'
    const decoded = decodeBlock(block)
    expect('invalid' in decoded).toBe(true)
    if ('invalid' in decoded) {
      expect(decoded.invalid.event).toBe('token')
      expect(decoded.invalid.id).toBe(1)
      expect(decoded.invalid.reason).toContain('the payload says "reasoning"')
    }
  })

  it('refuses a data line that is not JSON', () => {
    const decoded = decodeBlock('event: token\ndata: {oops\n\n')
    expect('invalid' in decoded).toBe(true)
    if ('invalid' in decoded) {
      expect(decoded.invalid.reason).toBe('the data line is not JSON')
      expect(decoded.invalid.payload).toBe('{oops')
    }
  })

  it('joins the data lines of one block', () => {
    const decoded = decodeBlock('event: token\ndata: {"event":"token",\ndata: "text":"a b"}\n\n')
    expect('frame' in decoded).toBe(true)
    if ('frame' in decoded && decoded.frame.event === 'token') {
      expect(decoded.frame.text).toBe('a b')
    }
  })
})

describe('reading a stream', () => {
  it('reassembles frames split across chunk boundaries', async () => {
    const wire =
      sse(0, 'reasoning', { event: 'reasoning' }) +
      sse(1, 'token', { event: 'token', text: 'hel' }) +
      sse(2, 'token', { event: 'token', text: 'lo' }) +
      sse(3, 'done', {
        event: 'done',
        took: 4,
        ttft: 1,
        decode: 3,
        waited: 0,
        tokens: 8,
        tokensEstimated: false,
        contextTokens: 90,
        contextEstimated: false,
      })
    // 7 bytes at a time: boundaries land mid-line, mid-JSON and inside the
    // blank-line separator.
    const seen = collect()
    const terminal = await readSseBlocks(streamOf(splitAt(wire, 7)), seen.handlers)

    expect(seen.frames.map((frame) => frame.event)).toEqual(['reasoning', 'token', 'token', 'done'])
    const tokens = seen.frames.filter((frame) => frame.event === 'token')
    expect(tokens).toHaveLength(2)
    expect(terminal?.event).toBe('done')
    expect(seen.invalid).toEqual([])
    expect(seen.gaps).toEqual([])
  })

  it('keeps the figures of a done frame as the server sent them', async () => {
    const wire = sse(0, 'done', {
      event: 'done',
      took: 2461.5,
      ttft: 2.1,
      decode: 421.5,
      waited: 2400,
      tokens: 5000,
      tokensEstimated: false,
      contextTokens: 30000,
      contextEstimated: true,
    })
    const seen = collect()
    await readSseBlocks(streamOf([wire]), seen.handlers)
    const [frame] = seen.frames
    expect(frame?.event).toBe('done')
    if (frame && frame.event === 'done') {
      // The turn took 41 minutes and waited 40 of them: neither figure is
      // derived from the other.
      expect(frame.took).toBe(2461.5)
      expect(frame.waited).toBe(2400)
      expect(frame.decode).toBe(421.5)
      expect(frame.contextTokens).toBe(30000)
    }
  })

  it('surfaces a malformed frame and keeps the stream open', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const wire =
      sse(0, 'token', { event: 'token', text: 'before' }) +
      sse(1, 'token', { event: 'token', text: 42 }) +
      sse(2, 'token', { event: 'token', text: 'after' }) +
      sse(3, 'done', {
        event: 'done',
        took: 1,
        ttft: 1,
        decode: 1,
        waited: 0,
        tokens: 2,
        tokensEstimated: false,
        contextTokens: 10,
        contextEstimated: false,
      })
    const seen = collect()
    const terminal = await readSseBlocks(streamOf([wire]), seen.handlers)

    // One bad frame, named, with its id and its payload for the console.
    expect(seen.invalid).toHaveLength(1)
    expect(seen.invalid[0]?.event).toBe('token')
    expect(seen.invalid[0]?.id).toBe(1)
    expect(seen.invalid[0]?.payload).toEqual({ event: 'token', text: 42 })
    expect(logged.mock.calls[0]?.[0]).toContain('token (id 1)')
    // The stream was not closed by it: the frames either side of it arrived.
    expect(seen.frames.map((frame) => frame.event)).toEqual(['token', 'token', 'done'])
    expect(terminal?.event).toBe('done')
    logged.mockRestore()
  })

  it('reports a gap in the sequence', async () => {
    const wire =
      sse(0, 'token', { event: 'token', text: 'a' }) +
      sse(1, 'token', { event: 'token', text: 'b' }) +
      sse(4, 'token', { event: 'token', text: 'c' })
    const seen = collect()
    await readSseBlocks(streamOf([wire]), seen.handlers)
    expect(seen.gaps).toEqual([{ expected: 2, received: 4 }])
    // A gap is a report, not a cut: every frame that arrived was dispatched.
    expect(seen.frames).toHaveLength(3)
  })

  it('ends without a terminal frame when the body stops early', async () => {
    const wire = sse(0, 'token', { event: 'token', text: 'partial' })
    const seen = collect()
    const terminal = await readSseBlocks(streamOf([wire]), seen.handlers)
    expect(terminal).toBeNull()
    expect(seen.frames).toHaveLength(1)
  })

  it('ignores a half block left at the end of the body', async () => {
    const wire = sse(0, 'token', { event: 'token', text: 'a' }) + 'id: 1\nevent: token\ndata: {"eve'
    const seen = collect()
    const terminal = await readSseBlocks(streamOf([wire]), seen.handlers)
    expect(seen.frames).toHaveLength(1)
    expect(seen.invalid).toEqual([])
    expect(terminal).toBeNull()
  })
})

// A Response with only what the reader touches.
function streamedResponse(chunks: string[], status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: streamOf(chunks),
    json: async () => ({}),
  } as unknown as Response
}

function refusedResponse(status: number, detail: unknown): Response {
  return {
    ok: false,
    status,
    body: null,
    json: async () => ({ detail }),
  } as unknown as Response
}

describe('the chat stream request', () => {
  // The chat POST addresses this tab's reply, so these cases run with an id
  // already minted: the mint itself is the tab-session suite's subject.
  beforeEach(async () => {
    resetTabSession()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: SESSION_ID }) })),
    )
    await tabSessionId()
    vi.unstubAllGlobals()
  })

  it('posts the body and runs the stream to its terminal frame', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
        streamedResponse([
          sse(0, 'done', {
            event: 'done',
            took: 1,
            ttft: 0.5,
            decode: 0.5,
            waited: 0,
            tokens: 3,
            tokensEstimated: false,
            contextTokens: 12,
            contextEstimated: false,
          }),
        ]),
    )
    vi.stubGlobal('fetch', fetchMock)
    const seen = collect()

    const outcome = await readChatStream(
      { url: '/api/chat', body: { messages: [] } },
      seen.handlers,
    )

    expect(outcome.kind).toBe('completed')
    const [url, options] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe('/api/chat')
    expect(options?.method).toBe('POST')
    expect(options?.body).toBe(JSON.stringify({ messages: [] }))
    // The header that addresses this tab's reply and the one that names the
    // interface's language both ride with the body.
    expect(options?.headers).toEqual({
      'Content-Type': 'application/json',
      'Accept-Language': i18n.language,
      [SESSION_HEADER]: SESSION_ID,
    })
  })

  it('never replays a stream that broke after text arrived', async () => {
    // The partial is kept and the turn is final: one request, and the outcome
    // says the server stopped without closing the turn.
    const fetchMock = vi.fn(async () =>
      streamedResponse([sse(0, 'token', { event: 'token', text: 'half an answer' })]),
    )
    vi.stubGlobal('fetch', fetchMock)
    const seen = collect()

    const outcome = await readChatStream({ url: '/api/chat', body: {} }, seen.handlers)
    expect(outcome).toEqual({ kind: 'incomplete' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(seen.frames).toHaveLength(1)
  })

  it('reports a refusal as the server worded it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => refusedResponse(422, 'agentMode: Field required')),
    )
    const outcome = await readChatStream(
      { url: '/api/chat', body: {} },
      { onFrame: () => undefined },
    )
    expect(outcome.kind).toBe('refusal')
    if (outcome.kind === 'refusal') {
      expect(outcome.status).toBe(422)
      expect(outcome.sentence).toBe('agentMode: Field required')
    }
  })

  it('reports a broken link as a transport failure, without retrying', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', fetchMock)
    const outcome = await readChatStream(
      { url: '/api/chat', body: {} },
      { onFrame: () => undefined },
    )
    expect(outcome.kind).toBe('transport')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports the caller stopping it', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', async () => {
      throw new DOMException('The user aborted a request.', 'AbortError')
    })
    const outcome = await readChatStream(
      { url: '/api/chat', body: {}, signal: controller.signal },
      { onFrame: () => undefined },
    )
    expect(outcome).toEqual({ kind: 'aborted' })
  })

  it('reports a stream cut mid-body', async () => {
    const body = {
      getReader: () => {
        let reads = 0
        return {
          read: async () => {
            reads += 1
            if (reads === 1)
              return {
                done: false,
                value: new TextEncoder().encode(sse(0, 'token', { event: 'token', text: 'a' })),
              }
            throw new TypeError('Error in input stream')
          },
          releaseLock: () => undefined,
        }
      },
    } as unknown as ReadableStream<Uint8Array>
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, body }) as Response)
    const seen = collect()
    const outcome = await readChatStream({ url: '/api/chat', body: {} }, seen.handlers)
    expect(outcome.kind).toBe('transport')
    // What arrived before the cut is kept.
    expect(seen.frames).toHaveLength(1)
  })
})
