import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { BatchDialog } from '../src/features/workbench/batch/BatchDialog'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { SESSION_HEADER } from '../src/shared/api/tab-session'
import { useAgentsStore } from '../src/store/agents'
import { useBackgroundStore } from '../src/store/background'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import { DONE, chatResponse, jsonResponse, resetChat } from './support/chat-harness'
import type {
  BatchTaskEntry,
  BatchTaskListing,
} from '../src/shared/api/schema/batch'

// ---------------------------------------------------------------------------
// The launch dialog's "Run in background" checkbox and the launch branch it
// selects: unchecked, the foreground flow is untouched; checked, Launch posts
// the server-side runner with the pins the tab holds. A server refusal lands
// on the still-open dialog's error line and nothing is held; acceptance closes
// the dialog and leaves the tab's foreground surface free.
// ---------------------------------------------------------------------------

const WORKSPACE = '/srv/proj'
const REFUSAL_SENTENCE = 'A batch is already running in background on this workspace'

const batch = () => useBatchStore.getState()

function taskEntry(number: number, name: string): BatchTaskEntry {
  return { number, name, size: 40, taskLocation: `todos/${name}`, heading: null }
}

function listingBody(
  overrides: { prefix?: string; tasks?: BatchTaskEntry[] } = {},
): BatchTaskListing {
  const tasks = overrides.tasks ?? []
  return {
    dir: 'todos',
    workspace: WORKSPACE,
    prefix: overrides.prefix ?? 'doc-',
    taskCount: Math.max(0, ...tasks.map((item) => item.number)),
    doneFolder: true,
    lot: null,
    lotNote: null,
    tasks,
    skipped: [],
    truncated: false,
  }
}

interface RecordedCall {
  url: string
  method: string
  body: unknown
  headers: Record<string, string>
}

/** What the background launch route answers from here on. */
let launchAnswer = jsonResponse({})

function stubRoutes(): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      calls.push({
        url: key,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      if (key.includes('/api/batch/background/launch')) return launchAnswer
      if (key.includes('/api/batch/background/progress')) return jsonResponse({ running: false })
      if (key.startsWith('/api/session')) return jsonResponse({ id: 'case-session' })
      // The foreground loop's task turn, answered with a completed reply.
      if (key.startsWith('/api/chat')) return chatResponse(DONE)
      if (key.startsWith('/api/workspace')) return jsonResponse({})
      if (key.startsWith('/api/batch/prefixes')) {
        return jsonResponse({
          dir: 'todos',
          workspace: WORKSPACE,
          doneFolder: true,
          prefixes: [{ prefix: 'doc-', tasks: 1, hasLot: true }],
        })
      }
      if (key.startsWith('/api/batch/tasks')) {
        const query = new URLSearchParams(key.split('?')[1] ?? '')
        return jsonResponse(
          listingBody({
            prefix: query.get('prefix') ?? 'doc-',
            tasks: [taskEntry(1, 'doc-01-a.md')],
          }),
        )
      }
      return jsonResponse({})
    }),
  )
  return calls
}

function reset(): void {
  launchAnswer = jsonResponse({})
  resetChat(WORKSPACE)
  useChatStore.setState({ phase: 'idle', messages: [], error: null })
  useBatchStore.setState({
    open: false,
    prefix: '',
    dir: 'todos',
    prefixes: [],
    prefixesLoading: false,
    listing: null,
    loading: false,
    error: null,
    runInBackground: false,
    active: false,
    status: 'idle',
    pinnedAgent: null,
    pinnedWorkspace: null,
  })
  useAgentsStore.setState({ current: 'doc-agent' })
  queryClient.clear()
  queryClient.setQueryData(queryKeys.agents(), {
    agents: [{ id: 'doc-agent', label: 'Doc', modelId: 'test-model', modelName: 'Test', mcpEnable: true }],
  })
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: { fedit: true, console: true },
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
}

beforeEach(reset)

afterEach(() => {
  cleanup()
  useBackgroundStore.getState().stopPolling()
  vi.unstubAllGlobals()
  queryClient.clear()
})

function renderDialog(): void {
  act(() => {
    useBatchStore.setState({ open: true })
  })
  render(
    <Providers>
      <BatchDialog />
    </Providers>,
  )
}

function checkbox(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: 'Run in background' }) as HTMLInputElement
}

// The dialog rendered and its open re-read run, a prefix chosen through the
// dropdown (which lists the lot), and Launch live over the fresh listing.
async function openReadyDialog(): Promise<RecordedCall[]> {
  const calls = stubRoutes()
  renderDialog()
  await act(async () => {
    await batch().refreshLot()
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Task lot' }), { target: { value: 'doc-' } })
  await waitFor(() =>
    expect(screen.getAllByTestId('batch-launch').every((b) => !b.hasAttribute('disabled'))).toBe(true),
  )
  return calls
}

describe('the checkbox', () => {
  it('renders unchecked, toggles the store, and is reset with the form', async () => {
    await openReadyDialog()

    expect(checkbox().checked).toBe(false)

    fireEvent.click(checkbox())
    expect(batch().runInBackground).toBe(true)

    act(() => {
      batch().closeDialog({ reset: true })
    })
    expect(batch().runInBackground).toBe(false)
  })

  it('is disabled exactly when the Launch button is', async () => {
    await openReadyDialog()
    // A prefix chosen, the lot listed, Launch live — and so is the choice.
    expect(screen.getByTestId('batch-launch')).toBeEnabled()
    expect(checkbox()).toBeEnabled()

    // The form falls back to nothing launchable: the choice goes inert with it.
    act(() => {
      useBatchStore.setState({ prefix: '', listing: null })
    })
    expect(screen.getByTestId('batch-launch')).toBeDisabled()
    expect(checkbox()).toBeDisabled()
  })
})

describe('Launch with the checkbox checked', () => {
  it('posts the launch route with the pins the tab holds and closes the dialog', async () => {
    launchAnswer = jsonResponse({
      workspace: WORKSPACE,
      prefix: 'doc-',
      folder: 'todos',
      taskCount: 1,
      status: 'running',
    })
    const calls = await openReadyDialog()
    act(() => {
      useBatchStore.setState({ runInBackground: true })
    })
    await act(async () => {
      await useBatchStore.getState().requestLaunch()
    })

    const launch = calls.find((call) => call.url.includes('/api/batch/background/launch'))
    expect(launch?.method).toBe('POST')
    expect(launch?.url).toContain(encodeURIComponent(WORKSPACE))
    expect(launch?.headers[SESSION_HEADER]).toBeTruthy()
    expect(launch?.body).toMatchObject({
      agentMode: 'doc-agent',
      mcpEnabled: ['fedit', 'console'],
      prefix: 'doc-',
      dir: 'todos',
    })
    expect(batch().open).toBe(false)
  })

  it('holds nothing the tab could keep pinned once the launch is done', async () => {
    launchAnswer = jsonResponse({
      workspace: WORKSPACE,
      prefix: 'doc-',
      folder: 'todos',
      taskCount: 1,
      status: 'running',
    })
    await openReadyDialog()
    act(() => {
      useBatchStore.setState({ runInBackground: true })
    })
    await act(async () => {
      await useBatchStore.getState().requestLaunch()
    })

    expect(batch().open).toBe(false)
    expect(batch().pinnedWorkspace).toBeNull()
    expect(batch().lotClaimHeld).toBeNull()
    // The foreground surface stays free: a background lot locks nothing here.
    expect(batch().active).toBe(false)
    expect(useChatStore.getState().lotActive).toBe(false)
  })

  it('a refusal lands on the still-open dialog and holds nothing', async () => {
    launchAnswer = jsonResponse({ detail: REFUSAL_SENTENCE }, false, 409)
    const calls = await openReadyDialog()
    act(() => {
      useBatchStore.setState({ runInBackground: true })
    })
    await act(async () => {
      await useBatchStore.getState().requestLaunch()
    })

    expect(screen.getByTestId('batch-error').textContent).toContain(REFUSAL_SENTENCE)
    expect(batch().open).toBe(true)
    expect(calls.some((call) => call.url.includes('/api/batch/lot/claim'))).toBe(false)
    expect(batch().active).toBe(false)
    expect(batch().pinnedWorkspace).toBeNull()
  })

  it('refuses before posting when the conversation is not empty', async () => {
    const calls = await openReadyDialog()
    act(() => {
      useBatchStore.setState({ runInBackground: true })
      useChatStore.setState({
        messages: [{ id: 'u1', role: 'user', raw: 'hello', streaming: false, images: [] }],
      })
    })
    await act(async () => {
      await useBatchStore.getState().requestLaunch()
    })

    expect(useChatStore.getState().error).toContain('empty thread')
    expect(calls.some((call) => call.url.includes('/api/batch/background/launch'))).toBe(false)
    expect(batch().open).toBe(true)
  })
})

describe('Launch with the checkbox unchecked', () => {
  it('stays the foreground flow: no background route, and the loop takes over', async () => {
    const calls = await openReadyDialog()
    // The foreground branch is the loop: it runs past this test's end, so it is
    // stopped before the assertions read the state.
    const launch = useBatchStore.getState().requestLaunch()
    await waitFor(() => expect(batch().active).toBe(true))
    useBatchStore.getState().clearLotRun()
    await launch

    // The foreground branch claims the folder's lot slot and never posts the
    // background launch route.
    expect(calls.some((call) => call.url.includes('/api/batch/background/launch'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/api/batch/lot/claim'))).toBe(true)
    // The tab is locked to the foreground lot, exactly as today.
    expect(batch().open).toBe(false)
  })
})
