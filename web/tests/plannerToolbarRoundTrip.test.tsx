import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { BACKGROUND_POLL_MS, useBackgroundStore } from '../src/store/background'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type {
  BatchBackgroundTraceFrame,
  BatchBackgroundTracePayload,
} from '../src/shared/api/schema/batch'
import type {
  PlannerNodePayload,
  PlannerTreePayload,
  PlannerTreeSpecification,
} from '../src/shared/api/schema/planner'

// The round trip through the whole screen: a real Planner over a stubbed server,
// where one selection drives both icons, a Done specification is archived through
// the route, the running lot's raw trace is watched and tailed — and nothing else
// in the screen moves.
//
// The rules, the band and the two dialogs are covered by their own files; what is
// checked here is that they hang together on one screen.

const FOLDER = '/w/planner'
const STAMP = '2027-01-01T09:00:00+00:00'
/** The lot's own title, deliberately not the tree row's, so each field is read off
 * its own source. */
const LOT = 'The traced lot'
/** The connector's own refusal sentence, relayed verbatim and never re-worded. */
const REFUSED =
  'No documentation in this workspace. This connector serves the rows of the folder it was launched on and nothing else.'
/** The catalogue's own stopping sentence, so the status line is read as the app spells it. */
const STOPPED = 'Batch stopped.'

const ARCHIVE = 'planner-toolbar-archive'
const SPY = 'planner-toolbar-spy'
const YES = 'planner-archive-yes'
const REFUSAL = 'planner-archive-refusal'
const DIALOG = 'planner-archive-dialog'

const FRAMES: BatchBackgroundTraceFrame[] = [
  { task: null, kind: 'frame', text: '{"event":"start"}' },
  { task: 1, kind: 'token', text: '{"event":"token","text":"# Title **bold**"}' },
  { task: 2, kind: 'tool_call', text: '{"event":"tool_call","name":"read_file"}' },
]

function specification(
  id: number,
  title: string,
  status: string,
  extra: Partial<PlannerTreeSpecification> = {},
): PlannerTreeSpecification {
  return {
    id,
    title,
    status,
    updatedAt: STAMP,
    contentSize: 40,
    taskCount: 0,
    hasConversation: false,
    bigPicture: null,
    tasks: [],
    ...extra,
  }
}

// A Done specification holding one task — the target resolves through it too — and
// an In progress one the background slice reports as the running lot's.
const PLANNED: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    specification(1, 'Finished work', 'done', {
      taskCount: 1,
      tasks: [{ id: 11, position: 1, title: 'The reads', state: 'done', contentSize: 8 }],
    }),
    specification(2, 'Running work', 'in_progress'),
  ],
}

/** The tree the server holds, with the Done row's status moved. */
function holding(status: string): PlannerTreePayload {
  return {
    ...PLANNED,
    specifications: PLANNED.specifications.map((row) =>
      row.id === 1 ? { ...row, status } : row,
    ),
  }
}

function trace(status: 'running' | 'stopped'): BatchBackgroundTracePayload {
  return {
    present: true,
    workspace: FOLDER,
    documentation: 2,
    lot: LOT,
    taskTotal: 2,
    currentTaskPosition: 2,
    status,
    frames: FRAMES,
    dropped: 0,
  }
}

interface Request {
  url: string
  method: string
  body: unknown
}

let requests: Request[] = []
let held: PlannerTreePayload
let traceBody: BatchBackgroundTracePayload
let refuseArchive = false

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response
}

/** The node read answers the row it was asked about, whichever kind that is. */
function nodeFor(url: string): PlannerNodePayload {
  const kind = /kind=(\w+)/.exec(url)?.[1] ?? 'documentation'
  const id = Number(/id=(\d+)/.exec(url)?.[1] ?? '0')
  if (kind === 'task') {
    return {
      kind: 'task',
      id,
      title: 'The reads',
      state: 'done',
      position: 1,
      isBigPicture: false,
      createdAt: STAMP,
      updatedAt: STAMP,
      content: '# The reads',
      remarks: '',
      documentationId: 1,
      documentationTitle: 'Finished work',
      documentationStatus: 'done',
    }
  }
  return {
    kind: 'documentation',
    id,
    title: 'Finished work',
    status: 'done',
    createdAt: STAMP,
    updatedAt: STAMP,
    content: '# Finished work',
  }
}

/** The routes this screen reads, and the one it writes. */
function stubServer(): void {
  requests = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const href = String(url)
      requests.push({
        url: href,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      })
      if (href.includes('/api/planner/tree')) return answer(200, held)
      if (href.includes('/api/planner/node')) return answer(200, nodeFor(href))
      if (href.includes('/api/planner/archive')) {
        if (refuseArchive) return answer(422, { detail: REFUSED })
        // The move lands on the server: the next tree read answers it.
        held = holding('archived')
        return answer(200, { documentation: 1, status: 'archived' })
      }
      if (href.includes('/api/batch/background/trace')) return answer(200, traceBody)
      return answer(404, { detail: 'unexpected request' })
    }),
  )
}

const reads = (fragment: string): number =>
  requests.filter((request) => request.url.includes(fragment)).length

/** Every request that is not a read: the screen's writes. */
const writes = (): Request[] => requests.filter((request) => request.method !== 'GET')

/** A gesture on a row's own line, as the pointer raises it. */
function clickRow(id: string, title: string): void {
  act(() => {
    fireEvent.click(within(screen.getByTestId(`planner-row-${id}`)).getByText(title))
  })
}

async function mountShell(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-row-spec:1')
}

/** The same screen on a clock the case moves by hand, for the spy window's tail. */
async function mountOnAFakeClock(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
    await vi.advanceTimersByTimeAsync(0)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  screen.getByTestId('planner-row-spec:1')
}

/** The workspace's background slice, holding a lot running on one specification. */
function runningLot(documentation: number): void {
  act(() => {
    useBackgroundStore.setState({
      progressWorkspace: FOLDER,
      progress: {
        running: true,
        documentationId: documentation,
        lot: LOT,
        agent: 'task',
        taskTotal: 2,
        currentTask: null,
        currentTaskPosition: null,
        status: 'running',
        workspace: FOLDER,
      },
    })
  })
}

const output = (): string => screen.getByTestId('planner-spy-output').textContent ?? ''
const statusLine = (): string => screen.getByTestId('planner-spy-status').textContent ?? ''

beforeEach(() => {
  held = PLANNED
  traceBody = trace('running')
  refuseArchive = false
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
  stubServer()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('one selection drives both icons', () => {
  it('answers for the specification the chosen row resolves to', async () => {
    runningLot(2)
    await mountShell()

    clickRow('spec:1', 'Finished work')
    expect(screen.getByTestId(ARCHIVE)).toBeEnabled()
    expect(screen.getByTestId(SPY)).toBeDisabled()

    clickRow('task:11', 'The reads')
    expect(screen.getByTestId(ARCHIVE)).toBeEnabled()

    clickRow('spec:2', 'Running work')
    expect(screen.getByTestId(SPY)).toBeEnabled()
    expect(screen.getByTestId(ARCHIVE)).toBeDisabled()

    clickRow('root', 'planner')
    expect(screen.getByTestId(ARCHIVE)).toBeDisabled()
    expect(screen.getByTestId(SPY)).toBeDisabled()
  })
})

describe('the archive round trip', () => {
  it('retires the row and re-reads the tree, the chosen row having nothing left to be chosen', async () => {
    await mountShell()

    clickRow('spec:1', 'Finished work')
    act(() => {
      fireEvent.click(screen.getByTestId(ARCHIVE))
    })
    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })

    expect(
      requests.filter((request) => request.url.includes('/api/planner/archive')),
    ).toEqual([expect.objectContaining({ method: 'POST', body: { documentation: 1 } })])
    await waitFor(() => expect(reads('/api/planner/tree')).toBeGreaterThan(1))

    // The server's second answer carries the move: an archived specification is
    // not displayed, so its row leaves the tree.
    await waitFor(() =>
      expect(screen.queryByTestId('planner-row-spec:1')).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId(ARCHIVE)).toBeDisabled()
    expect(usePlannerStore.getState().archivePrompt).toBeNull()
  })

  it('keeps the question open on the connector’s refusal, and re-reads nothing', async () => {
    refuseArchive = true
    await mountShell()

    clickRow('spec:1', 'Finished work')
    act(() => {
      fireEvent.click(screen.getByTestId(ARCHIVE))
    })
    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })

    await waitFor(() => expect(screen.getByTestId(REFUSAL)).toHaveTextContent(REFUSED))
    expect(screen.getByTestId(DIALOG)).toBeInTheDocument()
    expect(reads('/api/planner/tree')).toBe(1)
    expect(screen.getByTestId('planner-row-marker-spec:1')).toHaveTextContent('Done')
  })
})

describe('the spy round trip', () => {
  it('shows the running lot’s trace, tails it to the ending, and moves nothing', async () => {
    vi.useFakeTimers()
    runningLot(2)
    await mountOnAFakeClock()

    clickRow('spec:2', 'Running work')
    const before = usePlannerStore.getState()
    await act(async () => {
      fireEvent.click(screen.getByTestId(SPY))
      await vi.advanceTimersByTimeAsync(0)
    })

    // The window names its subject and holds the frames as their own text.
    expect(screen.getByTestId('planner-spy-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('planner-spy-specification')).toHaveTextContent('Running work')
    expect(screen.getByTestId('planner-spy-lot')).toHaveTextContent(LOT)
    for (const frame of FRAMES) expect(output()).toContain(frame.text)
    expect(statusLine()).toContain('2/2')

    // The next answer in the tail: the same frames, the lot over.
    traceBody = trace('stopped')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
    })
    await vi.waitFor(() => expect(statusLine()).toBe(STOPPED))

    for (const frame of FRAMES) expect(output()).toContain(frame.text)
    expect(screen.getByTestId('planner-spy-dialog')).toBeInTheDocument()

    // Closing leaves the tree exactly as the window found it.
    act(() => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
    })

    const after = usePlannerStore.getState()
    expect(after.selected).toEqual(before.selected)
    expect(after.rootSelected).toBe(before.rootSelected)
    expect(after.expanded).toEqual(before.expanded)
    expect(after.spyPrompt).toBeNull()
    expect(screen.getByTestId(ARCHIVE)).toBeDisabled()
    expect(screen.getByTestId(SPY)).toBeEnabled()
  })
})

describe('the screen stayed a reader', () => {
  it('writes the archive and nothing else, the spy window opened and closed', async () => {
    await mountShell()

    clickRow('spec:1', 'Finished work')
    act(() => {
      fireEvent.click(screen.getByTestId(ARCHIVE))
    })
    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })
    await waitFor(() => expect(reads('/api/planner/tree')).toBeGreaterThan(1))

    runningLot(2)
    clickRow('spec:2', 'Running work')
    act(() => {
      fireEvent.click(screen.getByTestId(SPY))
    })
    await screen.findByTestId('planner-spy-output')
    act(() => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
    })

    expect(writes()).toEqual([
      expect.objectContaining({
        url: expect.stringContaining('/api/planner/archive'),
        method: 'POST',
        body: { documentation: 1 },
      }),
    ])
  })
})
