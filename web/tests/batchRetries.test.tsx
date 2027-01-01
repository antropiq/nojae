import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import {
  CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE,
  MAX_TASK_RETRIES,
  RELAUNCH_DELAYS_MS,
  RETRY_NOTE_TEMPLATE,
  TASK_INSTRUCTION_TEMPLATE,
  lotAbortSentence,
  lotSignOutSentence,
  nextBatchAction,
  relaunchDelayMs,
  retryReasonFor,
  taskCountedForProgress,
  taskInstruction,
  taskInstructionForAttempt,
  taskLabelOf,
  type TurnOutcome,
} from '../src/store/batch'
import { BatchProgressBar } from '../src/features/workbench/batch/BatchProgressBar'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import {
  RUNNER_ROW_LABEL,
  batch,
  chat,
  frame,
  relaunchWaits,
  resetBatch,
  seedLot,
  stubRoutes,
  task,
} from './support/batch-harness'

// ---------------------------------------------------------------------------
// Layer 1 (jsdom): the retry rule of batch mode. A task is finished when its row
// reads `done` — the task-runner agent's own acknowledgement through the
// planning connector, and the lot re-read is how the loop reads it. What is
// asserted here is the decision table and the loop that acts on it, against a
// stubbed /api/chat and /api/batch/tasks: the outcome wording and the retry note
// are e2e/visual concerns.
//
// The route stubs, the scripted streams and the lot's rows live in
// `support/batch-harness.ts`, shared with the two neighbouring suites: the lot's
// pins and launch gates, and the endpoint wait.
// ---------------------------------------------------------------------------

//: One task of the lot these cases run, and the two the suites share.
const FIRST = task(1, 'Wire the store')
const SECOND = task(2, 'Retire the files')

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

// ---------------------------------------------------------------------------
// The pure rules first: the decision table, and the message a retry carries.

describe('the retry note', () => {
  it('the first attempt is the plain instruction, byte for byte', () => {
    expect(taskInstructionForAttempt(FIRST, FIRST.content, 0)).toBe(
      taskInstruction(FIRST, FIRST.content),
    )
    expect(taskInstructionForAttempt(FIRST, FIRST.content)).toBe(
      TASK_INSTRUCTION_TEMPLATE.replace('<task_position>', '1')
        .replace('<task_title>', 'Wire the store')
        .replace('<task_id>', String(FIRST.id))
        .replace('<task_body>', FIRST.content),
    )
  })

  // Acceptance 14: the turn's message carries the task's own markdown, verbatim,
  // and names the task it is about — no path, no folder, no `done` move.
  it('the instruction carries the body verbatim and never a path', () => {
    const body = '# Wire the store\n\nMove the reads onto rows.\n'
    const instruction = taskInstruction(FIRST, body)

    expect(instruction).toContain(body)
    expect(instruction).toContain(taskLabelOf(FIRST))
    expect(instruction).toContain(`task id ${FIRST.id}`)
    for (const absent of ['todos/', 'todos/done', 'move it into', '<task_']) {
      expect(instruction).not.toContain(absent)
    }
  })

  it('a relaunch appends the note naming the retry number', () => {
    // The wording is the architect's and the model acts on it, so it is pinned
    // verbatim — the emphasis is what tells it the *state write* is the missing
    // step.
    expect(taskInstructionForAttempt(FIRST, FIRST.content, 1)).toBe(
      taskInstruction(FIRST, FIRST.content) +
        '\n\n' +
        'Important: The task as been relaunch because *it has not been marked* ' +
        '**done** (retry number *1*)',
    )
  })

  it('the note carries the retry number of the attempt being made', () => {
    for (const attempt of [1, 2, MAX_TASK_RETRIES]) {
      expect(taskInstructionForAttempt(SECOND, SECOND.content, attempt)).toContain(
        `(retry number *${attempt}*)`,
      )
    }
    expect(RETRY_NOTE_TEMPLATE).toContain('<retry_number>')
  })

  it('the note of an overflow relaunch says what ran out', () => {
    // The model is the only one who can keep the next attempt inside the window,
    // so this note names the overflow instead of the missing state write.
    const note = taskInstructionForAttempt(FIRST, FIRST.content, 2, 'context-overflow')
    expect(note).toContain('exceeded the model context window')
    expect(note).toContain('(retry number *2*)')
    expect(note).not.toContain('has not been marked')
    expect(CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE).toContain('<retry_number>')
  })
})

// The reason a relaunch happens is read off the last attempt's outcome, and it
// selects both the note above and the abort sentence below — never the flow.
describe('retryReasonFor', () => {
  it('only the refusal that named its own cause says more than the row', () => {
    expect(retryReasonFor('context-overflow')).toBe('context-overflow')
    for (const outcome of ['done', 'truncated', 'capped', 'stopped'] as TurnOutcome[]) {
      expect(retryReasonFor(outcome)).toBe('unmarked')
    }
  })
})

describe('lotAbortSentence', () => {
  it('each reason explains itself, and both name the task and the budget', () => {
    for (const reason of ['unmarked', 'context-overflow'] as const) {
      const sentence = lotAbortSentence(FIRST, reason)
      expect(sentence).toContain(taskLabelOf(FIRST))
      expect(sentence).toContain(String(MAX_TASK_RETRIES))
      expect(sentence).toContain('remaining tasks were not started')
    }
    expect(lotAbortSentence(FIRST, 'context-overflow')).toContain('context window')
    expect(lotAbortSentence(FIRST, 'unmarked')).toContain('not marked')
  })
})

// The relaunch wait: a rising schedule so a brief network cut (under 5s) is
// absorbed by the first relaunch instead of costing a wasted turn.
describe('relaunchDelayMs', () => {
  it('waits 5s, then 15s, then 30s before each relaunch', () => {
    expect([relaunchDelayMs(1), relaunchDelayMs(2), relaunchDelayMs(3)]).toEqual([
      5000, 15000, 30000,
    ])
  })

  it('never waits for the first try, nor past the schedule', () => {
    expect(relaunchDelayMs(0)).toBe(0)
    expect(relaunchDelayMs(-1)).toBe(0)
    expect(relaunchDelayMs(4)).toBe(30000) // last entry repeats (unreachable)
  })
})

describe('taskCountedForProgress', () => {
  it('a turn that ran to its end fills the bar', () => {
    for (const outcome of ['done', 'truncated', 'capped'] as TurnOutcome[]) {
      expect(taskCountedForProgress({ outcome, markedDone: true })).toBe(true)
    }
  })

  it('a turn whose task row was not marked does not', () => {
    expect(taskCountedForProgress({ outcome: 'done', markedDone: false })).toBe(false)
  })

  it('an inconclusive check does not count as completed progress', () => {
    expect(taskCountedForProgress({ outcome: 'done', markedDone: null })).toBe(false)
  })

  it('a sign-out stop never counts as progress', () => {
    for (const markedDone of [true, false, null] as const) {
      expect(taskCountedForProgress({ outcome: 'signed-out', markedDone })).toBe(false)
    }
  })

  it('a stopped, failed or never-started turn never counts', () => {
    for (const outcome of ['stopped', 'error', 'not-started'] as TurnOutcome[]) {
      expect(taskCountedForProgress({ outcome, markedDone: true })).toBe(false)
    }
  })
})

describe('lotSignOutSentence', () => {
  it('is the lot’s own stop sentence, never the server’s refusal and never a failure', () => {
    const sentence = lotSignOutSentence(FIRST)
    expect(sentence).toContain('stopped')
    expect(sentence).toContain('sign-in')
    expect(sentence).toContain(taskLabelOf(FIRST))
    // The server's sentence is dropped by the session seam, and a model failure
    // still reads as a failure — this is neither.
    expect(sentence).not.toContain('Invalid credentials')
    expect(sentence).not.toContain('failed')
  })
})

describe('nextBatchAction', () => {
  it('a task row not marked done is relaunched, with a rising retry number', () => {
    for (let attempt = 0; attempt < MAX_TASK_RETRIES; attempt += 1) {
      expect(nextBatchAction({ outcome: 'done', markedDone: false, attempt, active: true })).toBe(
        'retry',
      )
    }
  })

  it('once the retry budget is spent the whole lot is aborted', () => {
    expect(
      nextBatchAction({
        outcome: 'done',
        markedDone: false,
        attempt: MAX_TASK_RETRIES,
        active: true,
      }),
    ).toBe('abort')
  })

  it('only a confirmed done row lets the lot move on', () => {
    expect(nextBatchAction({ outcome: 'done', markedDone: true, attempt: 0, active: true })).toBe(
      'next',
    )
    expect(nextBatchAction({ outcome: 'done', markedDone: null, attempt: 0, active: true })).toBe(
      'retry',
    )
  })

  it('Stop outranks a pending retry', () => {
    expect(nextBatchAction({ outcome: 'done', markedDone: false, attempt: 0, active: false })).toBe(
      'stopped',
    )
    expect(
      nextBatchAction({ outcome: 'stopped', markedDone: null, attempt: 2, active: true }),
    ).toBe('stopped')
  })

  it('a failed turn ends the lot before the completion check can matter', () => {
    for (const outcome of ['error', 'not-started'] as TurnOutcome[]) {
      expect(nextBatchAction({ outcome, markedDone: false, attempt: 0, active: true })).toBe(
        'failed',
      )
    }
  })

  it('a lost sign-in ends the lot as a stop, never a failure or a retry', () => {
    // Not `failed` (the task did not fail), not `retry` (there is no talking to
    // a refused server), and the completion check never runs on it.
    expect(
      nextBatchAction({ outcome: 'signed-out', markedDone: null, attempt: 0, active: true }),
    ).toBe('stopped')
    expect(
      nextBatchAction({ outcome: 'signed-out', markedDone: false, attempt: 2, active: true }),
    ).toBe('stopped')
  })
})

// ---------------------------------------------------------------------------
// The loop. `/api/chat` answers every turn with a normal `done` frame;
// `/api/batch/tasks` reports each row's `state`, which is the only evidence the
// retry rule reads.

describe('the loop relaunches a task whose row was never marked done', () => {
  // The path every lot took before retries existed stays exactly as it was: a task
  // whose row reads `done` is never asked about again — and the next task starts
  // on a wiped conversation, because the screen is reset between tasks (the LLM
  // context already was: a task turn posts its instruction alone).
  it('moves on when the task row reads done', async () => {
    const sent: string[] = []
    const threads: number[] = []
    stubRoutes({
      sent,
      tasks: [FIRST, SECOND], // every turn marks its own task done
      duringTurn: () => threads.push(chat().messages.length),
    })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    expect(sent).toEqual([
      taskInstruction(FIRST, FIRST.content),
      taskInstruction(SECOND, SECOND.content),
    ])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
    expect(batch().outcomes.map((item) => item.markedDone)).toEqual([true, true])
    expect(chat().error).toBeNull()
    // Task 1's turn opened two bubbles; task 2's turn opened two of its own on a
    // thread that had been wiped — never four. The clock went back to blank with it.
    expect(threads).toEqual([2, 2])
    expect(chat().session.startedAt).toBe(0)
    expect(chat().messages).toHaveLength(2)
  })

  it('relaunches the task once, then takes the next one', async () => {
    const sent: string[] = []
    // Task 1's agent forgets the state write on its first turn and does it on the
    // retry.
    stubRoutes({ sent, tasks: [FIRST, SECOND], markedAfter: { 1: 2 } })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    expect(sent).toEqual([
      taskInstruction(FIRST, FIRST.content),
      taskInstructionForAttempt(FIRST, FIRST.content, 1),
      taskInstruction(SECOND, SECOND.content),
    ])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
    // One record per *turn*: the relaunch is what the bar's title reports.
    expect(batch().outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'done', markedDone: false },
      { number: 1, attempt: 1, outcome: 'done', markedDone: true },
      { number: 2, attempt: 0, outcome: 'done', markedDone: true },
    ])
  })

  it('does not let the bar claim a task it is about to redo', async () => {
    const sent: string[] = []
    stubRoutes({ sent, tasks: [FIRST], markedAfter: { 1: 2 } })
    await seedLot([FIRST])

    await batch().launch()

    expect(batch().outcomes.map((item) => item.markedDone)).toEqual([false, true])
    expect(batch().outcomes[0]?.outcome).toBe('done')
    // The unmarked turn left the bar where it was; the retry filled it.
    expect(batch().index).toBe(1)
  })

  // Acceptance 15: the budget is what stops the loop, not the model's good
  // intentions: n runs from 1 to MAX_TASK_RETRIES, then the remaining tasks are
  // never started.
  it('aborts the lot once the retry budget is spent', async () => {
    const sent: string[] = []
    // Task 1's row is never marked done: context overflow, a dead tool, or an
    // agent that simply will not write the state.
    stubRoutes({ sent, tasks: [FIRST, SECOND], markedAfter: { 1: Infinity } })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    // The waits the loop actually asked for are the rising schedule, in order.
    expect(relaunchWaits()).toEqual([...RELAUNCH_DELAYS_MS])
    // The first try plus MAX_TASK_RETRIES relaunches, all about task 1.
    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    for (let attempt = 1; attempt <= MAX_TASK_RETRIES; attempt += 1) {
      expect(sent[attempt]).toBe(taskInstructionForAttempt(FIRST, FIRST.content, attempt))
    }
    // Every relaunch says why it is being made.
    for (let attempt = 1; attempt <= MAX_TASK_RETRIES; attempt += 1) {
      expect(sent[attempt]).toContain('has not been marked')
      expect(sent[attempt]).toContain(`(retry number *${attempt}*)`)
    }
    // Task 2 was never started: the lot is one job.
    expect(sent.every((text) => text.includes(taskLabelOf(FIRST)))).toBe(true)
    expect(batch().status).toBe('failed')
    expect(batch().outcomes).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.every((item) => item.markedDone === false)).toBe(true)
    expect(chat().error).toContain(taskLabelOf(FIRST))
    expect(chat().error).toContain(String(MAX_TASK_RETRIES))
    // An aborted lot leaves the app launchable again, like any failed one.
    expect(batch().active).toBe(false)
    expect(batch().current).toBeNull()
  })

  // Context overflow (the reply cut short) and tool-iteration overflow both used to
  // let the lot move on: the row staying unmarked is what now says the task is not
  // finished, whatever shape the turn ended in.
  it('relaunches a turn that was cut short and left the row unmarked', async () => {
    const sent: string[] = []
    stubRoutes({
      sent,
      tasks: [FIRST, SECOND],
      // Nothing is ever marked: the re-read keeps reporting both rows as they are.
      markedAfter: { 1: Infinity, 2: Infinity },
      // The honest server-cut signal: an `error` frame carrying `truncated`.
      framesFor: () => [
        frame('token', { text: 'half an answer' }),
        frame('error', { message: 'stream cut short', truncated: true }),
      ],
    })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.map((item) => item.outcome)).toEqual(
      Array.from({ length: MAX_TASK_RETRIES + 1 }, () => 'truncated' as TurnOutcome),
    )
    expect(batch().outcomes.every((item) => item.markedDone === false)).toBe(true)
    expect(batch().status).toBe('failed')
  })

  // A task turn the chat route refused before any frame (a folder that already has
  // a reply streaming in it) is not progress: the loop reads the error line and the
  // lot fails, rather than waiting on a phase that never moves.
  it('a refused task turn fails the lot instead of hanging on it', async () => {
    const sent: string[] = []
    stubRoutes({
      sent,
      tasks: [FIRST, SECOND],
      refuseTurns: 'Cannot start a chat reply: /w/tab-a has a chat reply streaming in it',
    })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().status).toBe('failed')
    expect(batch().active).toBe(false)
    expect(chat().error).toContain('/w/tab-a')
    expect(chat().error).toContain('streaming')
    // The refused turn left no bubble behind, and the tab is sendable again.
    expect(chat().phase).toBe('idle')
    expect(chat().messages.some((message) => message.role === 'assistant')).toBe(false)
  })

  // Without a confirmed done row the task cannot be skipped, even if every read fails.
  it('an unreadable completion row uses the retry budget instead of skipping the task', async () => {
    const sent: string[] = []
    stubRoutes({ sent, tasks: [FIRST, SECOND], failListing: true })
    await seedLot([FIRST, SECOND])

    await batch().launch()

    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.map((item) => item.markedDone)).toEqual(
      Array.from({ length: MAX_TASK_RETRIES + 1 }, () => null),
    )
    expect(batch().status).toBe('failed')
    expect(batch().index).toBe(0)
    expect(chat().error).toContain(taskLabelOf(FIRST))
    expect(chat().error).toContain(String(MAX_TASK_RETRIES))
  })

  // Stop during the turn that left the row unmarked: relaunching it would be
  // restarting work the user just interrupted. The meter keeps that outcome on
  // screen — the app bar's pill is transient, this bar's status is not — and names
  // the agent the run pinned, in the list's own words.
  it('Stop wins over a pending retry', async () => {
    const sent: string[] = []
    stubRoutes({
      sent,
      tasks: [FIRST, SECOND],
      markedAfter: { 1: Infinity },
      duringTurn: () => batch().stopLot(),
    })
    await seedLot([FIRST, SECOND], { agent: 'architect' })
    const view = render(
      <Providers>
        <BatchProgressBar />
      </Providers>,
    )

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'stopped', markedDone: null },
    ])
    expect(batch().status).toBe('stopped')
    expect(batch().index).toBe(0)
    // The transcript survives, like an interactive Stop's.
    expect(chat().messages.length).toBeGreaterThan(0)
    expect(screen.getByTestId('batch-progress')).toBeInTheDocument()
    // The bar names the agent the run really uses: the lot's Task runner, not the
    // selection this tab happened to be showing.
    expect(screen.getByTestId('batch-progress-agent').textContent).toBe(
      `tasks run in ${RUNNER_ROW_LABEL} mode`,
    )
    // A stopped turn advances nothing, so the counter holds at the completed count;
    // the record of what the lot got through is in the title.
    expect(screen.getByTestId('batch-progress-counter').textContent).toBe('0/2 task')
    const title = screen.getByTestId('batch-progress-counter').getAttribute('title') ?? ''
    expect(title).toContain('task 1: stopped')
    expect(title).toContain('batch stopped by you')
    view.unmount()
  })
})

// ---------------------------------------------------------------------------
// Acceptance 17: the frontend table and the backend's `next_batch_action` are
// two implementations that must agree. The rows below are the backend's own
// (`tests/test_background_lot_runner.py::TestTheDecisionTable`), spelled the same
// way, so a change on either side that the other did not take fails here.
describe('the decision table agrees with the backend twin', () => {
  const ROWS: readonly [TurnOutcome, boolean | null, number, boolean, string][] = [
    ['done', true, 0, true, 'next'],
    ['done', null, 0, true, 'retry'],
    ['done', null, 2, true, 'retry'],
    ['done', null, 3, true, 'abort'],
    ['done', false, 0, true, 'retry'],
    ['done', false, 2, true, 'retry'],
    ['done', false, 3, true, 'abort'],
    ['truncated', false, 0, true, 'retry'],
    ['capped', true, 0, true, 'next'],
    ['context-overflow', null, 0, true, 'retry'],
    ['context-overflow', null, 3, true, 'abort'],
    ['context-overflow', null, 1, false, 'stopped'],
    ['error', null, 0, true, 'failed'],
    ['not-started', null, 0, true, 'failed'],
    ['stopped', null, 1, true, 'stopped'],
    ['done', true, 0, false, 'stopped'],
  ]

  it('answers every backend row the same way', () => {
    for (const [outcome, markedDone, attempt, active, expected] of ROWS) {
      expect({
        outcome,
        markedDone,
        attempt,
        active,
        action: nextBatchAction({
          outcome,
          markedDone,
          attempt,
          active,
        }),
      }).toEqual({ outcome, markedDone, attempt, active, action: expected })
    }
  })

  it('keeps the same retry budget and ladder as the backend', () => {
    // The number and the schedule are the two halves of the ladder; a change to
    // either without the backend's own is a drift the rows above cannot see.
    expect(MAX_TASK_RETRIES).toBe(3)
    expect(RELAUNCH_DELAYS_MS).toEqual([5000, 15000, 30000])
  })
})
