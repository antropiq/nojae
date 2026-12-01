import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

import { AppBar } from '../src/features/shell/AppBar'
import { Providers } from '../src/app/providers'
import { IDLE_CHAT, type BarBatchState, type BarChatState } from '../src/features/shell/bar-state'
import { queryKeys } from '../src/shared/api/keys'
import { runningOnLine } from '../src/shared/domain/running-line'
import { queryClient } from '../src/app/query-client'
import { useWorkspaceStore } from '../src/store/workspace'
import { stubAudioPlayback } from './support/audio-stub'

// ---------------------------------------------------------------------------
// The brand's gray line, which describes the **running** turn instead of the
// install: `Running <model> on <server>`, for as long as a reply streams.
//
// The old sentence named the host the app was reached on and every model the
// install held — information the agent carries now, so it can only be answered
// once a turn is actually running on one agent. Hence the two rules asserted
// here: the line appears with the stream and disappears with it, and it names
// the agent the turn was **sent** as (`chat.agentMode`, recorded when the
// request opened), never the composer's current selection — a dropdown moved
// mid-reply, or a lot running under its own pin, must not make the bar name a
// stranger to the stream.
//
// The names are the server's throughout: `modelName` from the agent row, and
// the server from the model that row points at in `GET /api/config`'s list.
// ---------------------------------------------------------------------------

const MODELS = [
  { id: 1, name: 'qwen-3.8-flash-next_iq3_s', serverId: 7, serverName: 'hpz' },
  { id: 2, name: 'llama-3.1-8b', serverId: 8, serverName: 'lab' },
]

const AGENTS = [
  { id: 'code', label: 'Code', modelId: 1, modelName: 'qwen-3.8-flash-next_iq3_s' },
  { id: 'chat', label: 'Chat', modelId: 2, modelName: 'llama-3.1-8b' },
  { id: 'bare', label: 'Bare', modelId: null, modelName: null },
]

describe('runningOnLine: the rule behind the line', () => {
  it('names the model and its server', () => {
    expect(runningOnLine(AGENTS[0], MODELS)).toBe('Running qwen-3.8-flash-next_iq3_s on hpz')
    expect(runningOnLine(AGENTS[1], MODELS)).toBe('Running llama-3.1-8b on lab')
  })

  it('says nothing for an agent with no model', () => {
    expect(runningOnLine(AGENTS[2], MODELS)).toBeNull()
    expect(runningOnLine(null, MODELS)).toBeNull()
  })

  // The row names a model the catalogue no longer holds (a server deleted in
  // another tab): the agent row's own resolved name is still the truth about the
  // turn, but there is no server to name — so the server half is dropped rather
  // than guessed at.
  it('keeps the model name when only the server is unknown', () => {
    const row = { modelId: 99, modelName: 'orphan-model' }
    expect(runningOnLine(row, MODELS)).toBe('Running orphan-model')
  })

  // Nothing trustworthy to name: the bar stays silent instead of inventing a
  // model, which is the same refusal the composer's gate makes. A catalogue that
  // never loaded still has the agent row's name to go by.
  it('says nothing when no name can be resolved', () => {
    expect(runningOnLine({ modelId: 99, modelName: null }, MODELS)).toBeNull()
    expect(runningOnLine({ modelId: 99 }, [])).toBeNull()
    expect(runningOnLine(AGENTS[0], undefined)).toBe('Running qwen-3.8-flash-next_iq3_s')
  })
})

// -- the rendered line --------------------------------------------------------

type StoreState = { usable: boolean; sentence: string | null }

function answers(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function refused(status: number, detail: string): Response {
  return { ok: false, status, json: async () => ({ detail }) } as Response
}

/** The bar's three reads, answered from one stub. */
function stubBackend({
  models = MODELS,
  store = { usable: true, sentence: null } as StoreState,
  agents = AGENTS,
}: {
  models?: typeof MODELS
  store?: StoreState
  agents?: typeof AGENTS
} = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/config')) {
        return store.usable
          ? answers({ models, store })
          : refused(422, store.sentence ?? 'the store cannot be read')
      }
      if (key.startsWith('/api/agents')) return answers({ agents })
      if (key.startsWith('/api/health')) {
        return answers({
          status: 'ok',
          boot: { llmDebug: false, networkMaxRetry: 3, networkWaitFor: 5, port: 8001 },
        })
      }
      return answers({})
    }),
  )
}

function streamingAs(agentMode: string | null): BarChatState {
  return { phase: 'answering', agentMode }
}

function renderBar({
  chat = IDLE_CHAT,
  batch = { active: false, status: 'idle' } as BarBatchState,
}) {
  return render(
    <Providers>
      <AppBar activeView="workbench" onSelectView={() => undefined} chat={chat} batch={batch} />
    </Providers>,
  )
}

function brandLine(): HTMLElement | null {
  return screen.queryByTestId('appbar-brand-line')
}

async function lineText(): Promise<string | null> {
  await waitFor(() => expect(brandLine()).not.toBeNull())
  return brandLine()?.textContent ?? null
}

beforeEach(() => {
  // The bar carries the sound toggle, and jsdom has no media playback.
  stubAudioPlayback()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
  useWorkspaceStore.setState({
    workspace: '/srv/app',
    field: '/srv/app',
    loading: false,
    saving: false,
    error: null,
    policyNote: null,
    poolRefusal: null,
    toolsRestarting: false,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe('the brand line names the running model, for the length of the stream', () => {
  it('is absent while nothing streams', async () => {
    stubBackend()
    renderBar({ chat: IDLE_CHAT })

    // The catalogue answers (so the absence is a decision, not a missing read),
    // and a configured install says nothing: the model a turn runs on is the
    // composer's answer.
    await waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.config())).toHaveProperty(
        'models.length',
        MODELS.length,
      ),
    )
    expect(brandLine()).toBeNull()
  })

  it('appears with the stream, naming that turn model and server', async () => {
    stubBackend()
    renderBar({ chat: streamingAs('code') })

    expect(await lineText()).toBe('Running qwen-3.8-flash-next_iq3_s on hpz')
  })

  // The other half of the request: the line is about a live turn, so a finished
  // model's name must not stay on screen as if it were current.
  it('is gone again when the reply ends', async () => {
    stubBackend()
    const view = renderBar({ chat: streamingAs('code') })
    await lineText()

    view.rerender(
      <Providers>
        <AppBar
          activeView="workbench"
          onSelectView={() => undefined}
          chat={{ phase: 'idle', agentMode: null }}
          batch={{ active: false, status: 'idle' }}
        />
      </Providers>,
    )

    await waitFor(() => expect(brandLine()).toBeNull())
  })

  // The reason the line reads the agent the turn was sent as rather than a
  // selection: the composer may be moved while a reply streams, and that change
  // reaches no turn in flight. The bar holds no selection at all — the only agent
  // it can name is the one the request carried — so the row the list leads with
  // must never be the answer.
  it('names the turn agent, not the row the list leads with', async () => {
    stubBackend()
    renderBar({ chat: streamingAs('chat') })

    expect(await lineText()).toBe('Running llama-3.1-8b on lab')
  })

  // A lot runs every task under its own pin, and that pin is the agent its turns
  // carry — the line reads it too, because it reads the sent agent.
  it('names the agent a batch turn was sent as', async () => {
    stubBackend()
    renderBar({ chat: streamingAs('chat'), batch: { active: true, status: 'running' } })

    expect(await lineText()).toBe('Running llama-3.1-8b on lab')
  })

  // An agent whose row has no model cannot run, so no stream can be running on
  // one; the bar has nothing to say either way.
  it('says nothing for a turn whose agent has no model', async () => {
    stubBackend()
    renderBar({ chat: streamingAs('bare') })

    await waitFor(() => expect(queryClient.getQueryData(queryKeys.agents())).toBeTruthy())
    expect(brandLine()).toBeNull()
  })

  // A turn that carries no agent names no model. Resolving the id through the
  // list is the only path the bar has, so a missing id cannot be credited with
  // whatever row the list happens to lead with.
  it('says nothing for a turn that carries no agent', async () => {
    stubBackend()
    renderBar({ chat: { phase: 'answering', agentMode: null } })

    await waitFor(() => expect(queryClient.getQueryData(queryKeys.agents())).toBeTruthy())
    expect(brandLine()).toBeNull()
  })

  // The store-level problem keeps its line: it is the thing to fix before any
  // turn can run, and the bar has room for one line only.
  it('yields to the store sentence', async () => {
    stubBackend({
      models: [],
      store: { usable: false, sentence: 'store is broken' },
    })
    renderBar({ chat: streamingAs('code') })

    expect(await lineText()).toBe('store is broken')
  })
})
