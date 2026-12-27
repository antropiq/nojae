import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useBatchStore } from '../src/store/batch'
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

beforeEach(resetBatch)

afterEach(() => {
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
})
