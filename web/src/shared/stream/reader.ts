// The one module that reads a streamed response body.
//
// The chat is a POST returning SSE, which `EventSource` cannot do, so this is a
// hand-decoded stream: `fetch`, one `getReader()`, and the frame blocks split
// apart here. Everything else in the app consumes the frames this exports.
//
// Two wire details are the ones easy to get wrong:
//
// * The frame name appears **twice** — on the `event:` line and as the `event`
//   key inside the JSON payload. Dispatch reads the line; the payload is kept
//   whole, so a frame whose two spellings disagree is not a frame at all.
// * `id:` is a **monotonic sequence**, not an opaque token, and it is what lets
//   the client notice that frames went missing.
//
// The backend's `None` sentinel that ends its generator never reaches the wire:
// the route simply stops writing. So the end of the body is what this sees, and
// a body that ends without a terminal frame is an unfinished turn.
//
// Nothing here retries. The retry budget that matters sits between the server
// and the model endpoint, and a browser retry on top of it doubles the wait and
// corrupts a batch lot's accounting. A stream that broke after text arrived is
// reported, never replayed: the partial stays and the turn is final.

import type { ZodError } from 'zod'

import { describeRefusal, languageHeaders } from '../api/client'
import { tr } from '../i18n'
import { routeIdentityRefusal } from '../api/session-seam'
import { sessionHeaders, tabSessionId } from '../api/tab-session'
import { isTerminalFrame, serverFrame, type ServerFrame } from './frames'

/** A block that arrived but is not a frame the contract knows. */
export interface InvalidFrame {
  /** The name on the `event:` line, or null when the line was missing. */
  event: string | null
  /** The `id:` of the block, when it carried one. */
  id: number | null
  /** What the `data:` line held, kept verbatim for the console. */
  payload: unknown
  /** Why that is not this frame. */
  reason: string
}

/** The sequence said blocks went missing between two frames. */
export interface SequenceGap {
  expected: number
  received: number
}

export interface StreamHandlers {
  onFrame: (frame: ServerFrame) => void
  /**
   * The request was taken: the server answered OK and opened the body. This is the
   * acceptance point a caller marks its conversation on — it happens before any
   * frame, so a stream that broke before answering still counts as started.
   */
  onAccepted?: () => void
  /** A malformed frame: logged and named, and the stream stays open. */
  onInvalidFrame?: (frame: InvalidFrame) => void
  onSequenceGap?: (gap: SequenceGap) => void
}

/** How the stream ended, which is what decides what the turn becomes. */
export type StreamOutcome =
  /** A terminal frame arrived: the turn is over, and the server said how. */
  | { kind: 'completed'; frame: ServerFrame }
  /** The body ended with no terminal frame, so the turn has no answer. */
  | { kind: 'incomplete' }
  /** The caller stopped it. */
  | { kind: 'aborted' }
  /** The server refused the request before any frame: an answer, not a break. */
  | { kind: 'refusal'; status: number; sentence: string }
  /** The request was refused for identity: routed to the session seam and
   * dropped — no sentence for any line to paint. */
  | { kind: 'identity-refused' }
  /** The browser's link to the server broke. */
  | { kind: 'transport'; error: unknown }

// -- one SSE block ----------------------------------------------------------

interface SseBlock {
  id: number | null
  event: string | null
  /** The joined `data:` lines, or null when the block carried none. */
  data: string | null
}

/**
 * Split one SSE block into its fields.
 *
 * `data:` lines accumulate, joined by a newline, as the format asks. A line
 * starting with `:` is a comment and is ignored.
 */
function parseBlock(block: string): SseBlock {
  const fields: SseBlock = { id: null, event: null, data: null }
  const data: string[] = []
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line || line.startsWith(':')) continue
    const separator = line.indexOf(':')
    const field = separator === -1 ? line : line.slice(0, separator)
    // The one space after the colon belongs to the format, not to the value.
    const value = separator === -1 ? '' : line.slice(separator + 1).replace(/^ /, '')
    if (field === 'event') fields.event = value
    else if (field === 'data') data.push(value)
    else if (field === 'id') {
      const seq = Number.parseInt(value, 10)
      if (Number.isFinite(seq)) fields.id = seq
    }
  }
  fields.data = data.length ? data.join('\n') : null
  return fields
}

function describeIssues(error: ZodError): string {
  const issues = error.issues.map((issue) =>
    issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
  )
  return issues.length ? issues.join('; ') : 'the payload does not match the frame'
}

/**
 * Turn one SSE block into a frame, or say why it is not one.
 *
 * The `event:` line decides which frame this is and the payload is validated
 * whole against the union, so the two spellings of the name have to agree.
 */
export function decodeBlock(
  block: string,
): { frame: ServerFrame; id: number | null } | { invalid: InvalidFrame } {
  const { id, event, data } = parseBlock(block)
  let payload: unknown = null
  if (data !== null) {
    try {
      payload = JSON.parse(data)
    } catch {
      return { invalid: { event, id, payload: data, reason: 'the data line is not JSON' } }
    }
  }
  const parsed = serverFrame.safeParse(payload)
  if (!parsed.success) {
    return { invalid: { event, id, payload, reason: describeIssues(parsed.error) } }
  }
  if (event !== null && parsed.data.event !== event) {
    return {
      invalid: {
        event,
        id,
        payload,
        reason: `the event line says "${event}", the payload says "${parsed.data.event}"`,
      },
    }
  }
  return { frame: parsed.data, id }
}

// -- the block stream -------------------------------------------------------

/**
 * Decode a stream of SSE blocks and dispatch its frames.
 *
 * Blocks are separated by a blank line and a chunk boundary can fall anywhere, so
 * the tail of an unfinished block is carried into the next read. A body that ends
 * mid-block is a cut stream rather than a frame: the missing terminal frame is
 * what reports it, so no half block is parsed here.
 *
 * Returns the terminal frame, or null when the stream reached none.
 */
export async function readSseBlocks(
  body: ReadableStream<Uint8Array>,
  handlers: StreamHandlers,
): Promise<ServerFrame | null> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  // The sequence number the next block carries. The server numbers from 0.
  let expectedId = 0
  let terminal: ServerFrame | null = null

  const handleBlock = (block: string): void => {
    const decoded = decodeBlock(block)
    if ('invalid' in decoded) {
      // A malformed frame is a bug on one side and must be visible, but it is
      // not a lost turn: log it with its id, name it to the caller, and keep
      // the stream open.
      console.error(
        `Chat frame ${decoded.invalid.event ?? '<none>'} (id ${decoded.invalid.id ?? '?'}) is malformed: ${decoded.invalid.reason}`,
        decoded.invalid.payload,
      )
      handlers.onInvalidFrame?.(decoded.invalid)
      return
    }
    if (decoded.id !== null) {
      if (decoded.id !== expectedId) {
        handlers.onSequenceGap?.({ expected: expectedId, received: decoded.id })
      }
      expectedId = decoded.id + 1
    }
    if (isTerminalFrame(decoded.frame)) terminal = decoded.frame
    handlers.onFrame(decoded.frame)
  }

  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        if (block.trim()) handleBlock(block)
        boundary = buffer.indexOf('\n\n')
      }
    }
  } finally {
    reader.releaseLock()
  }
  return terminal
}

// -- the chat request -------------------------------------------------------

export interface ChatStreamRequest {
  url: string
  body: unknown
  signal?: AbortSignal
}

function isAbort(error: unknown): boolean {
  // An abort is a DOMException in the browser and not always an `Error` in a
  // test environment, so the name is what identifies it.
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/**
 * Open the chat stream and run it to its end.
 *
 * Every failure kind comes back as an outcome rather than an exception, so a
 * caller cannot mistake a break for an answer — and cannot retry one.
 */
export async function readChatStream(
  { url, body, signal }: ChatStreamRequest,
  handlers: StreamHandlers,
): Promise<StreamOutcome> {
  // The chat POST is one of the two requests that address this tab's reply, so
  // it waits for the mint rather than going out unaddressed.
  const session = await tabSessionId()
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...languageHeaders(),
        ...(session ? sessionHeaders(session) : {}),
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    })
  } catch (exc) {
    if (isAbort(exc) || signal?.aborted) return { kind: 'aborted' }
    return { kind: 'transport', error: exc }
  }

  if (!response.ok) {
    // A 401 is an identity refusal: the seam's route, dropped like every other
    // one — the composer line is not where a sign-out is said.
    if (response.status === 401 && routeIdentityRefusal(url)) return { kind: 'identity-refused' }
    // A refusal whose body is not JSON still answers with its status.
    const payload = await response.json().catch(() => null)
    return {
      kind: 'refusal',
      status: response.status,
      sentence: describeRefusal(
        payload,
        tr('editor.notices.chatRefused', { status: response.status }),
      ),
    }
  }
  if (!response.body) return { kind: 'incomplete' }

  handlers.onAccepted?.()

  try {
    const terminal = await readSseBlocks(response.body, handlers)
    return terminal ? { kind: 'completed', frame: terminal } : { kind: 'incomplete' }
  } catch (exc) {
    if (isAbort(exc) || signal?.aborted) return { kind: 'aborted' }
    return { kind: 'transport', error: exc }
  }
}
