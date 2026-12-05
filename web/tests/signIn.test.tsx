import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useWorkspaceStore } from '../src/store/workspace'
import { stubAudioPlayback } from './support/audio-stub'
import { jsonResponse } from './support/chat-harness'

// The sign-in gate: the login screen is the whole surface while a gated run has
// not been answered, and the app appears once the cookie is set. The gate is
// driven through the health probe's `requiresAuth` — the fact the server
// publishes — and the login through `POST /api/login`; the refusal the screen
// shows is the server's sentence, never a count or a diagnosis.
//
// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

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
      port: 8001,
      https: false,
    },
    certificate: { expiresOn: null, daysLeft: null, warning: null },
  }
}

/** The stub, with the login's answer: 401 unless the pair is the boot's. */
function gatedBackend({ signedIn }: { signedIn: () => boolean }) {
  return vi.fn(async (url: unknown, init?: RequestInit) => {
    const key = String(url)
    if (key.startsWith('/api/login')) {
      const body = JSON.parse(String(init?.body)) as { user: string; password: string }
      if (body.user === 'admin' && body.password === 'foo') {
        signedIn()
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ detail: 'Invalid credentials' }, false, 401)
    }
    // The probe is the one read a signed-out tab may make — it is what lets the
    // screen learn the gate is on — so it answers for every caller, per caller:
    // a tab already holding the cookie reads the gate as answered, exactly as
    // the server answers it.
    if (key.startsWith('/api/health')) return jsonResponse(health(!signedIn()))
    // Everything else is the gate's business: a signed-out tab is refused.
    if (!signedIn()) {
      return jsonResponse({ detail: 'Invalid credentials' }, false, 401)
    }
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

let signedIn = false

beforeEach(() => {
  signedIn = false
  window.localStorage.clear()
  window.sessionStorage.clear()
  // The bar carries the sound toggle, and jsdom has no media playback.
  stubAudioPlayback()
  vi.stubGlobal('fetch', gatedBackend({ signedIn: () => signedIn }))
  useWorkspaceStore.setState({
    workspace: '',
    field: '',
    loading: false,
    saving: false,
    error: null,
    policyNote: null,
    poolRefusal: null,
    toolsRestarting: false,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
  queryClient.clear()
})

async function typeSignIn(user: string, password: string) {
  // The fields are MUI TextFields: the testid rides on the control's box, the
  // input it addresses is found through the field's own label.
  await userEvent.type(screen.getByLabelText('User'), user)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByTestId('sign-in-submit'))
}

describe('the sign-in screen', () => {
  it('is the whole surface while the gate is unanswered', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('sign-in-screen')).toBeInTheDocument()
    // No app bar: the login takes all the space, the bar included.
    expect(screen.queryByTestId('appbar')).not.toBeInTheDocument()
  })

  it('shows the server’s sentence on a wrong pair, and stays on the screen', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await screen.findByTestId('sign-in-screen')

    await typeSignIn('admin', 'nope')

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials')
    expect(screen.getByTestId('sign-in-screen')).toBeInTheDocument()
    expect(screen.queryByTestId('appbar')).not.toBeInTheDocument()
  })

  it('gives the app to the right pair, and asks nothing before it', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await screen.findByTestId('sign-in-screen')

    // A signed-out tab has nothing to mint and no folder to resolve.
    expect(screen.queryByTestId('appbar')).not.toBeInTheDocument()

    await typeSignIn('admin', 'foo')

    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()
  })

  it('stays in the app on a refresh when the cookie still holds', async () => {
    // The refreshed tab: already holding the cookie, so the probe answers the
    // gate as answered and the login screen never appears.
    signedIn = true

    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()
  })

  it('never shows the screen at all when no sign-in is asked', async () => {
    vi.stubGlobal('fetch', gatedBackend({ signedIn: () => true }))
    // The gate is off: health says so, and the app renders as it always did.
    const backend = vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/health')) return jsonResponse(health(false))
      return jsonResponse({})
    })
    vi.stubGlobal('fetch', backend)

    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()
  })
})

describe('the login post', () => {
  it('carries the pair the screen holds', async () => {
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const key = String(url)
        if (key.startsWith('/api/login')) {
          // The body is read once and kept: the assertion below reads what the
          // screen actually posted, not the fetch call's own bookkeeping.
          posts.push(String(init?.body))
          return jsonResponse({ ok: true })
        }
        return jsonResponse(health(true))
      }),
    )

    render(
      <Providers>
        <App />
      </Providers>,
    )
    await screen.findByTestId('sign-in-screen')
    await typeSignIn('admin', 'foo')

    await waitFor(() => expect(posts.length).toBeGreaterThan(0))
    const body = JSON.parse(posts[0] ?? '{}') as { user: string; password: string }
    expect(body).toEqual({ user: 'admin', password: 'foo' })
  })
})
