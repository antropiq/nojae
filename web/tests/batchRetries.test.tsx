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
  type TurnOutcome,
} from '../src/store/batch'
import { BatchProgressBar } from '../src/features/workbench/batch/BatchProgressBar'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import {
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
// Layer 1 (jsdom): the retry rule of batch mode. A task is finished when its
// file has left the lot folder — the move into `done/` is the agent's own
// acknowledgement, and the re-listing (the only file surface batch mode has) is
// how the loop reads it. What is asserted here is the decision table and the
// loop that acts on it, against a stubbed /api/chat and /api/batch/tasks: the
// outcome wording and the retry note are e2e/visual concerns.
//
// The route stubs, the scripted streams and the lot folder live in
// `support/batch-harness.ts`, shared with the two neighbouring suites: the lot's
// pins and launch gates, and the endpoint wait.
// ---------------------------------------------------------------------------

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
    expect(taskInstructionForAttempt('todos/ed-01-a.md', 0)).toBe(
      taskInstruction('todos/ed-01-a.md'),
    )
    expect(taskInstructionForAttempt('todos/ed-01-a.md')).toBe(
      TASK_INSTRUCTION_TEMPLATE.replace('<task_location>', 'todos/ed-01-a.md'),
    )
  })

  it('a relaunch appends the note naming the retry number', () => {
    // The wording is the architect's and the model acts on it, so it is pinned
    // verbatim — the emphasis is what tells it the *move* is the missing step.
    expect(taskInstructionForAttempt('todos/ed-01-a.md', 1)).toBe(
      "You've been given task: todos/ed-01-a.md to proceed. Do the coding " +
        'tasks needed to implement the feature. Once done move it into the ' +
        'todos/done folder.\n\n' +
        'Important: The task as been relaunch because *it has not been moved* ' +
        'to the **todos/done** folder (retry number *1*)',
    )
  })

  it('the note carries the retry number of the attempt being made', () => {
    for (const attempt of [1, 2, MAX_TASK_RETRIES]) {
      expect(taskInstructionForAttempt('todos/ed-02-b.md', attempt)).toContain(
        `(retry number *${attempt}*)`,
      )
    }
    expect(RETRY_NOTE_TEMPLATE).toContain('<retry_number>')
  })

  it('the note of an overflow relaunch says what ran out', () => {
    // The model is the only one who can keep the next attempt inside the window,
    // so this note names the overflow instead of the missing move.
    const note = taskInstructionForAttempt('todos/ed-01-a.md', 2, 'context-overflow')
    expect(note).toContain('exceeded the model context window')
    expect(note).toContain('(retry number *2*)')
    expect(note).not.toContain('has not been moved')
    expect(CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE).toContain('<retry_number>')
  })
})

// The reason a relaunch happens is read off the last attempt's outcome, and it
// selects both the note above and the abort sentence below — never the flow.
describe('retryReasonFor', () => {
  it('only the refusal that named its own cause says more than the file', () => {
    expect(retryReasonFor('context-overflow')).toBe('context-overflow')
    for (const outcome of ['done', 'truncated', 'capped', 'stopped'] as TurnOutcome[]) {
      expect(retryReasonFor(outcome)).toBe('unmoved')
    }
  })
})

describe('lotAbortSentence', () => {
  it('each reason explains itself, and both name the task and the budget', () => {
    for (const reason of ['unmoved', 'context-overflow'] as const) {
      const sentence = lotAbortSentence('todos/ed-01-a.md', reason)
      expect(sentence).toContain('todos/ed-01-a.md')
      expect(sentence).toContain(String(MAX_TASK_RETRIES))
      expect(sentence).toContain('remaining tasks were not started')
    }
    expect(lotAbortSentence('todos/ed-01-a.md', 'context-overflow')).toContain('context window')
    expect(lotAbortSentence('todos/ed-01-a.md', 'unmoved')).toContain('lot folder')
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
      expect(taskCountedForProgress({ outcome, moved: true })).toBe(true)
    }
  })

  it('a turn whose task file is still in the lot does not', () => {
    expect(taskCountedForProgress({ outcome: 'done', moved: false })).toBe(false)
  })

  it('an inconclusive check still counts: the lot was not told it failed', () => {
    expect(taskCountedForProgress({ outcome: 'done', moved: null })).toBe(true)
  })

  it('a sign-out stop never counts as progress', () => {
    for (const moved of [true, false, null] as const) {
      expect(taskCountedForProgress({ outcome: 'signed-out', moved })).toBe(false)
    }
  })

  it('a stopped, failed or never-started turn never counts', () => {
    for (const outcome of ['stopped', 'error', 'not-started'] as TurnOutcome[]) {
      expect(taskCountedForProgress({ outcome, moved: true })).toBe(false)
    }
  })
})

describe('lotSignOutSentence', () => {
  it('is the lot’s own stop sentence, never the server’s refusal and never a failure', () => {
    const sentence = lotSignOutSentence('todos/ed-01-a.md')
    expect(sentence).toContain('stopped')
    expect(sentence).toContain('sign-in')
    expect(sentence).toContain('todos/ed-01-a.md')
    // The server's sentence is dropped by the session seam, and a model failure
    // still reads as a failure — this is neither.
    expect(sentence).not.toContain('Invalid credentials')
    expect(sentence).not.toContain('failed')
  })
})

describe('nextBatchAction', () => {
  it('a task file still in the lot is relaunched, with a rising retry number', () => {
    for (let attempt = 0; attempt < MAX_TASK_RETRIES; attempt += 1) {
      expect(nextBatchAction({ outcome: 'done', moved: false, attempt, active: true })).toBe(
        'retry',
      )
    }
  })

  it('once the retry budget is spent the whole lot is aborted', () => {
    expect(
      nextBatchAction({ outcome: 'done', moved: false, attempt: MAX_TASK_RETRIES, active: true }),
    ).toBe('abort')
  })

  it('a moved task, and an unjudgeable one, let the lot move on', () => {
    for (const moved of [true, null] as const) {
      expect(nextBatchAction({ outcome: 'done', moved, attempt: 0, active: true })).toBe('next')
    }
  })

  it('Stop outranks a pending retry', () => {
    expect(nextBatchAction({ outcome: 'done', moved: false, attempt: 0, active: false })).toBe(
      'stopped',
    )
    expect(nextBatchAction({ outcome: 'stopped', moved: null, attempt: 2, active: true })).toBe(
      'stopped',
    )
  })

  it('a failed turn ends the lot before the completion check can matter', () => {
    for (const outcome of ['error', 'not-started'] as TurnOutcome[]) {
      expect(nextBatchAction({ outcome, moved: false, attempt: 0, active: true })).toBe('failed')
    }
  })

  it('a lost sign-in ends the lot as a stop, never a failure or a retry', () => {
    // Not `failed` (the task did not fail), not `retry` (there is no talking to
    // a refused server), and the completion check never runs on it.
    expect(
      nextBatchAction({ outcome: 'signed-out', moved: null, attempt: 0, active: true }),
    ).toBe('stopped')
    expect(nextBatchAction({ outcome: 'signed-out', moved: false, attempt: 2, active: true })).toBe(
      'stopped',
    )
  })
})

// ---------------------------------------------------------------------------
// The loop. `/api/chat` answers every turn with a normal `done` frame;
// `/api/batch/tasks` reports what is *still* in the lot folder, which is the only
// evidence the retry rule reads.

describe('the loop relaunches a task whose file never left the lot', () => {
  // The path every lot took before retries existed stays exactly as it was: a task
  // whose file left the folder is never asked about again — and the next task
  // starts on a wiped conversation, because the screen is reset between tasks (the
  // LLM context already was: a task turn posts its instruction alone).
  it('moves on when the task file left the lot folder', async () => {
    const sent: string[] = []
    const threads: number[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items, // every turn moves its own task file
      duringTurn: () => threads.push(chat().messages.length),
    })
    await seedLot(items)

    await batch().launch()

    expect(sent).toEqual([taskInstruction('todos/ed-01-a.md'), taskInstruction('todos/ed-02-b.md')])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
    expect(batch().outcomes.map((item) => item.moved)).toEqual([true, true])
    expect(chat().error).toBeNull()
    // Task 1's turn opened two bubbles; task 2's turn opened two of its own on a
    // thread that had been wiped — never four. The clock went back to blank with it.
    expect(threads).toEqual([2, 2])
    expect(chat().session.startedAt).toBe(0)
    expect(chat().messages).toHaveLength(2)
  })

  it('relaunches the task once, then takes the next one', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    // Task 1's agent forgets the move on its first turn and does it on the retry.
    stubRoutes({ sent, tasks: items, movedAfter: { 1: 2 } })
    await seedLot(items)

    await batch().launch()

    expect(sent).toEqual([
      taskInstruction('todos/ed-01-a.md'),
      taskInstructionForAttempt('todos/ed-01-a.md', 1),
      taskInstruction('todos/ed-02-b.md'),
    ])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
    // One record per *turn*: the relaunch is what the bar's title reports.
    expect(batch().outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'done', moved: false },
      { number: 1, attempt: 1, outcome: 'done', moved: true },
      { number: 2, attempt: 0, outcome: 'done', moved: true },
    ])
  })

  it('does not let the bar claim a task it is about to redo', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, movedAfter: { 1: 2 } })
    await seedLot(items)

    await batch().launch()

    expect(batch().outcomes.map((item) => item.moved)).toEqual([false, true])
    expect(batch().outcomes[0]?.outcome).toBe('done')
    // The unfinished turn left the bar where it was; the retry filled it.
    expect(batch().index).toBe(1)
  })

  // The budget is what stops the loop, not the model's good intentions: n runs
  // from 1 to MAX_TASK_RETRIES, then the remaining tasks are never started.
  it('aborts the lot once the retry budget is spent', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    // Task 1's file never leaves the folder: context overflow, a dead tool, or an
    // agent that simply will not do the move.
    stubRoutes({ sent, tasks: items, movedAfter: { 1: Infinity } })
    await seedLot(items)

    await batch().launch()

    // The waits the loop actually asked for are the rising schedule, in order.
    expect(relaunchWaits()).toEqual([...RELAUNCH_DELAYS_MS])
    // The first try plus MAX_TASK_RETRIES relaunches, all about task 1.
    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    for (let attempt = 1; attempt <= MAX_TASK_RETRIES; attempt += 1) {
      expect(sent[attempt]).toBe(taskInstructionForAttempt('todos/ed-01-a.md', attempt))
    }
    // Task 2 was never started: the lot is one job.
    expect(sent.every((text) => text.includes('todos/ed-01-a.md'))).toBe(true)
    expect(batch().status).toBe('failed')
    expect(batch().outcomes).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.every((item) => item.moved === false)).toBe(true)
    expect(chat().error).toContain('todos/ed-01-a.md')
    expect(chat().error).toContain(String(MAX_TASK_RETRIES))
    // An aborted lot leaves the app launchable again, like any failed one.
    expect(batch().active).toBe(false)
    expect(batch().current).toBeNull()
  })

  // Context overflow (the reply cut short) and tool-iteration overflow both used to
  // let the lot move on: the file staying in the folder is what now says the task
  // is not finished, whatever shape the turn ended in.
  it('relaunches a turn that was cut short and left the file in the lot', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      // Nothing ever leaves the lot: the re-listing keeps reporting both files.
      movedAfter: { 1: Infinity, 2: Infinity },
      // The honest server-cut signal: an `error` frame carrying `truncated`.
      framesFor: () => [
        frame('token', { text: 'half an answer' }),
        frame('error', { message: 'stream cut short', truncated: true }),
      ],
    })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(MAX_TASK_RETRIES + 1)
    expect(batch().outcomes.map((item) => item.outcome)).toEqual(
      Array.from({ length: MAX_TASK_RETRIES + 1 }, () => 'truncated' as TurnOutcome),
    )
    expect(batch().outcomes.every((item) => item.moved === false)).toBe(true)
    expect(batch().status).toBe('failed')
  })

  // A task turn the chat route refused before any frame (a folder that already has
  // a reply streaming in it) is not progress: the loop reads the error line and the
  // lot fails, rather than waiting on a phase that never moves.
  it('a refused task turn fails the lot instead of hanging on it', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      refuseTurns: 'Cannot start a chat reply: /w/tab-a has a chat reply streaming in it',
    })
    await seedLot(items)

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

  // A listing that cannot answer is not evidence of an unfinished task: it must not
  // burn turns relaunching work that was already done.
  it('a listing that fails does not trigger a retry', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({ sent, tasks: items, failListing: true })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(2)
    expect(batch().outcomes.map((item) => item.moved)).toEqual([null, null])
    expect(batch().status).toBe('finished')
    expect(batch().index).toBe(2)
    expect(chat().error).toBeNull()
  })

  // Stop during the turn that left the file in place: relaunching it would be
  // restarting work the user just interrupted. The meter keeps that outcome on
  // screen — the app bar's pill is transient, this bar's status is not — and names
  // the agent the run pinned, in the list's own words.
  it('Stop wins over a pending retry', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      movedAfter: { 1: Infinity },
      duringTurn: () => batch().stopLot(),
    })
    await seedLot(items, { agent: 'architect' })
    const view = render(
      <Providers>
        <BatchProgressBar />
      </Providers>,
    )

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().outcomes).toEqual([{ number: 1, attempt: 0, outcome: 'stopped', moved: null }])
    expect(batch().status).toBe('stopped')
    expect(batch().index).toBe(0)
    // The transcript survives, like an interactive Stop's.
    expect(chat().messages.length).toBeGreaterThan(0)
    expect(screen.getByTestId('batch-progress')).toBeInTheDocument()
    expect(screen.getByTestId('batch-progress-agent').textContent).toBe(
      'tasks run in Architect mode',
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
