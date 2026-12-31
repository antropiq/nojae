import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { ConnectionIndicator } from '../src/features/shell/ConnectionIndicator'
import { shouldRetryFailure } from '../src/shared/api/client'
import { queryKeys } from '../src/shared/api/keys'
import { useSessionStore } from '../src/shared/api/session-seam'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(() => {
  cleanup()
  useSessionStore.getState().reset()
})

// The real retry predicate, with the wait removed: sitting through a backoff a
// test is not testing buys a slow test, not a better one.
function testClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: shouldRetryFailure, retryDelay: () => 0 } },
  })
}

const HEALTHY = {
  status: 'ok',
  // A run booted without a credential: no sign-in is asked for.
  requiresAuth: false,
  boot: {
    host: '127.0.0.1',
    llmDebug: false,
    networkMaxRetry: 3,
    networkWaitFor: 5,
    lastSentMessageBuffer: 200,
    port: 8001,
    https: false,
  },
  // A run that is not serving TLS has no certificate to report on.
  certificate: { expiresOn: null, daysLeft: null, warning: null },
}

function answers(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

function linkDown(): typeof globalThis.fetch {
  return vi.fn(async () => {
    throw new TypeError('Failed to fetch')
  }) as unknown as typeof globalThis.fetch
}

function renderIndicator(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <ConnectionIndicator />
    </QueryClientProvider>,
  )
}

function indicator(): HTMLElement {
  return screen.getByTestId('connection-indicator')
}

describe('the connection indicator', () => {
  it('reads Connected when the backend answers its health probe', async () => {
    const fetchMock = vi.fn(async () => answers(200, HEALTHY))
    vi.stubGlobal('fetch', fetchMock)

    renderIndicator(testClient())

    // The probe is the only request: the client adds no budget of its own and
    // the QueryClient has nothing to retry against an answer.
    await waitFor(() => expect(indicator()).toHaveTextContent('Connected'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is a live region named by the state it shows', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers(200, HEALTHY)),
    )
    renderIndicator(testClient())

    // The convention's preference: a spec can reach this by role and name. The
    // tooltip that carries the reason must not steal that name.
    await waitFor(() => expect(screen.getByRole('status', { name: 'Connected' })).toBe(indicator()))
  })

  it('reads Disconnected when nothing answers, and keeps the transport sentence', async () => {
    vi.stubGlobal('fetch', linkDown())

    renderIndicator(testClient())

    await waitFor(() => expect(indicator()).toHaveTextContent('Disconnected'))
    expect(indicator().getAttribute('title')).toContain('could not reach the server')
  })

  it('reads Disconnected when the backend refuses, and keeps its own words', async () => {
    const fetchMock = vi.fn(async () => answers(503, { detail: 'store is opening' }))
    vi.stubGlobal('fetch', fetchMock)

    renderIndicator(testClient())

    await waitFor(() => expect(indicator()).toHaveTextContent('Disconnected'))
    expect(indicator()).toHaveAttribute('title', 'store is opening')
    // A refusal is an answer: the browser tries it once.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refuses to call a payload that broke its schema a live backend', async () => {
    // The schema is the contract. A `status` that is not the one the route
    // answers is a shape break, and a shape break is not a connection.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers(200, { status: 'warming' })),
    )

    renderIndicator(testClient())

    await waitFor(() => expect(indicator()).toHaveTextContent('Disconnected'))
    expect(indicator().getAttribute('title')).toContain('status')
  })

  it('follows the backend without a reload: down, then up again', async () => {
    const client = testClient()
    let up = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (up) return answers(200, HEALTHY)
        throw new TypeError('Failed to fetch')
      }),
    )

    renderIndicator(client)
    await waitFor(() => expect(indicator()).toHaveTextContent('Disconnected'))

    up = true
    // The bar re-asks on its own timer; invalidating is the same read that timer
    // fires, so the test does not sit through the interval.
    await client.invalidateQueries({ queryKey: queryKeys.health() })

    await waitFor(() => expect(indicator()).toHaveTextContent('Connected'))
  })
})

// The fourth state: the server is reachable but this caller is refused. The
// refused answer comes from the session seam — the probe alone cannot tell the
// two apart, since it answers 200 by design.
describe('the indicator while the caller is refused', () => {
  it('reads Authentication error while the probe answers, and never Connected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers(200, { ...HEALTHY, requiresAuth: true })),
    )
    // The gate asked of a tab with no sign-in: refused, whatever the probe says.
    useSessionStore.getState().noteRequiresAuth(true)

    renderIndicator(testClient())

    await waitFor(() => expect(indicator()).toHaveTextContent('Authentication error'))
    expect(screen.queryByText('Connected')).not.toBeInTheDocument()
    // The state is the accessible name, like every other state.
    expect(screen.getByRole('status', { name: 'Authentication error' })).toBe(indicator())
    // The tooltip carries the situation, and never names the credential.
    expect(indicator().getAttribute('title')).toContain('not signed in')
    expect(indicator().getAttribute('title')).not.toContain('Invalid credentials')
  })

  it('reads Authentication error after a mid-flight refusal the probe still answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers(200, HEALTHY)),
    )

    renderIndicator(testClient())
    await waitFor(() => expect(indicator()).toHaveTextContent('Connected'))

    // The sign-out under a running tab: the seam's refusal, the probe untroubled.
    useSessionStore.getState().noteIdentityRefusal('/api/chat')

    await waitFor(() => expect(indicator()).toHaveTextContent('Authentication error'))
    expect(screen.queryByText('Connected')).not.toBeInTheDocument()
  })

  it('returns to Connected once the sign-in is given', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers(200, HEALTHY)),
    )
    useSessionStore.getState().noteRequiresAuth(true)

    renderIndicator(testClient())
    await waitFor(() => expect(indicator()).toHaveTextContent('Authentication error'))

    useSessionStore.getState().noteSignedIn()

    await waitFor(() => expect(indicator()).toHaveTextContent('Connected'))
  })
})
