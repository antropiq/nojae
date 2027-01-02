// The shared harness for the chat store's suites.
//
// The store owns one streamed request and one pause request, so every suite here
// drives a turn through a stubbed `fetch` answering with SSE bytes — the same
// frames the backend writes. The frame clock is injectable, so a suite can either
// publish on every frame (what a lifecycle case wants) or run the clock by hand
// (what a coalescing case counts).

import { vi } from 'vitest'

import {
  setChatFrameClock,
  useChatStore,
  type ChatImage,
  type FrameClock,
  type UserMessage,
} from '../../src/store/chat'
import { useHubStore } from '../../src/store/hubs'
import { useWorkspaceStore } from '../../src/store/workspace'
import { queryClient } from '../../src/app/query-client'
import { SESSION_HEADER, resetTabSession } from '../../src/shared/api/tab-session'

// -- the wire ----------------------------------------------------------------

// The frames the backend writes carry every field of their schema, so the
// fixtures do too: a block that does not match is not a frame at all, and the
// reader says so.
export const DONE = frame('done', {
  tokens: 12,
  took: 1.5,
  ttft: 0.4,
  decode: 1.1,
  waited: 0,
  tokensEstimated: false,
  contextTokens: 120,
  contextEstimated: false,
})
export const PAUSE_ACK = frame('pause_ack', { partial: true })

export function token(text: string): string {
  return frame('token', { text })
}

/** A tool call as the server writes it, with the loop position it reports. */
export function toolCall(id: string, tool: string, extra: Record<string, unknown> = {}): string {
  return frame('tool_call', {
    id,
    tool,
    server: '',
    argsPreview: '{}',
    iteration: 1,
    maxIterations: 25,
    ...extra,
  })
}

export function toolResult(id: string, ok: boolean, preview = '', result?: string): string {
  return frame('tool_result', { id, ok, preview, ...(result ? { result } : {}) })
}

export function frame(name: string, data: unknown): string {
  // The backend duplicates the frame name: on the `event:` line *and* as the
  // `event` key inside the payload. A block whose two spellings disagree is not a
  // frame at all, so the helper writes both.
  return `event: ${name}\ndata: ${JSON.stringify({ event: name, ...(data as object) })}\n\n`
}

export function sseBody(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

export function chatResponse(frames: string): Response {
  return { ok: true, status: 200, body: sseBody(frames) } as Response
}

export function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** A stream that hands over `first` and holds `rest` behind a gate. */
export function gatedStream(first: string, rest: string) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const head = new TextEncoder().encode(first)
  const tail = new TextEncoder().encode(rest)
  let read = 0
  const body = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      if (read === 0) {
        read += 1
        controller.enqueue(head)
        return
      }
      if (read === 1) {
        read += 1
        await gate
        controller.enqueue(tail)
        return
      }
      controller.close()
    },
  })
  return { release, body }
}

/** A reply that never ends on its own, honouring the abort signal as a real fetch does. */
export function hangUntilAborted(init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal
    if (!signal) return
    signal.addEventListener('abort', () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      reject(error)
    })
  })
}

// -- the routes --------------------------------------------------------------

export interface RecordedCall {
  url: string
  method: string
  body: unknown
  headers: Record<string, string>
}

export interface StubOptions {
  /** What the one posted chat request answers with. */
  onChat?: (init?: RequestInit) => Response | Promise<Response>
  /** What the panel's answer or dismissal gets back. */
  onAnswer?: (init?: RequestInit) => Response | Promise<Response>
  /** What the mint answers with, before the tab has an id. */
  onSession?: (init?: RequestInit) => Response | Promise<Response>
  mcp?: unknown
  lsp?: unknown
}

/** The request's headers as a plain record, whichever form the caller used. */
export function headersOf(headers: RequestInit['headers']): Record<string, string> {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return { ...headers }
}

let sessionSeq = 0

/** A fresh well-formed id, so two page loads answer two values. */
export function nextSessionId(): string {
  sessionSeq += 1
  return `3f2a1c00-0000-4000-8000-${String(sessionSeq).padStart(12, '0')}`
}

/** The session id a recorded call carried, or '' when it carried none. */
export function sessionOf(call: RecordedCall): string {
  return call.headers[SESSION_HEADER] ?? ''
}

/**
 * Records every request the turn makes and answers the chat route. The hub reads
 * answer with `mcp`/`lsp`, so a case can seed a snapshot without reaching into
 * the hub store by hand.
 */
export function stubRoutes({
  onChat,
  onAnswer,
  onSession,
  mcp,
  lsp,
}: StubOptions = {}): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      calls.push({
        url: key,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: headersOf(init?.headers),
      })
      // The mint: every chat suite now asks for a tab session at page load.
      if (key.startsWith('/api/session')) {
        return onSession ? await onSession(init) : jsonResponse({ id: nextSessionId() })
      }
      if (key.startsWith('/api/chat/pause')) return jsonResponse({ paused: 'requested' })
      if (key.startsWith('/api/chat/answer')) {
        return onAnswer ? await onAnswer(init) : jsonResponse({ answered: 'accepted' })
      }
      if (key.startsWith('/api/chat')) {
        return onChat ? await onChat(init) : chatResponse(DONE)
      }
      if (key.startsWith('/api/mcp')) return jsonResponse(mcp ?? mcpPayloadBody())
      if (key.startsWith('/api/lsp')) return jsonResponse(lsp ?? lspPayloadBody())
      return jsonResponse({})
    }),
  )
  return calls
}

/** The chat POSTs among the recorded calls, with their parsed bodies. */
export function chatPosts(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(
    (call) => call.method === 'POST' && call.url.startsWith('/api/chat') && !isAnswerPost(call),
  )
}

/** A POST carrying the panel's answer or dismissal. */
export function isAnswerPost(call: RecordedCall): boolean {
  return call.method === 'POST' && call.url.startsWith('/api/chat/answer')
}

/** The folder a recorded URL names, or '' when it named none. */
export function workspaceOf(url: string): string {
  const search = url.split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) return decodeURIComponent(pair.slice('workspace='.length))
  }
  return ''
}

export function mcpPayloadBody({
  connectors = [
    {
      id: 'console',
      label: 'Console',
      active: true,
      status: 'running',
      error: null,
      appOwned: true,
    },
    {
      id: 'fedit',
      label: 'File edit',
      active: true,
      status: 'stopped',
      error: null,
      appOwned: true,
    },
    {
      id: 'retired',
      label: 'Retired',
      active: false,
      status: 'stopped',
      error: null,
      appOwned: false,
    },
  ],
  built = false,
} = {}) {
  return { installed: true, connectors, externalsError: null, built }
}

export function lspPayloadBody({
  servers = [
    { id: 'pyright', label: 'Pyright', active: true, status: 'running', error: null, toolCount: 4 },
  ],
  built = false,
} = {}) {
  return { installed: true, servers, serversError: null, built }
}

// -- the frame clock ---------------------------------------------------------

/** Publishes on every frame: what a suite that is not about coalescing wants. */
export function immediateClock(): FrameClock {
  const clock: FrameClock = {
    schedule: (run: () => void) => {
      run()
      return 0
    },
    unschedule: () => undefined,
  }
  setChatFrameClock(clock)
  return clock
}

/** A clock a case runs by hand, so coalescing is countable. */
export function manualClock() {
  const queue: (() => void)[] = []
  let issued = 0
  setChatFrameClock({
    schedule: (run: () => void) => {
      queue.push(run)
      issued += 1
      return issued
    },
    unschedule: () => {
      queue.length = 0
    },
  })
  return {
    /** Runs every queued callback, as one frame would. Returns how many did. */
    run: () => {
      const fns = queue.splice(0, queue.length)
      for (const fn of fns) fn()
      return fns.length
    },
    pending: () => queue.length,
  }
}

// -- the state ---------------------------------------------------------------

export function image(name: string, byte = 0): ChatImage {
  return { dataUrl: `data:image/png;base64,AAAA${byte}`, name, size: 4 }
}

let userSeq = 0

export function userTurn(raw: string, images: ChatImage[] = []): UserMessage {
  userSeq += 1
  return { id: `user-${userSeq}`, role: 'user', raw, streaming: false, images }
}

/**
 * Back to an idle conversation with no hub snapshot. The clock is installed first,
 * because `reset()` rebuilds the reasoning buffer from whatever clock is current.
 */
export function resetChat(workspace = ''): void {
  immediateClock()
  useChatStore.getState().reset({ refetchHubs: false })
  useChatStore.setState({ lotActive: false, liveView: true })
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useWorkspaceStore.setState({ workspace })
  // A fresh case is a fresh page load: no id, and no mint in flight.
  resetTabSession()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queryClient.clear()
}
