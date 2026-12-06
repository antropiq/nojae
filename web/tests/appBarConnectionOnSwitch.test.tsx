import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

import { AppBar } from '../src/features/shell/AppBar'
import { Providers } from '../src/app/providers'
import { IDLE_CHAT, type BarChatState } from '../src/shared/domain/bar-state'
import { queryClient } from '../src/app/query-client'
import { setWorkspace, useWorkspaceStore } from '../src/store/workspace'
import { withWorkspace } from '../src/shared/api/client'
import { stubAudioPlayback } from './support/audio-stub'

// ---------------------------------------------------------------------------
// The brand line is the **store-level** answer, and the store is the install's.
//
// Servers, models and agents live in the settings store, so a tab moving to
// another folder changes none of them and the bar has nothing to re-read. What it
// shows is the store-level question — *is the store usable, and does it hold at
// least one model?* — and the sentence is the server's, shown verbatim.
//
// Whether *this* turn can run is deliberately left to the composer: that is where
// the agent is chosen and where the fix is one click away. One warning in two
// places would mean two sentences to keep in step.
//
// Asserted over a mounted AppBar rather than only on the read, because the
// subject is the rendered line.
// ---------------------------------------------------------------------------

const OLD_ROOT = '/w/oldproj'
const NEW_ROOT = '/w/newproj'

// A configured install: one model, so the bar says **nothing** — the model a turn
// runs on is the composer's answer and is named there.
const CONFIGURED = {
  models: [{ id: 1, name: 'llama-3.1-8b', serverId: 8, serverName: 'lab' }],
  store: { usable: true, sentence: null },
}

// An install with no model at all: the bar's one line.
const EMPTY_STORE = { models: [], store: { usable: true, sentence: null } }

// An unusable store: the server's own sentence, naming the path.
const UNUSABLE_SENTENCE = "nojae's settings store at /srv/nojae.db cannot be read."

function answers(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function refused(status: number, detail: string): Response {
  return { ok: false, status, json: async () => ({ detail }) } as Response
}

// The workspace read answers with the new root's own blocks. `/api/config`
// answers the *store's* catalogue, which a move does not change.
function stubApi(config: unknown = CONFIGURED): string[] {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      urls.push(key)
      if (key.startsWith('/api/config')) return answers(config)
      if (key.startsWith('/api/agents')) return answers({ agents: [] })
      if (key.startsWith('/api/workspace')) {
        return answers({
          workspace: NEW_ROOT,
          default: '/srv/app',
          policy: {
            state: 'existing',
            path: `${NEW_ROOT}/.nojae/read-write-policy.json`,
            error: null,
          },
          hubs: {
            mcp: { installed: true, built: false },
            lsp: { installed: true, built: false },
          },
        })
      }
      return answers({})
    }),
  )
  return urls
}

function configCalls(urls: readonly string[]): number {
  return urls.filter((url) => url.startsWith('/api/config')).length
}

/** The tab sits on the old root; the move gesture names the new one outright,
 *  as the Browse dialog's Apply does. */
function resetState() {
  useWorkspaceStore.setState({
    workspace: OLD_ROOT,
    installation: '/srv/app',
    loading: false,
    saving: false,
    error: null,
    policy: null,
    policyNote: null,
    poolRefusal: null,
    booted: true,
  })
}

function renderBar(chat: BarChatState = IDLE_CHAT) {
  return render(
    <Providers>
      <AppBar activeView="workbench" onSelectView={() => undefined} chat={chat} />
    </Providers>,
  )
}

function brandLine(): HTMLElement | null {
  return screen.queryByTestId('appbar-brand-line')
}

beforeEach(() => {
  stubAudioPlayback()
  resetState()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe('the brand connection line is the store-level answer', () => {
  // A configured install renders **no** connection line: the model a turn runs on
  // is the composer's answer, so the bar has nothing to add.
  it('a configured store says nothing under the brand', async () => {
    stubApi()
    renderBar()

    await waitFor(() => expect(queryClient.getQueryData(['config'])).toBeTruthy())
    expect(brandLine()).toBeNull()
  })

  // A running turn names no server and no model here: which model answers a
  // stream is the composer's answer, so a reply streaming leaves the brand alone.
  it('says nothing while a turn streams', async () => {
    stubApi()
    renderBar({ phase: 'answering' })

    // The brand line is the store-level answer: a streaming turn changes none of
    // it, so the line stays absent.
    await waitFor(() => expect(queryClient.getQueryData(['config'])).toBeTruthy())
    expect(brandLine()).toBeNull()
  })

  // The one app-level notice that replaces the per-workspace file blocks.
  it('an install with no model says so', async () => {
    stubApi(EMPTY_STORE)
    renderBar()

    await waitFor(() => expect(brandLine()?.textContent).toBe('no model configured'))
  })

  // The sentence is the server's: it names the path, and the bar translates
  // nothing. An unusable store answers the read with 422 and that sentence.
  it('an unusable store shows the server sentence verbatim', async () => {
    const urls = stubApi()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        urls.push(key)
        if (key.startsWith('/api/config')) return refused(422, UNUSABLE_SENTENCE)
        return answers({})
      }),
    )
    renderBar()

    await waitFor(() => expect(brandLine()?.textContent).toBe(UNUSABLE_SENTENCE))
    // A refusal is an answer: the browser asks once, and the sentence it got is
    // the one on screen.
    expect(configCalls(urls)).toBe(1)
  })

  // The store is install-scoped, so a tab moving to another folder re-reads
  // nothing and the bar's line does not move.
  it('a workspace switch does not re-read the connection', async () => {
    const urls = stubApi()
    renderBar()
    await waitFor(() => expect(queryClient.getQueryData(['config'])).toBeTruthy())
    const before = configCalls(urls)

    await setWorkspace(NEW_ROOT)

    expect(useWorkspaceStore.getState().workspace).toBe(NEW_ROOT)
    expect(configCalls(urls)).toBe(before)
    // The catalogue on screen is still the one the boot read answered with.
    expect(queryClient.getQueryData(['config'])).toEqual(CONFIGURED)
    // And the only folder-shaped request was the move itself.
    expect(urls.filter((url) => url.startsWith('/api/workspace'))).toEqual([
      withWorkspace('/api/workspace', NEW_ROOT),
    ])
  })

  // A refused move changes nothing at all — not the folder, and not the bar's
  // line. The refusal is the server's sentence, and the gesture that made it
  // (the Browse dialog) reads its own verdict from the store.
  it('a refused switch leaves the line alone', async () => {
    const refusal = 'Working location is not an existing directory: /srv/nope'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/config')) return answers(EMPTY_STORE)
        if (key.startsWith('/api/workspace')) return refused(422, refusal)
        return answers({})
      }),
    )

    renderBar()
    await waitFor(() => expect(brandLine()?.textContent).toBe('no model configured'))
    await setWorkspace(NEW_ROOT)

    expect(brandLine()?.textContent).toBe('no model configured')
    // The tab stayed where it was, and the verdict carries the refusal for the
    // surface that asked — the dialog's own line.
    expect(useWorkspaceStore.getState().workspace).toBe(OLD_ROOT)
    expect(useWorkspaceStore.getState().lastMove).toEqual({ ok: false, sentence: refusal })
    expect(screen.queryByTestId('appbar-location-note')).toBeNull()
  })
})
