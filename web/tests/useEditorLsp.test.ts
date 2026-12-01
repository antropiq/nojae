import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  STARTING_RETRY_DELAY_MS,
  useEditorLspStore,
  type GestureRequest,
} from '../src/features/editor/lsp/gesture-slot'
import { useBatchStore } from '../src/store/batch'
import { useNoticesStore } from '../src/store/notices'
import { useHubStore } from '../src/store/hubs'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The stateful half of the Editor pane's language-server feature: the gesture slot.
//
// The rules this suite exists for: one request per gesture; a `starting` answer retried
// exactly once and never looped; a `server: null` answer raising no notice (the feature
// degrades to the status quo, never to an error); a working-location switch dropping the
// answer *and* an answer still in flight; and the allowlist read from the Tools panel's
// own switches rather than owned here.
//
// The server's own rules (which server claims a file, the policy, the cold-start status)
// belong to tests/test_lsp_editor.py; here the transport is a stubbed `fetch` and the
// payload is the wire envelope verbatim.
// ---------------------------------------------------------------------------

const slot = () => useEditorLspStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Promise<Response> {
  return Promise.resolve({ ok, status, json: async () => body } as Response)
}

// The wire envelope, exactly as the hub's editor module builds it.
function envelope({
  status = 'ok',
  server = 'pyright',
  reason = null,
  action = 'definition',
  result = null,
}: {
  status?: string
  server?: string | null
  reason?: string | null
  action?: string
  result?: unknown
} = {}) {
  return { status, server, reason, action, result }
}

// The envelope as this suite reads it back.
type LspAnswer = { status: string; server: string | null; reason: string | null }

function resetHubLsp(): void {
  useHubStore.setState({
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
}

function ask(request: GestureRequest): Promise<LspAnswer | null> {
  return slot().query(request)
}

// The routes a working-location switch touches. Nothing else is asked.
function stubWorkspaceRoutes(): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse({}))
}

function sentBody(fetchMock: { mock: { calls: unknown[][] } }, index = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

function askedUrl(fetchMock: { mock: { calls: unknown[][] } }, index = 0): string {
  return String(fetchMock.mock.calls[index]?.[0] ?? '').split('?')[0] ?? ''
}

beforeEach(() => {
  slot().clear()
  resetHubLsp()
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  useNoticesStore.getState().clear()
  useBatchStore.setState({ active: false })
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('query: one request per gesture', () => {
  it('posts one body to the query route and stores the answer', async () => {
    const answer = envelope({ result: { path: 'src/app.py', line: 4, character: 2 } })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse(answer))

    const got = await ask({ action: 'definition', path: 'src/app.py', line: 3, character: 1 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(askedUrl(fetchMock)).toBe('/api/lsp/query')
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe('POST')
    expect(got).toEqual(answer)
    expect(slot().answer).toEqual(answer)
  })

  // The body is the wire contract: the position is already 0-based (the `-1` happened in
  // `features/editor/monaco-lsp.ts`), and the buffer's text travels only when the caller
  // says the buffer is dirty.
  it('sends the position as given and the text only when the caller supplies it', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    await ask({ action: 'hover', path: 'src/app.py', line: 7, character: 3 })
    expect(sentBody(fetchMock)).toEqual({
      action: 'hover',
      path: 'src/app.py',
      line: 7,
      character: 3,
    })

    await ask({ action: 'hover', path: 'src/app.py', line: 7, character: 3, text: 'x = 1\n' })
    expect(sentBody(fetchMock, 1).text).toBe('x = 1\n')
  })

  it('an unreachable API is a quiet answer, not a throw', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'))

    const answer = await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect(answer).toMatchObject({ status: 'no_server', server: null })
    expect((answer as LspAnswer).reason).toContain('could not be reached')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })
})

describe('the starting retry: exactly once, then stop', () => {
  it('retries a starting answer once, and the second attempt is what lands', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        jsonResponse(envelope({ status: 'starting', reason: 'pyright is starting' })),
      )
      .mockImplementationOnce(() =>
        jsonResponse(envelope({ result: { path: 'a.py', line: 1, character: 0 } })),
      )

    const pending = ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })
    await vi.advanceTimersByTimeAsync(STARTING_RETRY_DELAY_MS)
    const answer = await pending

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((answer as { status: string }).status).toBe('ok')
    expect(slot().answer?.status).toBe('ok')
    vi.useRealTimers()
  })

  it('a second starting answer stops — no third request', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        jsonResponse(envelope({ status: 'starting', reason: 'pyright is starting' })),
      )

    const pending = ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })
    await vi.advanceTimersByTimeAsync(STARTING_RETRY_DELAY_MS * 10)
    const answer = await pending

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((answer as { status: string }).status).toBe('starting')
    vi.useRealTimers()
  })

  it('a no_server answer is never retried', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        jsonResponse(envelope({ status: 'no_server', server: null, reason: 'no server' })),
      )

    await ask({ action: 'definition', path: 'README.md', line: 0, character: 0 })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('no server is a quiet answer', () => {
  // A toast on every Ctrl+click in a Markdown file would be worse than the feature is
  // good. The reason is stored on the answer, and raises nothing.
  it('a server: null answer raises no notice and stores the reason', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      jsonResponse(
        envelope({
          status: 'no_server',
          server: null,
          reason: 'no active language server handles .md',
        }),
      ),
    )

    const answer = await ask({ action: 'definition', path: 'README.md', line: 0, character: 0 })

    expect(answer).toMatchObject({ status: 'no_server', server: null })
    expect((answer as LspAnswer).reason).toBe('no active language server handles .md')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  it('a policy refusal is the same quiet shape, with the policy sentence', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse({ detail: 'a.py is read-only' }, false, 422))

    const answer = await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect(answer).toMatchObject({ status: 'no_server', server: null })
    expect((answer as LspAnswer).reason).toBe('a.py is read-only')
    expect(askedUrl(fetchMock)).toBe('/api/lsp/query')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })
})

describe('one answer, and the newest gesture owns it', () => {
  // The contract the slot documents about itself: an older in-flight answer belongs to a
  // question nobody is asking any more, so it is dropped rather than painted.
  it('an answer overtaken by a newer gesture is dropped', async () => {
    let releaseFirst: ((value: Promise<Response>) => void) | undefined
    const gate = new Promise<Response>((resolve) => {
      releaseFirst = (body) => resolve(body)
    })
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => gate)
      .mockImplementation(() =>
        jsonResponse(envelope({ result: { path: 'b.py', line: 1, character: 1 } })),
      )

    const older = ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })
    const newer = await ask({ action: 'definition', path: 'b.py', line: 0, character: 0 })
    releaseFirst?.(jsonResponse(envelope({ result: { path: 'a.py', line: 9, character: 0 } })))

    expect(newer).toMatchObject({ status: 'ok' })
    expect(await older).toBeNull()
    expect(slot().answer?.result).toEqual({ path: 'b.py', line: 1, character: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('a working-location switch clears the gesture slot', () => {
  it('drops the last answer', async () => {
    stubWorkspaceRoutes()
    useEditorLspStore.setState({ answer: envelope() })

    useWorkspaceStore.setState({ workspace: '/w/other' })

    expect(slot().answer).toBeNull()
  })

  it('an answer that lands after the switch is dropped', async () => {
    let release: ((value: Promise<Response>) => void) | undefined
    const gate = new Promise<Response>((resolve) => {
      release = (body) => resolve(body)
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).split('?')[0] === '/api/lsp/query' ? gate : jsonResponse({}),
    )

    const inFlight = ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })
    useWorkspaceStore.setState({ workspace: '/w/other' })
    release?.(jsonResponse(envelope({ result: { path: 'a.py', line: 9, character: 0 } })))

    expect(await inFlight).toBeNull()
    expect(slot().answer).toBeNull()
  })
})

describe('the allowlist: read from the Tools panel, never owned', () => {
  it('sends the ids whose switch is on', async () => {
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, enabled: { pyright: true, volar: false, tsserver: true } },
    }))
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect(sentBody(fetchMock).lspEnabled).toEqual(['pyright', 'tsserver'])
  })

  // A failed snapshot means "all activated servers", not "none". The panel is hidden, so
  // no filter travels and the pane is not blinded.
  it('sends no filter at all when the snapshot failed', async () => {
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: false, enabled: { pyright: false } },
    }))
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect('lspEnabled' in sentBody(fetchMock)).toBe(false)
  })

  // The Editor freezes with the conversation. The hub slice has already frozen `enabled`,
  // so the frozen set is what travels — nothing here reads `locked` or unfreezes it.
  it("a locked conversation's frozen set is what travels", async () => {
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, locked: true, enabled: { pyright: true, volar: false } },
    }))
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect(sentBody(fetchMock).lspEnabled).toEqual(['pyright'])
    // Reading the switches is not a write to them.
    expect(useHubStore.getState().lsp.enabled).toEqual({ pyright: true, volar: false })
    expect(useHubStore.getState().lsp.locked).toBe(true)
  })
})

// Two gates deliberately do not apply, and both are browser state — so this is where
// they are proved. A mode narrows the conversation, never the pane; a running lot
// disables the switches, not reading code. Neither may reach the query, and the body
// carries no field for either.
describe('the two gates that must not apply', () => {
  it('a running lot does not stop a query, and no batch flag travels', async () => {
    useBatchStore.setState({ active: true })
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, enabled: { pyright: true } },
    }))
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    const answer = await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect((answer as { status: string }).status).toBe('ok')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = sentBody(fetchMock)
    expect(body).not.toHaveProperty('batch')
    expect(body).not.toHaveProperty('batchActive')
  })

  it('an agent with no LSP tools does not stop a query, and no agent id travels', async () => {
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, enabled: { pyright: true } },
    }))
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => jsonResponse(envelope()))

    const answer = await ask({ action: 'definition', path: 'a.py', line: 0, character: 0 })

    expect((answer as { status: string }).status).toBe('ok')
    const body = sentBody(fetchMock)
    expect(body).not.toHaveProperty('agent')
    expect(body).not.toHaveProperty('agentId')
    // The switches' *values* are what the pane reads, and the agent did not change them.
    expect(body.lspEnabled).toEqual(['pyright'])
  })
})
