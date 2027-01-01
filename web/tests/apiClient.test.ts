import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
  EndpointRefusal,
  IdentityRefusal,
  ResponseShapeError,
  TRANSPORT_BASE_DELAY_MS,
  TRANSPORT_RETRIES,
  TransportFailure,
  WORKSPACE_QUERY_FIELD,
  apiGet,
  apiSend,
  describeRefusal,
  describeTransportError,
  fetchOnce,
  fetchWithRetry,
  isTransportFailure,
  parseResponse,
  readAnswer,
  shouldRetryFailure,
  transportRetryDelay,
  withWorkspace,
} from '../src/shared/api/client'
import { createQueryClient } from '../src/app/query-client'
import { useSessionStore } from '../src/shared/api/session-seam'
import { i18n } from '../src/shared/i18n'
import { queryKeys } from '../src/shared/api/keys'

// A Response with only what the client reads: a body can be consumed once, and
// these tests count how many times the request was made, not what arrived.
function answer(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function brokenAnswer(status: number): Response {
  return {
    ok: false,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input')
    },
  } as unknown as Response
}

function linkDown(): typeof globalThis.fetch {
  return vi.fn(async () => {
    throw new TypeError('Failed to fetch')
  }) as unknown as typeof globalThis.fetch
}

describe('the transport-only retry', () => {
  it('retries a request that never got an answer', async () => {
    const fetchMock = linkDown()
    vi.stubGlobal('fetch', fetchMock)
    const slept: number[] = []

    await expect(
      fetchWithRetry('/api/config', {}, { sleepFn: async (ms) => void slept.push(ms) }),
    ).rejects.toThrow(TransportFailure)

    expect(fetchMock).toHaveBeenCalledTimes(1 + TRANSPORT_RETRIES)
    // Exponential backoff, and none after the last attempt.
    expect(slept).toEqual([TRANSPORT_BASE_DELAY_MS, TRANSPORT_BASE_DELAY_MS * 2])
  })

  it('gives up on the first answer, whatever the status', async () => {
    const fetchMock = vi.fn(async () => answer(422, { detail: 'no such folder' }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await fetchWithRetry('/api/fs/tree')
    expect(res.status).toBe(422)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('makes one attempt per call, so a query adds exactly one budget', async () => {
    // The doubling this rule exists to prevent: the client does not retry a read
    // that a query owns, because the QueryClient already does.
    const fetchMock = linkDown()
    vi.stubGlobal('fetch', fetchMock)
    await expect(apiGet('/api/config')).rejects.toBeInstanceOf(TransportFailure)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('lets a read outside Query own the retry and still read the answer', async () => {
    const fetchMock = vi.fn(async () => answer(422, { detail: 'no such folder' }))
    vi.stubGlobal('fetch', fetchMock)
    const refusal = await fetchWithRetry('/api/fs/tree')
      .then((res) => readAnswer(res, '/api/fs/tree'))
      .catch((exc: unknown) => exc)
    expect(refusal).toBeInstanceOf(EndpointRefusal)
    expect((refusal as EndpointRefusal).message).toBe('no such folder')
    // An answer, so the retry never fired.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('names a failed request as a transport failure, and an answer as a refusal', async () => {
    vi.stubGlobal('fetch', linkDown())
    const transport = await fetchOnce('/api/config').catch((exc: unknown) => exc)
    expect(transport).toBeInstanceOf(TransportFailure)
    expect(isTransportFailure(transport)).toBe(true)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(500, { detail: 'internal' })),
    )
    const refusal = await apiGet('/api/config').catch((exc: unknown) => exc)
    expect(refusal).toBeInstanceOf(EndpointRefusal)
    expect(isTransportFailure(refusal)).toBe(false)
  })
})

describe('the failure a caller sees', () => {
  it('says the connection is gone, and keeps the raw error for the console', () => {
    expect(describeTransportError(new TypeError('Failed to fetch'))).toBe(
      'Network unavailable — could not reach the server. Check the connection and try again. [TypeError: Failed to fetch]',
    )
    // A DOMException from an abort is not an Error with a name worth showing alone.
    expect(describeTransportError('boom')).toContain('[boom]')
  })

  it('carries that sentence as the message, so a caller cannot reword it', async () => {
    vi.stubGlobal('fetch', linkDown())
    const failure = await fetchOnce('/api/config').catch((exc: unknown) => exc)
    expect((failure as TransportFailure).message).toBe(
      describeTransportError(new TypeError('Failed to fetch')),
    )
  })

  it("reports a refusal in the server's own words", async () => {
    const fetchMock = vi.fn(async () =>
      answer(422, {
        detail: [
          { loc: ['body', 'agentMode'], msg: 'Field required' },
          { loc: ['body'], msg: 'Invalid input' },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const refusal = await apiGet('/api/chat').catch((exc: unknown) => exc)
    expect(refusal).toBeInstanceOf(EndpointRefusal)
    expect((refusal as EndpointRefusal).status).toBe(422)
    expect((refusal as EndpointRefusal).message).toBe('agentMode: Field required · Invalid input')
    // The 422 is an answer: it is never tried again.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to the status when the body says nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => brokenAnswer(503)),
    )
    await expect(apiGet('/api/config')).rejects.toThrow('Request failed (503)')
  })

  it('lets a read treat a status as an answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(404, { detail: 'gone' })),
    )
    await expect(apiGet('/api/fs/file', { acceptStatuses: [404] })).resolves.toEqual({
      detail: 'gone',
    })
  })

  it('sends a write once', async () => {
    const fetchMock = vi.fn(async () => answer(409, { detail: 'changed on disk' }))
    vi.stubGlobal('fetch', fetchMock)
    await apiSend('/api/fs/file', { path: 'a.ts', text: 'x' }).catch(() => undefined)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('describes a refusal body that is neither a sentence nor a list', () => {
    expect(describeRefusal({ detail: 42 }, 'fallback')).toBe('fallback')
    expect(describeRefusal(null, 'fallback')).toBe('fallback')
    expect(describeRefusal({ detail: [] }, 'fallback')).toBe('fallback')
  })
})

describe('the QueryClient defaults', () => {
  it('retries on the failure kind, not the count', () => {
    const transport = new TransportFailure('/api/config', new TypeError('Failed to fetch'))
    const refusal = new EndpointRefusal(422, null, 'no such folder')
    const shape = new ResponseShapeError(['models: expected array'], {})

    expect(shouldRetryFailure(0, transport)).toBe(true)
    expect(shouldRetryFailure(TRANSPORT_RETRIES, transport)).toBe(false)
    // The two the server owns: never retried by the browser.
    expect(shouldRetryFailure(0, refusal)).toBe(false)
    expect(shouldRetryFailure(0, shape)).toBe(false)
    expect(shouldRetryFailure(0, new Error('boom'))).toBe(false)
  })

  it('waits the same backoff as the client, and never re-reads on focus', () => {
    const defaults = createQueryClient().getDefaultOptions()
    expect(defaults.queries?.retry).toBe(shouldRetryFailure)
    expect(defaults.queries?.retryDelay).toBe(transportRetryDelay)
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false)
    expect(defaults.mutations?.retry).toBe(false)

    expect(transportRetryDelay(0)).toBe(TRANSPORT_BASE_DELAY_MS)
    expect(transportRetryDelay(1)).toBe(TRANSPORT_BASE_DELAY_MS * 2)
  })

  it('retries a broken link through a query, and not a refusal', async () => {
    // The wiring, end to end: the fetcher is the client's `apiGet`, the retry is
    // the QueryClient's, and the wait is zeroed so the test stays fast.
    const noWait = { retryDelay: () => 0 }

    const fetchMock = linkDown()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      createQueryClient().fetchQuery({
        queryKey: queryKeys.config(),
        queryFn: () => apiGet('/api/config'),
        ...noWait,
      }),
    ).rejects.toBeInstanceOf(TransportFailure)
    expect(fetchMock).toHaveBeenCalledTimes(1 + TRANSPORT_RETRIES)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(422, { detail: 'no such folder' })),
    )
    await expect(
      createQueryClient().fetchQuery({
        queryKey: queryKeys.fsTree('/srv/app'),
        queryFn: () => apiGet('/api/fs/tree'),
        ...noWait,
      }),
    ).rejects.toBeInstanceOf(EndpointRefusal)
  })
})

describe('the identity refusal', () => {
  // A 401 is not an endpoint refusal: it says *this tab* may not talk to the
  // server, so it is routed to the session seam and never reaches the caller as
  // a sentence to paint. Every other status keeps today's behaviour exactly.
  afterEach(() => {
    useSessionStore.getState().reset()
  })

  // A drop is not a value: it answers with no body at all, so it **throws** rather
  // than handing back `undefined` for the caller to check a schema against and
  // mistake for a server answer of its own.
  it('routes a 401 on a gated request to the seam, and drops it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(401, { detail: 'Invalid credentials' })),
    )

    const refusal = await apiGet('/api/config').catch((exc: unknown) => exc)

    expect(refusal).toBeInstanceOf(IdentityRefusal)
    // No body travelled, so no surface can paint the server's sentence from it.
    expect((refusal as IdentityRefusal).message).not.toContain('Invalid credentials')
    expect(useSessionStore.getState().refused).toBe(true)
    expect(useSessionStore.getState().signedIn).toBe(false)
  })

  it('routes a refused write the same way', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(401, { detail: 'Invalid credentials' })),
    )

    const refusal = await apiSend('/api/batch/lot/release', { prefix: 'p' }).catch(
      (exc: unknown) => exc,
    )

    expect(refusal).toBeInstanceOf(IdentityRefusal)
    expect(useSessionStore.getState().refused).toBe(true)
  })

  // The seam's one sign-out is one event, but every 401 after it is still dropped:
  // handing back a sentence for the *second* one is how the bar's line ended up
  // carrying the refusal the tab had already acted on.
  it('drops the refusals that follow the sign-out it already acted on', async () => {
    useSessionStore.getState().noteIdentityRefusal('/api/chat')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(401, { detail: 'Invalid credentials' })),
    )

    const refusal = await apiGet('/api/config').catch((exc: unknown) => exc)

    expect(refusal).toBeInstanceOf(IdentityRefusal)
    expect(useSessionStore.getState().refused).toBe(true)
  })

  it('never routes the login\u2019s own 401 \u2014 that is the form\u2019s line', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(401, { detail: 'Invalid credentials' })),
    )

    const refusal = await apiSend('/api/login', { user: 'admin', password: 'nope' }).catch(
      (exc: unknown) => exc,
    )

    expect(refusal).toBeInstanceOf(EndpointRefusal)
    expect((refusal as EndpointRefusal).message).toBe('Invalid credentials')
    expect(useSessionStore.getState().refused).toBe(false)
  })

  it('leaves a non-session refusal exactly as it was', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(422, { detail: 'no such folder' })),
    )

    const refusal = await apiGet('/api/fs/tree').catch((exc: unknown) => exc)

    expect(refusal).toBeInstanceOf(EndpointRefusal)
    expect((refusal as EndpointRefusal).status).toBe(422)
    expect((refusal as EndpointRefusal).message).toBe('no such folder')
    // A validation refusal is not a session event.
    expect(useSessionStore.getState().refused).toBe(false)
  })
})

describe('the workspace field', () => {
  it('is spelled once, and added once', () => {
    expect(WORKSPACE_QUERY_FIELD).toBe('workspace')
    expect(withWorkspace('/api/fs/tree', '/srv/app')).toBe('/api/fs/tree?workspace=%2Fsrv%2Fapp')
    expect(withWorkspace('/api/fs/tree?path=src', '/srv/app')).toBe(
      '/api/fs/tree?path=src&workspace=%2Fsrv%2Fapp',
    )
  })

  it('adds nothing for a tab that has not resolved its folder', () => {
    expect(withWorkspace('/api/workspace', '')).toBe('/api/workspace')
    expect(withWorkspace('/api/workspace', null)).toBe('/api/workspace')
  })
})

describe('the language the backend answers in', () => {
  // The header must ride with every request and carry the *active* language at
  // request time: a switch in the settings has to reach the next refusal.
  it('carries the active language on a read', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
        answer(200, {}),
    )
    vi.stubGlobal('fetch', fetchMock)

    await apiGet('/api/config')
    const [, init] = fetchMock.mock.calls[0] ?? []
    expect((init?.headers as Record<string, string>)['Accept-Language']).toBe(i18n.language)
  })

  it('carries it on a write, beside the content type', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
        answer(200, {}),
    )
    vi.stubGlobal('fetch', fetchMock)

    await apiSend('/api/fs/file', { path: 'a.ts', text: 'x' })
    const [, init] = fetchMock.mock.calls[0] ?? []
    const headers = init?.headers as Record<string, string>
    expect(headers['Accept-Language']).toBe(i18n.language)
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('follows a language switch immediately', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
        answer(200, {}),
    )
    vi.stubGlobal('fetch', fetchMock)

    await i18n.changeLanguage('fr')
    await apiGet('/api/config')
    const [, init] = fetchMock.mock.calls[0] ?? []
    expect((init?.headers as Record<string, string>)['Accept-Language']).toBe('fr')
    await i18n.changeLanguage('en')
  })
})

describe('parseResponse', () => {
  const schema = z.object({ models: z.array(z.object({ id: z.number() })) })

  it('returns the payload when it matches', () => {
    expect(parseResponse(schema, { models: [{ id: 1 }] })).toEqual({ models: [{ id: 1 }] })
  })

  it('names the field that broke instead of answering undefined', () => {
    const exc = (() => {
      try {
        parseResponse(schema, { models: [{ id: 'one' }] })
      } catch (thrown) {
        return thrown
      }
      throw new Error('the payload was accepted')
    })()
    expect(exc).toBeInstanceOf(ResponseShapeError)
    // The path of the field that broke, and what the schema wanted for it.
    const [issue] = (exc as ResponseShapeError).issues
    expect(issue).toBeDefined()
    expect(issue?.startsWith('models.0.id:')).toBe(true)
    expect(issue).toContain('number')
  })

  it('refuses a body that is not the shape at all', () => {
    expect(() => parseResponse(schema, null)).toThrow(ResponseShapeError)
  })
})
