import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { useBatchStore } from '../src/store/batch'
import { BatchProgressBar } from '../src/features/workbench/batch/BatchProgressBar'
import { Providers } from '../src/app/providers'
import { resetBatch, seedLot, stubRoutes, task } from './support/batch-harness'

const batchState = () => useBatchStore.getState()

// ---------------------------------------------------------------------------
// A lot a run left behind: its documentation reads `in_progress`, and the task
// whose turn died with the run still reads `on_going`. The restart is what frees
// that stale row and runs the task again — the dialog offers the lot so the user
// can launch it once more.
// ---------------------------------------------------------------------------

const STALE = task(1, 'The interrupted task', 'on_going')
const READY = task(2, 'The task that never ran')

// A lot a first run finished part-way: task 1 reads `done`, the rest are still
// `ready`. The restart walks the remaining tasks, but each keeps its lot position.
const FINISHED = task(1, 'The finished task', 'done')
const SECOND = task(2, 'The second task')
const THIRD = task(3, 'The third task')

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('a lot a run left behind restarts', () => {
  it('walks the stale `on_going` task again, and the ones still ready', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({ sent, tasks: [STALE, READY], lotCalls, lotStatus: 'in_progress' })
    await seedLot([STALE, READY], { status: 'in_progress' })

    await batchState().launch()

    // Both tasks ran, in position order: the restart walks the whole lot.
    expect(sent).toHaveLength(2)
    expect(sent[0]).toContain('task 1: The interrupted task')
    expect(sent[1]).toContain('task 2: The task that never ran')
    expect(batchState().status).toBe('finished')
    // The run's two writes bracket the turns, exactly as a fresh lot's do.
    expect(lotCalls.filter((call) => call.includes('/lot/open'))).toHaveLength(1)
    expect(lotCalls.filter((call) => call.includes('/lot/close'))).toHaveLength(1)
  })

  it('a lot with nothing left to run sends no turn', async () => {
    const sent: string[] = []
    stubRoutes({ sent, tasks: [] })
    await seedLot([])

    await batchState().launch()

    expect(sent).toEqual([])
    expect(batchState().active).toBe(false)
  })

  // The counter's scale is the whole lot, not the runnable subset: a restart walks
  // the tasks still `ready`, but each keeps its lot `position`, so the total must
  // count every task or the top number would run past the bottom one.
  it('counts the whole lot, so the counter never runs past its total', async () => {
    const readings: string[] = []
    stubRoutes({
      sent: [],
      tasks: [FINISHED, SECOND, THIRD],
      lotStatus: 'in_progress',
      onFrameApplied: () => {
        readings.push(screen.getByTestId('batch-progress-counter').textContent ?? '')
      },
    })
    await seedLot([FINISHED, SECOND, THIRD], { status: 'in_progress' })
    const view = render(
      <Providers>
        <BatchProgressBar />
      </Providers>,
    )

    await batchState().launch()

    // The total is every task of the lot, not the two still runnable.
    expect(batchState().total).toBe(3)
    // Every reading counts against the whole lot, and the top never exceeds it.
    expect(readings.length).toBeGreaterThan(0)
    for (const reading of readings) {
      const [top, bottom] = reading.replace(' task', '').split('/')
      expect(bottom).toBe('3')
      expect(Number(top)).toBeLessThanOrEqual(Number(bottom))
    }
    view.unmount()
  })
})
