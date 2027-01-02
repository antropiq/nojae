import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BACKGROUND_POLL_MS, useBackgroundStore } from '../src/store/background'
import { useAgentsStore } from '../src/store/agents'
import { useBatchStore } from '../src/store/batch'
import { useHubStore } from '../src/store/hubs'
import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { SESSION_HEADER } from '../src/shared/api/tab-session'
import {
  batchBackgroundLaunchAnswer,
  batchBackgroundProgressPayload,
  batchBackgroundStopAnswer,
} from '../src/shared/api/schema/batch'

// ---------------------------------------------------------------------------
// The tab's view of a background lot: the progress read it polls, the launch
// it posts with the pins the tab holds, and the one rule the feature rests on
// — the state belongs to the **workspace**, so two workspaces never share it.
// ---------------------------------------------------------------------------

const WORKSPACE = '/srv/proj'

const state = () => useBackgroundStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

const LAUNCH_SENTENCE = 'A batch is already running in background on this workspace'

function progressPayload(
  overrides: Partial<{
    documentationId: number
    lot: string
    taskTotal: number
    currentTask: string | null
    currentTaskPosition: number | null
    status: string
  }> = {},
) {
  return {
    running: true,
    documentationId: 7,
    lot: 'Checkout',
    agent: 'Test agent',
    taskTotal: 8,
    currentTask: 'do the thing',
    currentTaskPosition: 2,
    status: 'running',
    workspace: WORKSPACE,
    ...overrides,
  }
}

// Records every request (url + headers + parsed body) and answers each route
// from a per-path handler table. `/api/session` is always answered: the launch
// and the stop name the launching tab like the chat pair does.
function stubApi(
  handlers: Partial<
    Record<'progress' | 'launch' | 'stop', (body: unknown) => Response | Promise<Response>>
  > = {},
) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init: unknown) => {
      const href = String(url)
      if (href.includes('/api/session')) return jsonResponse({ id: 'case-session' })
      const request = init as RequestInit | undefined
      const headers = (request?.headers ?? {}) as Record<string, string>
      const body =
        typeof request?.body === 'string' ? (JSON.parse(request.body) as unknown) : undefined
      calls.push({ url: href, headers, body })
      for (const [route, handler] of Object.entries(handlers)) {
        if (href.includes(`/api/batch/background/${route}`)) {
          return (await handler(body)) ?? jsonResponse({})
        }
      }
      return jsonResponse(progressPayload())
    }),
  )
  return calls
}

function reset() {
  useBackgroundStore.getState().stopPolling()
  useBackgroundStore.setState({ progressWorkspace: null, progress: null })
  useBatchStore.setState({ lot: null, pinnedWorkspace: WORKSPACE })
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: { fedit: true, planner: true, other: false },
      loaded: true,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: {
      servers: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
  })
  useAgentsStore.setState({ current: 'ed-agent' })
  queryClient.clear()
  queryClient.setQueryData(queryKeys.agents(), {
    agents: [{ id: 'ed-agent', label: 'Ed', model: 'test-model', mcpEnable: true }],
  })
}

beforeEach(reset)

afterEach(() => {
  state().stopPolling()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  queryClient.clear()
})

describe('the progress schema', () => {
  it('parses the running answer with every status of the vocabulary', () => {
    for (const status of ['running', 'stopped', 'failed', 'aborted', 'finished']) {
      const parsed = batchBackgroundProgressPayload.parse(progressPayload({ status }))
      expect(parsed).toMatchObject({ running: true, status })
    }
  })

  it('parses the "nothing running here" answer', () => {
    expect(batchBackgroundProgressPayload.parse({ running: false })).toEqual({ running: false })
  })

  it('parses a running answer that names the specification it runs on', () => {
    expect(
      batchBackgroundProgressPayload.parse(progressPayload({ documentationId: 42 })),
    ).toMatchObject({ documentationId: 42 })
  })

  it('fails a malformed running answer', () => {
    const malformed = progressPayload()
    delete (malformed as { taskTotal?: unknown }).taskTotal
    expect(batchBackgroundProgressPayload.safeParse(malformed).success).toBe(false)
    // The specification the lot runs on is part of the answer, not an option.
    const unnamed = progressPayload()
    delete (unnamed as { documentationId?: unknown }).documentationId
    expect(batchBackgroundProgressPayload.safeParse(unnamed).success).toBe(false)
  })

  it('parses the launch and stop answers', () => {
    expect(
      batchBackgroundLaunchAnswer.parse({
        workspace: WORKSPACE,
        documentation: 7,
        title: 'Checkout',
        taskCount: 8,
        status: 'running',
      }),
    ).toMatchObject({ taskCount: 8 })
    expect(batchBackgroundStopAnswer.parse({ workspace: WORKSPACE, stopped: true })).toEqual({
      workspace: WORKSPACE,
      stopped: true,
    })
  })
})

describe('the progress read', () => {
  it('asks about the named workspace and keeps the answer', async () => {
    const calls = stubApi()

    await state().refresh(WORKSPACE)

    expect(calls.map((call) => call.url)).toEqual([
      `/api/batch/background/progress?workspace=${encodeURIComponent(WORKSPACE)}`,
    ])
    expect(state().progress).toMatchObject({
      lot: 'Checkout',
      taskTotal: 8,
      currentTaskPosition: 2,
      status: 'running',
    })
  })

  it('shows "nothing running here" as no progress', async () => {
    stubApi({ progress: () => jsonResponse({ running: false }) })

    await state().refresh(WORKSPACE)

    expect(state().progress).toBeNull()
  })

  it('holds the last answer through a broken read', async () => {
    stubApi()
    await state().refresh(WORKSPACE)
    expect(state().progress).not.toBeNull()

    stubApi({ progress: () => jsonResponse({ nope: true }) })
    await state().refresh(WORKSPACE)

    expect(state().progress).toMatchObject({ status: 'running' })
  })
})

describe('the poll', () => {
  it('reads once at once, then on the interval, and stops on demand', async () => {
    vi.useFakeTimers()
    const calls = stubApi()

    state().startPolling(WORKSPACE)
    await vi.waitFor(() => expect(calls.length).toBe(1))

    await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
    await vi.waitFor(() => expect(calls.length).toBe(2))

    state().stopPolling()
    await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS * 3)
    expect(calls.length).toBe(2)
  })

  it('re-reads only the workspace it was started on', async () => {
    vi.useFakeTimers()
    const calls = stubApi()

    state().startPolling('/srv/b')
    await vi.waitFor(() => expect(calls.length).toBe(1))
    await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
    await vi.waitFor(() => expect(calls.length).toBe(2))

    // Both reads were asked about — every one of them — the workspace the
    // poll belongs to, never another one's.
    const asked = calls.map((call) => call.url)
    expect(asked).toEqual([
      '/api/batch/background/progress?workspace=%2Fsrv%2Fb',
      '/api/batch/background/progress?workspace=%2Fsrv%2Fb',
    ])
    expect(state().progressWorkspace).toBe('/srv/b')
  })
})

describe('the launch', () => {
  it('posts the pins the server freezes, and the tab names itself', async () => {
    const calls = stubApi({
      launch: () =>
        jsonResponse({
          workspace: WORKSPACE,
          documentation: 7,
          title: 'Checkout',
          taskCount: 8,
          status: 'running',
        }),
      progress: () => jsonResponse({ running: false }),
    })

    const result = await state().launchBackground({ documentation: 7 })

    expect(result.ok).toBe(true)
    const launch = calls.find((call) => call.url.includes('/api/batch/background/launch'))
    expect(launch?.url).toBe(
      `/api/batch/background/launch?workspace=${encodeURIComponent(WORKSPACE)}`,
    )
    expect(launch?.headers[SESSION_HEADER]).toBeTruthy()
    expect(launch?.body).toMatchObject({
      mcpEnabled: ['fedit', 'planner'],
      documentation: 7,
    })
    // No agent travels on a lot launch: a lot runs as the built-in Task runner,
    // which the server resolves for itself, so this tab's selection is not a pin.
    expect(launch?.body).not.toHaveProperty('agentMode')
  })

  it('carries the lot big picture when the lot holds one', async () => {
    const calls = stubApi({
      launch: () =>
        jsonResponse({
          workspace: WORKSPACE,
          documentation: 7,
          title: 'Checkout',
          taskCount: 1,
          status: 'running',
        }),
      progress: () => jsonResponse({ running: false }),
    })
    useBatchStore.setState({
      lot: {
        id: 7,
        title: 'Checkout',
        status: 'taskified',
        bigPicture: { id: 7, title: 'The map', state: 'ready', content: 'the big picture' },
        tasks: [],
        taskCount: 0,
      },
    })

    await state().launchBackground({ documentation: 7 })

    const launch = calls.find((call) => call.url.includes('/api/batch/background/launch'))
    expect((launch?.body as { batchContext?: string }).batchContext).toBe('the big picture')
  })

  it('hands the refusal sentence back unchanged', async () => {
    stubApi({
      launch: () => jsonResponse({ detail: LAUNCH_SENTENCE }, false, 409),
      progress: () => jsonResponse({ running: false }),
    })

    const result = await state().launchBackground({ documentation: 7 })

    expect(result).toEqual({ ok: false, sentence: LAUNCH_SENTENCE })
  })

  // The pin question this slice used to ask — "can this tab name its agent?" —
  // is gone with the field: a lot runs as the built-in Task runner, so the server
  // resolves the agent and a tab with no selection launches like any other.
  it('posts with no agent selected, and names no agent in the body', async () => {
    const calls = stubApi({
      launch: () =>
        jsonResponse({
          workspace: WORKSPACE,
          documentation: 7,
          title: 'Checkout',
          taskCount: 1,
          status: 'running',
        }),
      progress: () => jsonResponse({ running: false }),
    })
    useAgentsStore.setState({ current: null })

    const result = await state().launchBackground({ documentation: 7 })

    expect(result.ok).toBe(true)
    const launch = calls.find((call) => call.url.includes('/launch'))
    expect(launch?.body).not.toHaveProperty('agentMode')
  })
})

describe('the stop', () => {
  it('posts the stop route for the named workspace', async () => {
    const calls = stubApi({
      stop: () => jsonResponse({ workspace: WORKSPACE, stopped: true }),
      progress: () => jsonResponse({ running: false }),
    })

    await state().stopBackground(WORKSPACE)

    const stop = calls.find((call) => call.url.includes('/api/batch/background/stop'))
    expect(stop?.url).toBe(`/api/batch/background/stop?workspace=${encodeURIComponent(WORKSPACE)}`)
    expect(stop?.headers[SESSION_HEADER]).toBeTruthy()
  })
})

describe('the state is per workspace', () => {
  it('holds one workspace view, and names the workspace its answer belongs to', async () => {
    stubApi()
    state().startPolling(WORKSPACE)
    await vi.waitFor(() => expect(state().progress).not.toBeNull())
    expect(state().progressWorkspace).toBe(WORKSPACE)

    // The tab moved to another workspace and re-read: the view is now that
    // workspace's answer, and nothing of the first one is mixed in.
    await state().refresh('/srv/other')

    expect(state().progressWorkspace).toBe('/srv/other')
    expect(state().progress).toMatchObject({ workspace: WORKSPACE })
  })
})
