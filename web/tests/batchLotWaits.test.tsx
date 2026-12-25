import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import {
  MAX_TASK_RETRIES,
  nextBatchAction,
  taskCountedForProgress,
  taskInstruction,
  taskLabelOf,
  type TurnOutcome,
} from '../src/store/batch'
import { tr } from '../src/shared/i18n'
import { BatchProgressBar } from '../src/features/workbench/batch/BatchProgressBar'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import {
  RUNNER_ROW_ID,
  WAIT_TOKEN_FRAME,
  batch,
  chat,
  doneFrameWithWait,
  frame,
  exhaustedFrames,
  reconnectingFrame,
  resetBatch,
  seedLot,
  stubRoutes,
  task,
} from './support/batch-harness'
import type { BatchLotTask } from '../src/shared/api/schema/batch'

//: The two tasks of the lot these cases run, and the instruction each is given.
const FIRST = task(1, 'Wire the store')
const SECOND = task(2, 'Retire the files')
const taskInstructionOf = (item: BatchLotTask): string => taskInstruction(item, item.content)

// ---------------------------------------------------------------------------
// The batch loop and the **endpoint wait**.
//
// **What is deliberately untouched, and why that is the claim.** Nothing in the
// lot loop, the meter or the backend listing changed for that feature: the
// endpoint guard lives in the chat loop's handler around the LLM seam
// (`core/chat.py`) and in the chat store's phase handling, so a **retried round
// never becomes an error at all** — the turn still ends on its normal `done`
// frame, the loop reads its normal outcome, and the lot moves on. The decision
// table, the task-relaunch budget and delays (the *task* relaunch, a different
// thing from a round's wait), and the meter are the code that was left alone, and
// the cases below drive a lot over a stream such a server really produces.
//
// The proof of an absence cannot be a git-diff check: a test that reads `HEAD` or
// a working tree changes meaning with every unrelated commit, and it would fail
// on the very commit that adds it. So what is asserted instead is behaviour — the
// waited turn and the clean turn are **indistinguishable to the loop**.
//
// Hermetic throughout: the SSE body is a string, the loop is a function, and no
// case sleeps for a wait's seconds — the client reads the figures, it never
// counts them.
// ---------------------------------------------------------------------------

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

// A whole lot over a scripted stream, reported as the loop itself leaves things:
// what it sent, what it recorded per turn, where it ended. The two halves of the
// claim are then a comparison between two runs, not a hand-written expectation.
async function runLotOver({
  framesFor,
  chatUrls,
  payloads,
}: {
  framesFor?: (item: BatchLotTask | undefined, turns: number) => string[] | null
  chatUrls?: string[]
  payloads?: Record<string, unknown>[]
} = {}) {
  resetBatch()
  const sent: string[] = []
  stubRoutes({ sent, tasks: [FIRST, SECOND], framesFor, chatUrls, payloads })
  await seedLot([FIRST, SECOND])

  await batch().launch()

  return {
    sent,
    outcomes: batch().outcomes.map((item) => ({ ...item })),
    status: batch().status,
    index: batch().index,
    error: chat().error,
  }
}

describe('a task turn that waited on a refused endpoint is an ordinary turn', () => {
  // A retried round never became an error, so the lot's record of a lot that
  // waited is its record of the same lot that never waited — same instructions,
  // same per-turn outcomes, same ending.
  it('a lot whose task turn waited reads exactly as the same lot without the wait', async () => {
    const waited = await runLotOver({
      framesFor: (item) =>
        item?.position === 1
          ? [reconnectingFrame({ attempt: 3, budget: 3 }), WAIT_TOKEN_FRAME, doneFrameWithWait(30)]
          : null,
    })
    const clean = await runLotOver({})

    // The loop asked each task once, with the plain instruction: the wait cost the
    // lot no relaunch and no retry note (that vocabulary is for a row the agent did
    // not mark, and the wait is not that).
    expect(waited.sent).toEqual(clean.sent)
    expect(waited.sent).toEqual([
      taskInstructionOf(FIRST),
      taskInstructionOf(SECOND),
    ])
    // One record per turn, with the loop's own outcome word — no new one.
    expect(waited.outcomes).toEqual(clean.outcomes)
    expect(waited.outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'done', markedDone: true },
      { number: 2, attempt: 0, outcome: 'done', markedDone: true },
    ])
    for (const record of waited.outcomes) {
      expect(Object.keys(record).sort()).toEqual(['attempt', 'markedDone', 'number', 'outcome'])
    }
    expect(waited.status).toBe('finished')
    expect(waited.status).toBe(clean.status)
    expect(waited.index).toBe(clean.index)
    expect(waited.error).toBeNull()
  })

  // The loop's table is the whole decision, and a waited turn's record goes
  // through it like any other: the shared functions are asked the same question
  // here that the loop asks them after a clean turn.
  it('the decision table answers the waited turn as it answers a clean one', () => {
    // The record the waited turn leaves and the record a turn with no wait in its
    // stream leave are the same shape and the same values, so the two shared
    // functions answer them alike — no new branch, no new word.
    const clean = { outcome: 'done' as TurnOutcome, markedDone: true, attempt: 0, active: true }
    const waited = { outcome: 'done' as TurnOutcome, markedDone: true, attempt: 0, active: true }
    expect(nextBatchAction(waited)).toBe(nextBatchAction(clean))
    expect(nextBatchAction(waited)).toBe('next')
    expect(taskCountedForProgress(waited)).toBe(taskCountedForProgress(clean))
    expect(taskCountedForProgress(waited)).toBe(true)
  })

  // No frontend layer retries anything. The whole wait is inside **one** request,
  // so the loop posts its task turn exactly once — and that request still carries
  // the lot's pins, untouched by the wait.
  it('the wait is one POST: the client retries nothing', async () => {
    const chatUrls: string[] = []
    const payloads: Record<string, unknown>[] = []
    const run = await runLotOver({
      chatUrls,
      payloads,
      framesFor: (item) =>
        item?.position === 1 ? [reconnectingFrame(), WAIT_TOKEN_FRAME, doneFrameWithWait()] : null,
    })

    expect(run.sent).toHaveLength(2)
    // Two tasks, two posts: task 1's turn spent its whole budget inside its own
    // stream and never came back around to the loop.
    expect(chatUrls).toHaveLength(2)
    // The two turns ran in the lot's runner, one POST each: the client retried
    // nothing of its own around the endpoint's wait.
    expect(payloads.map((payload) => payload.agentMode)).toEqual([
      RUNNER_ROW_ID,
      RUNNER_ROW_ID,
    ])
  })

  // The wait is a status line, not content, so the transcript the loop reads its
  // outcome from is unpolluted by it.
  it('writes nothing into the thread for the wait', async () => {
    const midTurn: { messages: number; text: string }[] = []
    stubRoutes({
      sent: [],
      tasks: [FIRST, SECOND],
      framesFor: (item) =>
        item?.position === 1
          ? [reconnectingFrame({ attempt: 1, budget: 3 }), WAIT_TOKEN_FRAME, doneFrameWithWait()]
          : null,
      // Only the watched stream is read: the observer is told which frames the
      // body it is streaming holds, so the lot's other, plain turn is skipped.
      onFrameApplied: (delivered, frameTexts) => {
        if (delivered !== 1 || !frameTexts.some((text) => text.includes('reconnecting'))) return
        // The frame has landed and the turn is still in flight: the phase says the
        // guard is waiting, and the thread is the two bubbles the turn opened — no
        // third row for the wait.
        expect(chat().phase).toBe('reconnecting')
        expect(chat().endpointWait?.attempt).toBe(1)
        midTurn.push({
          messages: chat().messages.length,
          text: chat()
            .messages.map((message) => message.raw)
            .join(''),
        })
      },
    })
    await seedLot([FIRST, SECOND])
    await batch().launch()

    expect(midTurn).toHaveLength(1)
    expect(midTurn[0]?.messages).toBe(2) // the instruction, and the reply's placeholder
    expect(midTurn[0]?.text).not.toContain('Reconnecting')
    expect(midTurn[0]?.text).not.toContain('502')
    // …and the lot went on normally.
    expect(batch().status).toBe('finished')
  })
})

describe('a lot whose wait ran out its budget still fails, exactly as before', () => {
  // The budget running out produces the error frame, and the lot is one job — the
  // remaining tasks are never started.
  it('an exhausted budget ends the lot on the failure it always ended on', async () => {
    const chatUrls: string[] = []
    const run = await runLotOver({
      chatUrls,
      framesFor: (item) => (item?.position === 1 ? exhaustedFrames({ waits: 3 }) : null),
    })

    expect(chatUrls).toHaveLength(1)
    expect(run.sent).toHaveLength(1) // task 2 never started
    expect(run.outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'error', markedDone: null },
    ])
    expect(run.status).toBe('failed')
    expect(batch().active).toBe(false)
    expect(batch().current).toBeNull()
    // The endpoint's sentence plus what the app already did, and the loop
    // re-spells nothing of its own — it has no new wording for a wait.
    expect(run.error).toContain('the model endpoint answered HTTP 502')
    expect(run.error).toContain('Bad Gateway')
    expect(run.error).toContain('3 further attempts')
    expect(run.error).not.toBe(
      tr('workbench.batch.abortUnmarked', {
        task: taskLabelOf(FIRST),
        retries: MAX_TASK_RETRIES,
      }),
    )
    expect(run.error).not.toBe(
      tr('workbench.batch.abortContextOverflow', {
        task: taskLabelOf(FIRST),
        retries: MAX_TASK_RETRIES,
      }),
    )
  })

  // The same lot over a bare error frame — no wait at all — leaves the identical
  // lot behind. The wait changed the sentence, not the lot's ending.
  it('ends it identically to a turn that errored with no wait in its stream', async () => {
    const exhausted = await runLotOver({
      framesFor: (item) => (item?.position === 1 ? exhaustedFrames({ waits: 3 }) : null),
    })
    const plain = await runLotOver({
      framesFor: (item) =>
        item?.position === 1
          ? [frame('error', { message: 'LLM call failed: the model endpoint answered HTTP 502' })]
          : null,
    })

    expect(exhausted.outcomes).toEqual(plain.outcomes)
    expect(exhausted.status).toBe(plain.status)
    expect(exhausted.index).toBe(plain.index)
    expect(exhausted.sent).toEqual(plain.sent)
    expect(
      nextBatchAction({ outcome: 'error', markedDone: null, attempt: 0, active: true }),
    ).toBe('failed')
  })
})

// "The only batch-visible difference is that the transcript shows the wait and
// **the bar holds still during it**." The bar renders from `index` and `current`;
// a wait touches neither — and the reading below happens while the wait really is
// on screen, mid-turn, with the stream still owed.
describe('the batch meter holds still through a wait', () => {
  it('its value and its counter do not move while a waited turn is in flight', async () => {
    const readings: {
      afterFrame: number
      phase: string
      value: string
      counter: string
      aria: string
    }[] = []
    stubRoutes({
      sent: [],
      tasks: [FIRST, SECOND],
      framesFor: (item) =>
        item?.position === 1
          ? [
              reconnectingFrame({ attempt: 1, budget: 3, waitSeconds: 10 }),
              WAIT_TOKEN_FRAME,
              doneFrameWithWait(30),
            ]
          : null,
      // Read at every frame boundary of the waited stream only: task 2's plain
      // turn holds no wait frame and is skipped.
      onFrameApplied: (delivered, frameTexts) => {
        if (!frameTexts.some((text) => text.includes('reconnecting'))) return
        readings.push({
          afterFrame: delivered,
          phase: chat().phase,
          value: screen.getByTestId('batch-progress-bar').getAttribute('aria-valuenow') ?? '',
          counter: screen.getByTestId('batch-progress-counter').textContent ?? '',
          aria: screen.getByTestId('batch-progress-bar').getAttribute('aria-label') ?? '',
        })
      },
    })
    await seedLot([FIRST, SECOND])

    // The bar is mounted before the launch, and the launch is what makes it
    // render: it shows nothing for an idle lot.
    const view = render(
      <Providers>
        <BatchProgressBar />
      </Providers>,
    )
    await batch().launch()
    view.unmount()

    // Three readings: after the wait's frame, after the replayed round's answer,
    // after its `done` — i.e. the whole of the wait and its end, all before the
    // completion check could move anything.
    expect(readings.map((item) => item.afterFrame)).toEqual([1, 2, 3])
    // The first one is the wait itself: the phase is the new one and the
    // composer's line holds the frame's four fields.
    expect(readings[0]?.phase).toBe('reconnecting')
    for (const reading of readings) {
      // Nothing completed and nothing else started, so the meter reads exactly
      // what it did one frame ago: task 1 in flight, no task finished yet.
      expect(reading.value).toBe('0')
      expect(reading.counter).toBe('1/2 task')
      expect(reading.aria).toContain('task 1 of 2')
    }
    // And the lot went on to finish, filling the bar the ordinary way.
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
  })
})

// The absence, asserted as behaviour rather than as a scan of the source text: a
// test that reads files is a test that changes meaning with every unrelated
// commit. The lot loop, the meter and the completion check have no branch for the
// round wait, so a waited lot and a clean lot are the same lot to all three.
describe('the batch files grew no part of the round wait', () => {
  const OUTCOME_WORDS: readonly TurnOutcome[] = [
    'done',
    'truncated',
    'capped',
    'stopped',
    'not-started',
    'error',
  ]

  it('the lot loop records a waited turn with no new word and no extra record', async () => {
    const waited = await runLotOver({
      framesFor: (item) =>
        item?.position === 1 ? [reconnectingFrame(), WAIT_TOKEN_FRAME, doneFrameWithWait()] : null,
    })
    const clean = await runLotOver({})

    // One record per task, whatever the stream carried, and every outcome word is
    // one the loop already had.
    expect(waited.outcomes).toHaveLength(clean.outcomes.length)
    for (const record of waited.outcomes) {
      expect(OUTCOME_WORDS).toContain(record.outcome)
    }
  })

  it('the meter states a waited lot exactly as it states a clean one', async () => {
    const titles: string[] = []
    for (const waited of [true, false]) {
      resetBatch()
      stubRoutes({
        sent: [],
        tasks: [FIRST],
        // The lot is read *after* it ended, which is when the bar keeps its
        // record: a lot that merely finished puts no meter on screen.
        markedAfter: { 1: Infinity },
        framesFor: (item) =>
          waited && item?.position === 1
            ? [reconnectingFrame(), WAIT_TOKEN_FRAME, doneFrameWithWait()]
            : null,
      })
      await seedLot([FIRST])
      const view = render(
        <Providers>
          <BatchProgressBar />
        </Providers>,
      )
      await batch().launch()
      titles.push(screen.getByTestId('batch-progress-counter').getAttribute('title') ?? '')
      view.unmount()
    }

    expect(titles[0]).toBe(titles[1])
    expect(titles[0]).toContain('task 1: turn finished')
  })

  it('the completion check reads only the lot, whatever the stream carried', async () => {
    const listingCalls: string[] = []
    stubRoutes({
      sent: [],
      tasks: [FIRST],
      listingCalls,
      framesFor: () => [reconnectingFrame(), WAIT_TOKEN_FRAME, doneFrameWithWait()],
    })
    await seedLot([FIRST])
    await batch().launch()

    // One lot re-read per turn, judged on the row's `state` alone: the wait
    // changed nothing about how the check runs.
    expect(listingCalls).toHaveLength(1)
    expect(batch().outcomes[0]?.markedDone).toBe(true)
  })
})
