import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { storeLineOf } from '../src/features/shell/install-reads'
import { i18n } from '../src/shared/i18n'
import { EndpointRefusal } from '../src/shared/api/client'
import { useSessionStore } from '../src/shared/api/session-seam'
import { resetTabSession } from '../src/shared/api/tab-session'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import { stubAudioPlayback } from './support/audio-stub'
import { chatResponse, jsonResponse, userTurn } from './support/chat-harness'

// The rule the app surface holds after a sign-out: one refusal sentence, one
// statement — the indicator's label. The bar's brand line, the bar's location
// note and the composer's error line never carry the identity case, while a
// **non-identity** failure of the same reads keeps painting the server's
// sentence verbatim, exactly as it always did.
//
// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

const REFUSAL_SENTENCE = 'Invalid credentials'

/** A health payload for a run booted with `requiresAuth`. */
function health(requiresAuth: boolean) {
  return {
    status: 'ok',
    requiresAuth,
    boot: {
      host: '127.0.0.1',
      llmDebug: false,
      networkMaxRetry: 3,
      networkWaitFor: 5,
      lastSentMessageBuffer: 200,
      port: 8001,
      https: false,
    },
    certificate: { expiresOn: null, daysLeft: null, warning: null },
  }
}

/** The stub, with the login's answer: 401 unless the pair is the boot's.
 *
 * The stub keeps the tab's own session state: the mint hands out a fresh id, a
 * gated read answers only a tab that holds one, and the login sets it. Dropping
 * it is exactly the process-restart sign-out that can be forced on demand. */
interface BackendState {
  hasCookie: () => boolean
  dropCookie: () => void
}

function gatedBackend({ hasCookie, dropCookie }: BackendState) {
  let sessionSeq = 0
  return vi.fn(async (url: unknown, init?: RequestInit) => {
    const key = String(url)
    if (key.startsWith('/api/login')) {
      const body = JSON.parse(String(init?.body)) as { user: string; password: string }
      if (body.user === 'admin' && body.password === 'foo') {
        dropCookie()
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ detail: REFUSAL_SENTENCE }, false, 401)
    }
    // The probe is the one read a signed-out tab may make: per caller.
    if (key.startsWith('/api/health')) return jsonResponse(health(!hasCookie()))
    if (key.startsWith('/api/session')) {
      if (!hasCookie()) return jsonResponse({ detail: REFUSAL_SENTENCE }, false, 401)
      sessionSeq += 1
      return jsonResponse({ id: `3f2a1c00-0000-4000-${String(sessionSeq).padStart(12, '0')}` })
    }
    // Everything else is the gate's business: a tab without the cookie is refused.
    if (!hasCookie()) return jsonResponse({ detail: REFUSAL_SENTENCE }, false, 401)
    if (key.startsWith('/api/chat')) return chatResponse('')
    if (key.startsWith('/api/config')) {
      return jsonResponse({
        models: [{ id: 1, name: 'llama-3.1-8b', serverId: 8, serverName: 'lab' }],
        store: { usable: true, sentence: null },
      })
    }
    if (key.startsWith('/api/agents')) return jsonResponse({ agents: [] })
    if (key.startsWith('/api/workspace')) {
      return jsonResponse({
        workspace: '/srv/app',
        default: '/srv/app',
        policy: null,
        hubs: {
          mcp: { installed: true, built: false },
          lsp: { installed: true, built: false },
        },
      })
    }
    return jsonResponse({})
  })
}

// The stub's own view of this tab's cookie. `loseCookie` is the on-demand
// sign-out: whatever the client believed, the server now refuses it.
let cookie = false
let loseCookie = () => {}

beforeEach(() => {
  cookie = false
  // A fresh case is a fresh page load: no id held, no mint in flight.
  resetTabSession()
  window.localStorage.clear()
  window.sessionStorage.clear()
  useSessionStore.getState().reset()
  useChatStore.getState().reset({ refetchHubs: false })
  // The bar carries the sound toggle, and jsdom has no media playback.
  stubAudioPlayback()
  const backend = gatedBackend({
    hasCookie: () => cookie,
    dropCookie: () => {
      cookie = true
    },
  })
  vi.stubGlobal('fetch', backend)
  loseCookie = () => {
    cookie = false
  }
  useWorkspaceStore.setState({
    workspace: '',
    loading: false,
    saving: false,
    error: null,
    policyNote: null,
    poolRefusal: null,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
  queryClient.clear()
  useSessionStore.getState().reset()
})

/** Let the queued reads answer and the renders that follow them land. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

describe('a signed-out tab paints the refusal nowhere', () => {
  it('keeps all three lines empty of it, the indicator alone saying so', async () => {
    // Boot signed in and settled: the bar's reads answered.
    cookie = true
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await flush()
    expect(screen.getByTestId('appbar')).toBeInTheDocument()

    // The sign-out under the running tab, discovered the way the app discovers
    // it: a send whose request the server now refuses.
    loseCookie()
    await useChatStore
      .getState()
      .send({ userMessages: [userTurn('refused')], agentMode: 'code' })
    await flush()

    // The tab is refused, and the three lines that could carry the server's
    // sentence carry nothing: the only sign-in statement is the indicator's.
    expect(useSessionStore.getState().refused).toBe(true)
    expect(screen.queryAllByText(REFUSAL_SENTENCE)).toHaveLength(0)
    expect(screen.queryByTestId('appbar-brand-line')).not.toBeInTheDocument()
    expect(screen.queryByTestId('appbar-location-note')).not.toBeInTheDocument()
    expect(screen.queryByTestId('composer-error')).not.toBeInTheDocument()
    expect(useChatStore.getState().error).toBeNull()
    // The session's one statement is the indicator's label — the form is
    // untouched and has spoken nothing (no pair was typed).
    expect(screen.getAllByRole('status', { name: 'Authentication error' }).length).toBeGreaterThan(0)
  })
})

describe('a non-identity failure keeps painting the server’s sentence', () => {
  /** One refusal of one route, with everything else answered plain. The mint
   * still answers with an id, so a turn is never refused for lack of one. */
  function stubRefusing(match: (url: string) => boolean, status: number, detail: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (match(key)) return jsonResponse({ detail }, false, status)
        if (key.startsWith('/api/session')) return jsonResponse({ id: 'a-usable-session-id' })
        return jsonResponse({})
      }),
    )
  }

  it('the install config read’s store line', async () => {
    // The bar's line is the read's own sentence: verbatim, as it always was.
    const detail = "nojae's settings store cannot be read."
    const refusal = new EndpointRefusal(422, { detail }, detail)
    expect(storeLineOf({ data: undefined, error: refusal }, i18n.t(['appbar', 'noModelConfigured']))).toBe(detail)
  })

  it('the install config read, on the bar itself', async () => {
    stubRefusing((key) => key.startsWith('/api/config'), 422, 'the settings store is unreadable')
    render(
      <Providers>
        <App />
      </Providers>,
    )
    expect(await screen.findByTestId('appbar-brand-line')).toHaveTextContent(
      'the settings store is unreadable',
    )
    // And this failure is not a session event: the tab is not refused.
    expect(useSessionStore.getState().refused).toBe(false)
  })

  it('the workspace boot read, on the bar’s location note', async () => {
    stubRefusing((key) => key.startsWith('/api/workspace'), 422, 'no such folder')
    render(
      <Providers>
        <App />
      </Providers>,
    )
    expect(await screen.findByTestId('appbar-location-note')).toHaveTextContent('no such folder')
    expect(useSessionStore.getState().refused).toBe(false)
  })

  it('a refused chat turn still lands in the composer’s error line', async () => {
    stubRefusing((key) => key.startsWith('/api/chat'), 422, 'no model configured')
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await flush()
    expect(screen.getByTestId('appbar')).toBeInTheDocument()

    await useChatStore
      .getState()
      .send({ userMessages: [userTurn('hello')], agentMode: 'code' })
    await flush()

    expect(await screen.findByTestId('composer-error')).toHaveTextContent('no model configured')
    expect(useSessionStore.getState().refused).toBe(false)
  })
})
