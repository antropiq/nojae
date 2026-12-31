import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { HEALTH_POLL_MS } from '../src/shared/api/queries'
import { queryKeys } from '../src/shared/api/keys'
import { useSessionStore } from '../src/shared/api/session-seam'
import { SESSION_HEADER, resetTabSession, tabSessionId } from '../src/shared/api/tab-session'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import { stubAudioPlayback } from './support/audio-stub'
import { DONE, chatResponse, jsonResponse, userTurn } from './support/chat-harness'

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
      lastSentMessageBuffer: 200,
      port: 8001,
      https: false,
    },
    certificate: { expiresOn: null, daysLeft: null, warning: null },
  }
}

/** The stub, with the login's answer: 401 unless the pair is the boot's.
 *
 * The stub keeps the tab's own session state: the mint hands out a fresh id,
 * a gated read answers only a tab that holds one, and the login sets it.
 * Dropping it (`dropCookie`) is exactly the process-restart sign-out that can
 * be forced on demand. */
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
      return jsonResponse({ detail: 'Invalid credentials' }, false, 401)
    }
    // The probe is the one read a signed-out tab may make — it is what lets the
    // screen learn the gate is on — so it answers for every caller, per caller:
    // a tab already holding the cookie reads the gate as answered, exactly as
    // the server answers it.
    if (key.startsWith('/api/health')) return jsonResponse(health(!hasCookie()))
    if (key.startsWith('/api/session')) {
      if (!hasCookie()) return jsonResponse({ detail: 'Invalid credentials' }, false, 401)
      sessionSeq += 1
      return jsonResponse({ id: `3f2a1c00-0000-4000-${String(sessionSeq).padStart(12, '0')}` })
    }
    // Everything else is the gate's business: a tab without the cookie is refused.
    if (!hasCookie()) return jsonResponse({ detail: 'Invalid credentials' }, false, 401)
    if (key.startsWith('/api/chat')) return chatResponse(DONE)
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
let fetchCalls: { url: string; headers: Record<string, string> }[] = []

beforeEach(() => {
  cookie = false
  fetchCalls = []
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
  const observed = backend.getMockImplementation() as (
    url: unknown,
    init?: RequestInit,
  ) => Promise<Response>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const headers = init?.headers
      const recorded: Record<string, string> =
        headers instanceof Headers
          ? Object.fromEntries(headers.entries())
          : Array.isArray(headers)
            ? Object.fromEntries(headers)
            : { ...(headers as Record<string, string> | undefined) }
      fetchCalls.push({ url: String(url), headers: recorded })
      return observed(url, init)
    }),
  )
  // The seam's sign-out hook: drop the cookie out from under the running app.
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
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
  queryClient.clear()
  useSessionStore.getState().reset()
})

/** Let the queued reads answer and the renders that follow them land.
 *
 * The re-ask promises settle on microtasks, and the query cache commits on
 * its own scheduler: the drain runs them through, not just the timer tick. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
  }
}

/** The health probe's own poll fires: the tab re-asks the gate, no reload. */
async function pollHealth(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_MS + 1)
  })
  await flush()
}

async function typeSignIn(user: string, password: string) {
  // The fields are MUI TextFields: the testid rides on the control's box, the
  // input it addresses is found through the field's own label.
  await userEvent.type(screen.getByLabelText('User'), user)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.click(screen.getByTestId('sign-in-submit'))
}

describe('the sign-in screen', () => {
  it('shows the sign-in screen while the gate is unanswered', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('sign-in-screen')).toBeInTheDocument()
    // The login is the visible surface: the form is the only thing to reach.
    expect(screen.getByLabelText('User')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })

  it('shows the server’s sentence on a wrong pair, and stays on the screen', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await screen.findByTestId('sign-in-screen')

    await typeSignIn('admin', 'nope')

    // The form's own line — the pair just typed — keeps today's behaviour.
    expect(await screen.findByTestId('sign-in-error')).toHaveTextContent('Invalid credentials')
    expect(screen.getByTestId('sign-in-screen')).toBeInTheDocument()
  })

  it('gives the app to the right pair', async () => {
    render(
      <Providers>
        <App />
      </Providers>,
    )
    await screen.findByTestId('sign-in-screen')

    await typeSignIn('admin', 'foo')

    // The login leaves the surface once the gate is answered; the app bar it
    // covered is there — it was never unmounted.
    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument(),
    )
  })

  it('stays in the app on a refresh when the cookie still holds', async () => {
    // The refreshed tab: already holding the cookie, so the probe answers the
    // gate as answered and the login screen never appears.
    cookie = true

    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()
  })

  it('never shows the screen at all when no sign-in is asked', async () => {
    // The gate is off: health says so, and the app renders as it always did.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/health')) return jsonResponse(health(false))
        return jsonResponse({})
      }),
    )

    render(
      <Providers>
        <App />
      </Providers>,
    )

    expect(await screen.findByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()
  })
})

// The session lifecycle: a tab that is already up discovers a refusal as
// *sign-out*, keeps its state, and returns whole after a sign-in. The
// sign-out is forced the way a process restart forces it — the cookie goes
// away and every gated request is now refused.
//
// The discovery is driven the way the app drives it: the tab makes a read
// (a send here), and the refusal or the refreshed probe answer reaches it.
// The probe's interval is the app's own wait, advanced rather than sat out.
describe('a tab that loses its sign-in', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  /** Boot a signed-in tab, settled. */
  async function bootSignedIn(): Promise<void> {
    cookie = true
    render(
      <Providers>
        <App />
      </Providers>,
    )
    // The gate's first answer is a promise, not a timer: one tick lands it
    // (the polling `findBy*` waits on timers fake timers froze).
    await flush()
    expect(screen.getByTestId('appbar')).toBeInTheDocument()
  }

  /** The sign-out under a running tab: a send (its mint refused), then the
   * probe's next poll — the two ways a running tab discovers it. */
  async function signOutUnderRunningTab(): Promise<void> {
    loseCookie()
    await useChatStore
      .getState()
      .send({ userMessages: [userTurn('refused')], agentMode: 'code' })
    await pollHealth()
    expect(screen.getByTestId('sign-in-screen')).toBeInTheDocument()
  }

  /** The pair goes into the form's controlled fields the way typing does. */
  function fillPair(userValue: string, passwordValue: string): void {
    const inputs = document.querySelectorAll<HTMLInputElement>('input')
    const [user, password] = [inputs[0], inputs[1]]
    if (!user || !password) throw new Error('the sign-in form is not on screen')
    // The fields are controlled; React reads the value through its own setter.
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(user, userValue)
    user.dispatchEvent(new Event('input', { bubbles: true }))
    setter?.call(password, passwordValue)
    password.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /** A sign-in without the typing: the form posts the pair as it holds it. */
  async function signInDirectly(): Promise<void> {
    // userEvent's delays are timers the suite froze; the pair goes in directly.
    fillPair('admin', 'foo')
    await act(async () => {
      screen.getByTestId('sign-in-submit').click()
    })
    await flush()
  }

  it('shows the sign-in state and keeps the transcript mounted', async () => {
    await bootSignedIn()
    useChatStore.setState({ messages: [userTurn('keep me')] })

    await signOutUnderRunningTab()

    // The shell was not swapped for the login: the transcript is still mounted.
    expect(screen.getByTestId('conversation-panel')).toBeInTheDocument()
    expect(screen.getByText('keep me')).toBeInTheDocument()
  })

  it('shows Authentication error on the sign-in screen’s slot, never Connected', async () => {
    await bootSignedIn()

    await signOutUnderRunningTab()

    // The indicator on the sign-in screen reads the refusal, and the bar's copy
    // behind the screen is refused too — no "Connected" anywhere while the tab
    // is refused.
    const screenEl = screen.getByTestId('sign-in-screen')
    const signs = screenEl.querySelectorAll('[data-testid="connection-indicator"]')
    expect(signs).toHaveLength(1)
    expect(signs[0]).toHaveTextContent('Authentication error')
    expect(signs[0]).toHaveAccessibleName('Authentication error')
    expect(screen.queryAllByText('Connected')).toHaveLength(0)
  })

  it('paints no other sign-in statement on the screen than the indicator', async () => {
    await bootSignedIn()

    await signOutUnderRunningTab()

    // The session's only statement is the indicator's label: the screen holds
    // one, and no "Invalid credentials" anywhere on the surface.
    const screenEl = screen.getByTestId('sign-in-screen')
    expect(screenEl.querySelectorAll('[data-testid="connection-indicator"]')).toHaveLength(1)
    expect(screen.queryAllByText('Invalid credentials')).toHaveLength(0)
    // The form is there, untouched, and has spoken nothing (no pair typed): its
    // reserved error row holds no text, so the indicator is the only statement.
    expect(screen.getByLabelText('User')).toBeInTheDocument()
    expect(screen.getByTestId('sign-in-error').textContent).toBe('')
  })

  it('keeps the form’s refused-attempt line while the screen shows the error', async () => {
    await bootSignedIn()

    await signOutUnderRunningTab()

    // The indicator already reads the refusal on the screen's slot — and so does
    // the bar's copy behind it.
    const refusedSigns = screen.getAllByRole('status', { name: 'Authentication error' })
    expect(refusedSigns).toHaveLength(2)

    // The form's line concerns the pair just typed: a rejected attempt still
    // says so, exactly as before. The pair goes in directly — userEvent's
    // delays are timers the suite froze.
    fillPair('admin', 'nope')
    await act(async () => {
      screen.getByTestId('sign-in-submit').click()
    })
    await flush()
    expect(screen.getByTestId('sign-in-error')).toHaveTextContent('Invalid credentials')
    // The refused tab is refused still, and the session statement did not move.
    expect(screen.getAllByRole('status', { name: 'Authentication error' })).toHaveLength(2)
  })

  it('never paints the refusal sentence from a session refusal', async () => {
    await bootSignedIn()

    await signOutUnderRunningTab()

    // The only place the sentence could land is the login form's own line,
    // which needs a typed pair — the app surface carries no "Invalid
    // credentials" anywhere, and nothing was queued for later painting.
    expect(screen.queryAllByText('Invalid credentials')).toHaveLength(0)
    expect(useChatStore.getState().error).toBeNull()
  })

  it('re-asks the failed reads after a sign-in, with a re-minted session id', async () => {
    await bootSignedIn()
    const mintedBefore = await tabSessionId()
    expect(mintedBefore).not.toBeNull()

    // Sign out, discover it, then sign in again through the form.
    await signOutUnderRunningTab()
    await signInDirectly()

    expect(screen.getByTestId('appbar')).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-screen')).not.toBeInTheDocument()

    // The failed reads are re-asked: the install config comes back whole.
    await pollHealth()
    await vi.waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.config())).toMatchObject({
        models: [{ name: 'llama-3.1-8b' }],
      }),
    )

    // The tab carries a usable, re-minted id: a turn after the sign-in is
    // addressed with one, and it is not the id minted before the sign-out.
    const mintedAfter = await tabSessionId()
    expect(mintedAfter).not.toBeNull()
    expect(mintedAfter).not.toBe(mintedBefore)

    await useChatStore.getState().send({ userMessages: [userTurn('after')], agentMode: 'code' })
    await flush()
    // The turn after the sign-in is the last chat post, and it carries the
    // re-minted id — not the one the refused turn posted with.
    const chatPosts = fetchCalls.filter((call) => call.url.startsWith('/api/chat'))
    const last = chatPosts[chatPosts.length - 1]
    expect(last?.headers[SESSION_HEADER]).toBe(mintedAfter)
  })

  it('stops painting the sentence for a non-session refusal too', async () => {
    // A validation refusal is not a session event: its server sentence still
    // surfaces exactly as before, and the tab stays signed in. The refusal is
    // raised by the boot read itself, so it is deterministic.
    const workspaceRefusal = vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/health')) return jsonResponse(health(false))
      if (key.startsWith('/api/workspace')) {
        return jsonResponse({ detail: 'no such folder' }, false, 422)
      }
      return jsonResponse({})
    })
    vi.stubGlobal('fetch', workspaceRefusal)

    render(
      <Providers>
        <App />
      </Providers>,
    )
    // The stub is the one the app booted with, so the boot read is refused 422.
    await vi.waitFor(() =>
      expect(useWorkspaceStore.getState().error).toBe('no such folder'),
    )
    expect(useSessionStore.getState().refused).toBe(false)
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
