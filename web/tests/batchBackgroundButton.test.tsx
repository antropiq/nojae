import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { BatchBackgroundDialog } from '../src/features/workbench/batch/BatchBackgroundDialog'
import { BatchModeButton } from '../src/features/workbench/batch/BatchModeButton'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { BACKGROUND_POLL_MS, useBackgroundStore } from '../src/store/background'
import { useBatchStore } from '../src/store/batch'
import { useWorkspaceStore } from '../src/store/workspace'
import { jsonResponse, resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The composer's batch button in three states, and the status dialog the middle
// one opens. The button answers about the workspace the tab is on: a lot running
// there in background wins over the tab's own foreground lot, which in turn wins
// over the idle form's door.
//
// The dialog is watched through its own behaviour — what it says, that it polls
// while open and stops polling when closed, and that its Stop goes inert once the
// lot ended.
// ---------------------------------------------------------------------------

const LOT_WORKSPACE = '/srv/proj'
const OTHER_WORKSPACE = '/srv/other'

const background = () => useBackgroundStore.getState()

function lotPayload(overrides: Record<string, unknown> = {}) {
  return {
    running: true,
    documentationId: 7,
    lot: 'Checkout',
    agent: 'Ed',
    taskTotal: 8,
    currentTask: 'do the thing',
    currentTaskPosition: 2,
    status: 'running',
    workspace: LOT_WORKSPACE,
    ...overrides,
  }
}

/** What the progress route answers from here on; a case swaps it to say the lot
 * ended. Every progress read is answered from it, and the last entry repeats. */
let progressAnswer: unknown = {}
/** Every progress read's workspace, in order. */
let progressAsks: string[] = []

/** Records the workspace each read asked about, and answers the routes. */
function stubProgress(answer: unknown) {
  progressAnswer = answer
  progressAsks = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.includes('/api/batch/background/progress')) {
        progressAsks.push(workspaceOf(key))
        return jsonResponse(progressAnswer)
      }
      if (key.includes('/api/batch/background/stop')) {
        return jsonResponse({ workspace: workspaceOf(key), stopped: true })
      }
      if (key.startsWith('/api/session')) return jsonResponse({ id: 'case-session' })
      return jsonResponse({})
    }),
  )
  return progressAsks
}

function workspaceOf(url: string): string {
  const search = url.split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) return decodeURIComponent(pair.slice('workspace='.length))
  }
  return ''
}

/** The tab's view, as if a read had already landed for the named workspace. */
function seedView(workspace: string, answer: Record<string, unknown> | null): void {
  useBackgroundStore.setState({
    progressWorkspace: workspace,
    progress: answer ? (answer as never) : null,
  })
}

function renderSurface() {
  return render(
    <Providers>
      <BatchModeButton disabled={false} reason="" />
      <BatchBackgroundDialog />
    </Providers>,
  )
}

function button(): HTMLElement {
  return screen.getByTestId('composer-batch')
}

beforeEach(() => {
  resetChat(LOT_WORKSPACE)
  useBackgroundStore.getState().stopPolling()
  useBackgroundStore.setState({
    progressWorkspace: null,
    progress: null,
    statusOpen: false,
    statusWorkspace: null,
    stopping: false,
  })
  useBatchStore.setState({ active: false, status: 'idle', pinnedWorkspace: null, open: false })
})

afterEach(() => {
  cleanup()
  background().stopPolling()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the button resolves for the tab workspace', () => {
  it('is the form door while nothing runs there', () => {
    renderSurface()

    expect(button()).toHaveAttribute('title', 'Batch mode')
    expect(button()).toBeEnabled()
  })

  it('shows the background counter when this workspace holds a lot', () => {
    seedView(LOT_WORKSPACE, lotPayload())
    renderSurface()

    expect(button()).toHaveAttribute('title', 'Batch is running in background (task 2/8)')
  })

  it('stays clickable through a background lot, however the composer sits', () => {
    seedView(LOT_WORKSPACE, lotPayload())
    useBatchStore.setState({ active: true })
    renderSurface()

    expect(button()).toBeEnabled()
  })

  it('never reads another workspace view as its own', () => {
    seedView(OTHER_WORKSPACE, lotPayload({ workspace: OTHER_WORKSPACE }))
    renderSurface()

    expect(button()).toHaveAttribute('title', 'Batch mode')
  })

  it('follows the tab onto a workspace with its own lot', async () => {
    stubProgress(lotPayload({ workspace: OTHER_WORKSPACE, lot: 'Release notes' }))
    seedView(LOT_WORKSPACE, lotPayload())
    renderSurface()
    expect(button()).toHaveAttribute('title', 'Batch is running in background (task 2/8)')

    act(() => {
      useWorkspaceStore.setState({ workspace: OTHER_WORKSPACE })
    })

    await waitFor(() => expect(background().progressWorkspace).toBe(OTHER_WORKSPACE))
    expect(background().progress?.lot).toBe('Release notes')
    expect(button()).toHaveAttribute('title', 'Batch is running in background (task 2/8)')
  })

  it('drops to the form door when the tab leaves a lot behind', async () => {
    // Nothing running on the folder the tab lands on: the read answers "nothing
    // here", and the previous workspace's lot is no longer this button's.
    stubProgress({ running: false })
    seedView(LOT_WORKSPACE, lotPayload())
    renderSurface()
    expect(button()).toHaveAttribute('title', 'Batch is running in background (task 2/8)')

    act(() => {
      useWorkspaceStore.setState({ workspace: OTHER_WORKSPACE })
    })

    await waitFor(() => expect(button()).toHaveAttribute('title', 'Batch mode'))
    expect(background().progressWorkspace).toBe(OTHER_WORKSPACE)
    expect(background().progress).toBeNull()
  })
})

describe('the button click', () => {
  it('opens the lot form when idle', () => {
    renderSurface()

    fireEvent.click(button())

    expect(useBatchStore.getState().open).toBe(true)
  })

  it('opens the status dialog — never the launch form — on a background lot', async () => {
    stubProgress(lotPayload())
    // The view arrives as a read would, so the button is rendered in that state.
    seedView(LOT_WORKSPACE, lotPayload())
    renderSurface()

    fireEvent.click(button())

    expect(background().statusOpen).toBe(true)
    expect(useBatchStore.getState().open).toBe(false)
    await waitFor(() => expect(screen.getByTestId('batch-background-dialog')).toBeInTheDocument())
  })
})

describe('the status dialog', () => {
  it('names the lot and reads its progress while it runs', async () => {
    stubProgress(lotPayload())
    renderSurface()

    act(() => {
      background().openStatusDialog(LOT_WORKSPACE)
    })
    await waitFor(() =>
      expect(screen.getByTestId('batch-background-lot')).toHaveTextContent('Checkout'),
    )
    expect(screen.getByTestId('batch-background-status').textContent).toContain('2/8 task')
    expect(screen.getByTestId('batch-background-status').textContent).toContain('do the thing')
    expect(screen.getByTestId('batch-background-stop')).toBeEnabled()
  })

  it('polls while open and stops when closed', async () => {
    vi.useFakeTimers()
    const asked = stubProgress(lotPayload())
    renderSurface()

    act(() => {
      background().openStatusDialog(LOT_WORKSPACE)
    })
    await vi.waitFor(() => expect(asked).toHaveLength(1))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS)
    })
    await vi.waitFor(() => expect(asked).toHaveLength(2))

    act(() => {
      background().closeStatusDialog()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS * 3)
    })
    expect(asked).toHaveLength(2)
    expect(background().statusOpen).toBe(false)
  })

  it('shows the final state and takes the Stop life from it', async () => {
    stubProgress(lotPayload())
    renderSurface()

    act(() => {
      background().openStatusDialog(LOT_WORKSPACE)
    })
    await waitFor(() => expect(screen.getByTestId('batch-background-stop')).toBeEnabled())

    // The server's next answer says the lot finished; the Stop goes inert on it.
    progressAnswer = lotPayload({ status: 'finished', currentTaskPosition: 8 })
    fireEvent.click(screen.getByTestId('batch-background-stop'))

    await waitFor(() => expect(screen.getByTestId('batch-background-stop')).toBeDisabled())
    expect(screen.getByTestId('batch-background-status').textContent).toContain('Batch finished.')
  })

  it('closes and takes the poll down with it', async () => {
    vi.useFakeTimers()
    const asked = stubProgress(lotPayload())
    renderSurface()

    act(() => {
      background().openStatusDialog(LOT_WORKSPACE)
    })
    await vi.waitFor(() => expect(asked).toHaveLength(1))

    fireEvent.click(screen.getByTestId('batch-background-close'))

    expect(background().statusOpen).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BACKGROUND_POLL_MS * 2)
    })
    expect(asked).toHaveLength(1)
  })
})
