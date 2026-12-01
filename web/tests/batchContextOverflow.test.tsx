import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

import { MAX_TASK_RETRIES, nextBatchAction, taskCountedForProgress } from '../src/store/batch'
import {
  batch,
  chat,
  contextOverflowFrame,
  frame,
  relaunchWaits,
  resetBatch,
  seedLot,
  stubRoutes,
  task,
} from './support/batch-harness'

// ---------------------------------------------------------------------------
// A task turn the endpoint refused for exceeding the context window must not
// stop the lot: the loop relaunches it, exactly as it relaunches a task whose
// file never left the folder. The oversized prompt is gone with the wiped
// conversation, so the next attempt starts on a fresh context.
//
// The refusal is still *not* waited on — re-sending the identical request
// cannot shrink it — so the stream carries no `reconnecting` frame, and the
// lot's own retry budget and rising delays are what carry it.
// ---------------------------------------------------------------------------

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the decision table', () => {
  it('relaunches an overflowing turn within the retry budget', () => {
    for (let attempt = 0; attempt < MAX_TASK_RETRIES; attempt += 1) {
      expect(
        nextBatchAction({ outcome: 'context-overflow', moved: null, attempt, active: true }),
      ).toBe('retry')
    }
  })

  it('aborts the lot once the budget is spent', () => {
    expect(
      nextBatchAction({
        outcome: 'context-overflow',
        moved: null,
        attempt: MAX_TASK_RETRIES,
        active: true,
      }),
    ).toBe('abort')
  })

  it('Stop still outranks it', () => {
    expect(
      nextBatchAction({ outcome: 'context-overflow', moved: null, attempt: 0, active: false }),
    ).toBe('stopped')
  })

  it('an overflowing turn never fills the bar', () => {
    expect(taskCountedForProgress({ outcome: 'context-overflow', moved: null })).toBe(false)
  })
})

describe('the lot relaunches a task whose context overflowed', () => {
  it('runs the task again on a fresh context, then moves on', async () => {
    const sent: string[] = []
    const threads: number[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      duringTurn: () => threads.push(chat().messages.length),
      // Task 1's first turn is refused for exceeding the window; its retry does
      // the work and moves the file.
      framesFor: (item, turns) =>
        item?.number === 1 && turns === 1 ? [contextOverflowFrame()] : null,
    })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(3)
    expect(sent[0]).not.toContain('relaunch')
    expect(sent[1]).toContain('(retry number *1*)')
    expect(sent[2]).toContain('todos/ed-02-b.md')
    // The retry ran on a wiped conversation, like the step to the next task.
    expect(threads).toEqual([2, 2, 2])
    expect(batch().outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'context-overflow', moved: null },
      { number: 1, attempt: 1, outcome: 'done', moved: true },
      { number: 2, attempt: 0, outcome: 'done', moved: true },
    ])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
  })

  it('waits on the lot relaunch schedule, not on an endpoint wait', async () => {
    const chatUrls: string[] = []
    const errorLines: (string | null)[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent: [],
      tasks: items,
      chatUrls,
      movedAfter: { 1: 2 },
      framesFor: (item, turns) =>
        item?.number === 1 && turns === 1 ? [contextOverflowFrame()] : null,
      onFrameApplied: (_delivered, frameTexts) => {
        if (!frameTexts.some((text) => text.includes('contextOverflow'))) return
        errorLines.push(chat().error)
      },
    })
    await seedLot(items)

    await batch().launch()

    // One POST per attempt: the client replayed the *task*, it never replayed
    // the refused round inside the turn.
    expect(chatUrls).toHaveLength(3)
    expect(relaunchWaits()).toEqual([5000])
    // The refusal line stays the endpoint's own sentence, verbatim: the loop
    // re-spells nothing of its own.
    expect(errorLines).toHaveLength(1)
    expect(errorLines[0]).toContain('exceeds the context window')
    expect(errorLines[0]).toContain('HTTP 400')
  })

  it('gives up on the lot when every attempt overflows', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({ sent, tasks: items, framesFor: () => [contextOverflowFrame()] })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.map((item) => item.outcome)).toEqual(
      Array.from({ length: MAX_TASK_RETRIES + 1 }, () => 'context-overflow'),
    )
    expect(batch().status).toBe('failed')
    expect(batch().active).toBe(false)
    expect(chat().error).toContain('todos/ed-01-a.md')
    expect(chat().error).toContain('context window')
    // Task 2 was never started: the lot is one job.
    expect(sent.every((text) => text.includes('todos/ed-01-a.md'))).toBe(true)
  })

  it('a plain error frame is still a failed lot', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      framesFor: (item) =>
        item?.number === 1
          ? [frame('error', { message: 'LLM call failed: the model endpoint answered HTTP 401' })]
          : null,
    })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().outcomes).toEqual([{ number: 1, attempt: 0, outcome: 'error', moved: null }])
    expect(batch().status).toBe('failed')
  })
})
