import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { BACKGROUND_POLL_MS, useBackgroundStore } from '../src/store/background'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type {
  BatchBackgroundLotStatus,
  BatchBackgroundTraceFrame,
  BatchBackgroundTracePayload,
} from '../src/shared/api/schema/batch'
import type { PlannerTreePayload } from '../src/shared/api/schema/planner'

// The spy window as a tail: it follows the run while it is open, says in place how
// the run ended, and asks nothing once it is closed.

const FOLDER = '/w/planner'
const STAMP = '2027-01-01T09:00:00+00:00'
const LOT = 'The traced lot'

const TRACE_URL = '/api/batch/background/trace'
const DIALOG = 'planner-spy-dialog'
const SPY = 'planner-toolbar-spy'

const frame = (kind: string, text: string): BatchBackgroundTraceFrame => ({
  task: 1,
  kind,
  text: JSON.stringify({ event: kind, text }),
})

const OPENING: BatchBackgroundTraceFrame[] = [frame('token', 'first'), frame('token', 'second')]
const THIRD = frame('tool_call', 'third')

type Trace = Extract<BatchBackgroundTracePayload, { present: true }>

function trace(overrides: Partial<Trace> = {}): BatchBackgroundTracePayload {
  return {
    present: true,
    workspace: FOLDER,
    documentation: 5,
    lot: LOT,
    taskTotal: 2,
    currentTaskPosition: 2,
    status: 'running',
    frames: OPENING,
    dropped: 0,
    ...overrides,
  }
}

const TREE: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    {
      id: 5,
      title: 'Running work',
      status: 'in_progress',
      updatedAt: STAMP,
      contentSize: 40,
      taskCount: 1,
      hasConversation: false,
      bigPicture: { id: 101, title: 'The map', state: 'ready' },
      tasks: [{ id: 102, position: 1, title: 'The reads', state: 'on_going', contentSize: 8 }],
    },
  ],
}

/** The catalogue's own ending sentences, so the test reads the app's words. */
const ENDINGS: Record<Exclude<BatchBackgroundLotStatus, 'running'>, string> = {
  stopped: 'Batch stopped.',
  failed: 'Batch failed — a turn did not complete.',
  aborted: 'Batch aborted — a task stayed unmoved after the retries.',
  finished: 'Batch finished.',
}

let traceBody: BatchBackgroundTracePayload = trace()
const urls: string[] = []

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response
}

function stubFetch(): void {
  urls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const href = String(url)
      urls.push(href)
      if (href.includes(TRACE_URL)) return answer(200, traceBody)
      if (href.includes('/api/planner/tree')) return answer(200, TREE)
      return answer(404, { detail: 'unexpected request' })
    }),
  )
}

const traceReads = (): number => urls.filter((url) => url.includes(TRACE_URL)).length

/** The workspace's background slice, holding a lot running on the traced lot. */
function runningLot(): void {
  act(() => {
    useBackgroundStore.setState({
      progressWorkspace: FOLDER,
      progress: {
        running: true,
        documentationId: 5,
        lot: LOT,
        agent: 'task',
        taskTotal: 2,
        currentTask: null,
        currentTaskPosition: 2,
        status: 'running',
        workspace: FOLDER,
      },
    })
  })
}

/** Mount the shell, then raise the window on the In progress specification. */
async function mountAndSpy(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
    await vi.advanceTimersByTimeAsync(0)
  })
  act(() => {
    usePlannerStore.getState().select({ kind: 'documentation', id: 5 })
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId(SPY))
    await vi.advanceTimersByTimeAsync(0)
  })
  screen.getByTestId(DIALOG)
}

/** Let the clock pass whole ticks, asking the user nothing. */
async function ticks(count: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS * count)
  })
}

/** Let the clock pass a tick and the render that follows it land on screen. */
async function onTheTick(until: () => void): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
  })
  await vi.waitFor(until)
}

const statusLine = (): string => screen.getByTestId('planner-spy-status').textContent ?? ''
const outputText = (): string => screen.getByTestId('planner-spy-output').textContent ?? ''

beforeEach(() => {
  traceBody = trace()
  vi.useFakeTimers()
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  usePlannerStore.setState({
    expanded: { '': true },
    selected: null,
    rootSelected: false,
    archivePrompt: null,
    spyPrompt: null,
  })
  useBackgroundStore.setState({ progressWorkspace: null, progress: null })
  queryClient.clear()
  stubFetch()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the tail', () => {
  it('brings new frames in on its own, with nothing asked of the user', async () => {
    runningLot()
    await mountAndSpy()
    expect(traceReads()).toBe(1)

    traceBody = trace({ frames: [...OPENING, THIRD] })
    await onTheTick(() => expect(outputText()).toContain(THIRD.text))

    expect(traceReads()).toBe(2)
  })

  it('stops on the ending, keeps the frames, and says how the run ended', async () => {
    runningLot()
    await mountAndSpy()
    expect(statusLine()).toContain('2/2')

    traceBody = trace({ status: 'finished', frames: [...OPENING, THIRD] })
    await onTheTick(() => expect(statusLine()).toBe(ENDINGS.finished))

    expect(outputText()).toContain(THIRD.text)
    expect(screen.getByTestId(DIALOG)).toBeInTheDocument()

    const asked = traceReads()
    await ticks(3)
    expect(traceReads()).toBe(asked)
  })

  it('says every ending with its own sentence', async () => {
    for (const status of Object.keys(ENDINGS) as Exclude<BatchBackgroundLotStatus, 'running'>[]) {
      traceBody = trace({ status })
      queryClient.clear()
      runningLot()
      await mountAndSpy()

      expect(statusLine()).toBe(ENDINGS[status])

      cleanup()
    }
  })

  it('polls nothing once the window is closed', async () => {
    runningLot()
    await mountAndSpy()
    expect(traceReads()).toBe(1)

    await act(async () => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
      await vi.advanceTimersByTimeAsync(0)
    })

    await ticks(3)
    expect(traceReads()).toBe(1)
  })

  it('keeps its sentence when the trace is gone, and stops tailing', async () => {
    runningLot()
    await mountAndSpy()

    traceBody = { present: false }
    await onTheTick(() => expect(screen.getByTestId('planner-spy-no-trace')).toBeInTheDocument())

    const sentence = screen.getByTestId('planner-spy-no-trace')
    expect(sentence.textContent).toBe('No background lot’s trace to show.')
    expect(screen.getByTestId('planner-spy-output').contains(sentence)).toBe(true)

    const asked = traceReads()
    await ticks(3)
    expect(traceReads()).toBe(asked)
  })
})
