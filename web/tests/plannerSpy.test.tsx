import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
import type { PlannerTreePayload } from '../src/shared/api/schema/planner'

// The spy window as the user meets it: a named subject above a raw wire trace, one
// centred close, and nothing else moved on the screen.

const FOLDER = '/w/planner'
const STAMP = '2027-01-01T09:00:00+00:00'
/** The lot's own title, deliberately not the tree row's: each head field is read off
 * its own source, so a shared string would prove nothing. */
const LOT = 'The traced lot'
const OUTPUT_ARIA = 'The lot’s raw output'

const DIALOG = 'planner-spy-dialog'
const SPY = 'planner-toolbar-spy'

// One turn's worth of frames in the order the server produced them: a token, a tool
// call, its result, an error, and the terminal frame. The first holds Markdown, which
// is to be shown as the raw characters it is.
const FRAMES: BatchBackgroundTraceFrame[] = [
  { task: 1, kind: 'token', text: JSON.stringify({ event: 'token', text: '# Title **bold**' }) },
  { task: 1, kind: 'tool_call', text: JSON.stringify({ event: 'tool_call', name: 'read_file' }) },
  { task: 1, kind: 'tool_result', text: JSON.stringify({ event: 'tool_result', ok: true }) },
  { task: 1, kind: 'error', text: JSON.stringify({ event: 'error', message: 'the read failed' }) },
  { task: 2, kind: 'done', text: JSON.stringify({ event: 'done', state: 'done' }) },
]

function trace(overrides: Partial<Extract<BatchBackgroundTracePayload, { present: true }>> = {}) {
  return {
    present: true as const,
    workspace: FOLDER,
    documentation: 5,
    lot: LOT,
    taskTotal: 2,
    currentTaskPosition: 2,
    status: 'running' as const,
    frames: FRAMES,
    dropped: 0,
    ...overrides,
  }
}

const NO_TRACE: BatchBackgroundTracePayload = { present: false }

// The tree's one specification: In progress, and holding a lot with a map.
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
      if (href.includes('/api/batch/background/trace')) return answer(200, traceBody)
      if (href.includes('/api/planner/tree')) return answer(200, TREE)
      return answer(404, { detail: 'unexpected request' })
    }),
  )
}

const reads = (fragment: string): number => urls.filter((url) => url.includes(fragment)).length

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

async function mountShell(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-row-spec:5')
}

/** Choose the In progress specification and raise the window through the toolbar. */
async function openSpy(): Promise<void> {
  act(() => {
    usePlannerStore.getState().select({ kind: 'documentation', id: 5 })
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId(SPY))
  })
  await screen.findByTestId(DIALOG)
}

/** The last backdrop on screen is the open dialog's own. */
function backdrop(): HTMLElement {
  const layers = Array.from(document.querySelectorAll('.MuiBackdrop-root')) as HTMLElement[]
  return layers[layers.length - 1] as HTMLElement
}

beforeEach(() => {
  traceBody = trace()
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
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the window names its subject', () => {
  it('holds the specification, the lot, the workspace and the counter above the output', async () => {
    runningLot()
    await mountShell()
    await openSpy()

    const dialog = screen.getByTestId(DIALOG)
    expect(screen.getByTestId('planner-spy-title')).toHaveTextContent('Running lot')
    expect(screen.getByTestId('planner-spy-specification')).toHaveTextContent('Running work')
    expect(screen.getByTestId('planner-spy-lot')).toHaveTextContent(LOT)
    expect(screen.getByTestId('planner-spy-workspace')).toHaveTextContent(FOLDER)
    expect(screen.getByTestId('planner-spy-status')).toHaveTextContent('2/2 task')

    const output = screen.getByTestId('planner-spy-output')
    for (const testId of ['planner-spy-title', 'planner-spy-specification', 'planner-spy-status']) {
      const line = screen.getByTestId(testId)
      expect(dialog.contains(line), testId).toBe(true)
      expect(line.compareDocumentPosition(output)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    }
  })
})

describe('the raw trace', () => {
  it('shows every frame verbatim, in the order the server produced them', async () => {
    runningLot()
    await mountShell()
    await openSpy()

    const output = screen.getByTestId('planner-spy-output')
    const shown = output.textContent ?? ''
    let cursor = 0
    for (const item of FRAMES) {
      const at = shown.indexOf(item.text, cursor)
      expect(at, item.kind).toBeGreaterThanOrEqual(0)
      cursor = at + item.text.length
    }

    // Markdown in a frame is text: no heading, no bold, nothing rendered from it.
    for (const tag of ['h1', 'h2', 'h3', 'strong', 'em', 'ul', 'ol', 'a']) {
      expect(output.querySelector(tag), tag).toBeNull()
    }
  })

  it('says how many frames the cap dropped', async () => {
    traceBody = trace({ dropped: 12 })
    runningLot()
    await mountShell()
    await openSpy()

    expect(screen.getByTestId('planner-spy-dropped')).toHaveTextContent('12')
  })

  it('says nothing about dropped frames when the trace kept them all', async () => {
    traceBody = trace({ dropped: 0 })
    runningLot()
    await mountShell()
    await openSpy()

    expect(screen.queryByTestId('planner-spy-dropped')).toBeNull()
  })

  it('answers a workspace with no trace with a sentence, not an empty box', async () => {
    traceBody = NO_TRACE
    runningLot()
    await mountShell()
    await openSpy()

    const sentence = await screen.findByTestId('planner-spy-no-trace')
    expect(sentence).toHaveTextContent('No background lot’s trace to show.')
    expect(screen.getByTestId('planner-spy-output').contains(sentence)).toBe(true)
    expect(screen.queryByTestId('planner-spy-frames')).toBeNull()
  })
})

describe('the close', () => {
  it('is the one control, and the window leaves by it, by Escape and by the backdrop', async () => {
    runningLot()
    await mountShell()
    await openSpy()

    const dialog = screen.getByTestId(DIALOG)
    const buttons = Array.from(dialog.querySelectorAll('button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toBe(screen.getByTestId('planner-spy-close'))
    // The close is also the first control reachable by keyboard: nothing before it
    // takes focus.
    const controls = Array.from(dialog.querySelectorAll('button, a[href], input, select, textarea'))
    expect(controls[0]).toBe(screen.getByTestId('planner-spy-close'))

    act(() => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
    })
    expect(usePlannerStore.getState().spyPrompt).toBeNull()

    await openSpy()
    act(() => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    })
    expect(usePlannerStore.getState().spyPrompt).toBeNull()

    await openSpy()
    act(() => {
      fireEvent.click(backdrop())
    })
    expect(usePlannerStore.getState().spyPrompt).toBeNull()
  })
})

describe('the screen around it', () => {
  it('moves no tree state and adds no tree read', async () => {
    runningLot()
    await mountShell()
    act(() => {
      usePlannerStore.getState().select({ kind: 'documentation', id: 5 })
      usePlannerStore.getState().setExpandedRows(['spec:5'])
    })
    const before = usePlannerStore.getState()

    await openSpy()
    await act(async () => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
    })
    const after = usePlannerStore.getState()

    expect(after.selected).toEqual(before.selected)
    expect(after.rootSelected).toBe(before.rootSelected)
    expect(after.expanded).toEqual(before.expanded)
    expect(after.spyPrompt).toBeNull()
    expect(reads('/api/planner/tree')).toBe(1)
  })
})

describe('the window for a reader', () => {
  it('is a named modal whose output is a labelled region', async () => {
    runningLot()
    await mountShell()
    await openSpy()

    expect(screen.getByRole('dialog', { name: 'Running lot' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: OUTPUT_ARIA })).toBe(
      screen.getByTestId('planner-spy-output'),
    )
  })

  it('gives the focus back to the icon that raised it', async () => {
    runningLot()
    await mountShell()
    // A real click focuses the button it lands on; jsdom's synthetic one does not.
    screen.getByTestId(SPY).focus()
    await openSpy()

    const spy = screen.getByTestId(SPY)
    act(() => {
      fireEvent.click(screen.getByTestId('planner-spy-close'))
    })

    await waitFor(() => expect(document.activeElement).toBe(spy))
  })
})

describe('the read it costs', () => {
  it('asks when the window opens, and again on the tick while the lot runs', async () => {
    vi.useFakeTimers()
    try {
      runningLot()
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
      expect(reads('/api/batch/background/trace')).toBe(1)

      // The window tails a lot that still runs: it asks again on the tick.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
      })
      expect(reads('/api/batch/background/trace')).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
