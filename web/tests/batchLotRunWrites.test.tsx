import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useBatchStore } from '../src/store/batch'
import { chat, resetBatch, seedLot, stubRoutes, task } from './support/batch-harness'

const FIRST = task(1, 'Wire the store')
const SECOND = task(2, 'Retire the files')

const batchState = () => useBatchStore.getState()

// ---------------------------------------------------------------------------
// The lot's **own** two writes, asked for by the browser's loop around its turns.
//
// A foreground lot has no server-side run to owe them to, so the loop opens the
// lot before its first turn and closes it at every ending. The document's status
// and its map row are what those two writes move — the task rows say how far the
// run got — and the server decides the ending from those rows, so the loop names
// only the documentation it walked.
// ---------------------------------------------------------------------------

beforeEach(resetBatch)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the run opens the lot before its first turn', () => {
  it('opens the lot it is about to walk, and names it', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({ sent, tasks: [FIRST, SECOND], lotCalls })
    await seedLot([FIRST, SECOND])

    await batchState().launch()

    expect(lotCalls).toEqual([
      `POST /api/batch/lot/claim?workspace=${encodeURIComponent('/w/tab-a')}`,
      `POST /api/batch/lot/open?workspace=${encodeURIComponent('/w/tab-a')} {"documentation":7}`,
      `POST /api/batch/lot/close?workspace=${encodeURIComponent('/w/tab-a')} {"documentation":7}`,
      `POST /api/batch/lot/release?workspace=${encodeURIComponent('/w/tab-a')}`,
    ])
    // The open is asked **before** any turn: the lot reads as running while its
    // first task is sent, not after the last one came back.
    expect(sent).toHaveLength(2)
  })

  it('a lot the store will not open sends no turn and frees the folder', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({
      sent,
      tasks: [FIRST],
      lotCalls,
      lotOpenRefusal: "'Checkout' has no ready task left to run",
    })
    await seedLot([FIRST])

    await batchState().launch()

    expect(sent).toEqual([])
    expect(batchState().active).toBe(false)
    expect(batchState().status).toBe('failed')
    expect(chat().error).toBe("'Checkout' has no ready task left to run")
    // The claim this launch took is given straight back, and the lot that never
    // started is still closed — the close is what settles an unfinished run.
    expect(lotCalls.filter((call) => call.includes('/lot/release'))).toHaveLength(1)
    expect(lotCalls.filter((call) => call.includes('/lot/close'))).toHaveLength(1)
    expect(batchState().lotClaimHeld).toBeNull()
  })

  it('a finished lot closes, and its folder is freed', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({ sent, tasks: [FIRST], lotCalls })
    await seedLot([FIRST])

    await batchState().launch()

    expect(sent).toHaveLength(1)
    expect(batchState().status).toBe('finished')
    expect(lotCalls.filter((call) => call.includes('/lot/close'))).toHaveLength(1)
    expect(lotCalls.filter((call) => call.includes('/lot/release'))).toHaveLength(1)
  })

  it('a stopped lot asks for its close too, exactly as a finished one', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({
      sent,
      tasks: [FIRST, SECOND],
      markedAfter: { 1: Infinity },
      duringTurn: () => batchState().stopLot(),
      lotCalls,
    })
    await seedLot([FIRST, SECOND])

    await batchState().launch()

    expect(batchState().status).toBe('stopped')
    // The close is what puts the document back to `taskified` while its map row
    // stays `on_going`: an unfinished lot is an open one, and the loop says no
    // more than which lot it walked.
    expect(lotCalls.filter((call) => call.includes('/lot/close'))).toHaveLength(1)
    expect(lotCalls.filter((call) => call.includes('/lot/release'))).toHaveLength(1)
  })

  it('a lot that never launched owns neither an open nor a close', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    stubRoutes({ sent, tasks: [FIRST], lotCalls, lotTaken: 'the folder is held' })
    await seedLot([FIRST])

    await batchState().launch()

    expect(sent).toEqual([])
    expect(lotCalls).toEqual([
      `POST /api/batch/lot/claim?workspace=${encodeURIComponent('/w/tab-a')}`,
    ])
  })
})
