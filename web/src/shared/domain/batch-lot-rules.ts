// Batch mode's pure rules: what a task turn means for the lot, and what the
// model is told when the lot asks it again.
//
// No store, no fetch, no React — the loop in `store/batch.ts` reads its decisions
// here, so the retry rule is one testable function rather than inline branches.

import type { BatchTaskListing } from '../api/schema/batch'

// The per-task user message, verbatim. `<task_location>` is the root-relative
// path returned by the listing, which the connectors and the agent-instructions
// block resolve against the project root. It asks for no commit: a batch leaves
// its edits in the working tree for the human to review.
export const TASK_INSTRUCTION_TEMPLATE =
  "You've been given task: <task_location> to proceed. Do the coding tasks " +
  'needed to implement the feature. Once done move it into the todos/done ' +
  'folder.'

// How many times an unfinished task may be relaunched before the lot is given
// up on. Fixed rather than configurable: an agent that forgot the move needs one
// nudge, and every attempt costs a full turn of the whole lot.
export const MAX_TASK_RETRIES = 3

// How long to wait before each relaunch, in milliseconds, indexed by the retry
// number about to be made (1-based). A task can stay in the lot folder because
// its own `mv` has not landed yet — a slow move, or a brief network cut to the
// model — and relaunching straight away would re-open a turn for work that was
// already finishing. The rising schedule gives that trailing write more time on
// each try: a cut of under 5s is absorbed by the first relaunch, under 20s by
// the second, and under 50s by the third.
export const RELAUNCH_DELAYS_MS = [5000, 15000, 30000]

// The wait before the retry number `attempt` (1-based). Past the schedule
// (which cannot happen, the retry budget bounds it) the last entry repeats.
export function relaunchDelayMs(attempt: number): number {
  if (attempt <= 0) return 0
  const index = Math.min(attempt, RELAUNCH_DELAYS_MS.length) - 1
  return RELAUNCH_DELAYS_MS[index] ?? 0
}

// Appended to the instruction of a relaunched task, so the model is told *why*
// it is being asked again — the file still sitting in the lot folder is the only
// evidence the app has that the task is unfinished (the usual causes are context
// overflow, a connectivity error, a tool-loop cap, or simply forgetting the
// move). Its markdown emphasis renders in the user bubble like the instruction.
export const RETRY_NOTE_TEMPLATE =
  'Important: The task as been relaunch because *it has not been moved* to ' +
  'the **todos/done** folder (retry number *<retry_number>*)'

// The note of a relaunch that follows a turn the endpoint refused for exceeding
// the context window. The wiped conversation is what makes that retry worth
// making, and the model is the only one who can keep the next attempt inside the
// window, so the note says what ran out.
export const CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE =
  'Important: The task has been relaunch because the previous attempt *exceeded ' +
  'the model context window* (retry number *<retry_number>*). Work in smaller ' +
  'steps and keep short the files you read.'

/** Why an attempt is a relaunch: it selects the note, never the flow. */
export type RetryReason = 'unmoved' | 'context-overflow'

export function retryNote(reason: RetryReason, attempt: number): string {
  const template =
    reason === 'context-overflow'
      ? CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE
      : RETRY_NOTE_TEMPLATE
  return template.replace('<retry_number>', String(attempt))
}

// Client-side mirror of the backend PREFIX_PATTERN (core/batch.py): the same
// single check that keeps the query out of glob-injection territory, so an
// illegal prefix is reported without a round-trip.
export const PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

// Shown in place of the dropdown when the lot folder holds no task lot, so the
// dialog says what to do next instead of presenting an empty select.
export const NO_BATCH_ITEMS_MESSAGE =
  'There is no existing batch items available. Create batch tasks with the ' + 'Todo builder agent.'

export function taskInstruction(taskLocation: string): string {
  return TASK_INSTRUCTION_TEMPLATE.replace('<task_location>', taskLocation)
}

// The instruction of attempt N of a task: the same template plus the retry note.
// Attempt 0 — the first try — gets the plain instruction, so a lot whose tasks
// behave is byte-identical to what it sent before retries existed.
export function taskInstructionForAttempt(
  taskLocation: string,
  attempt = 0,
  reason: RetryReason = 'unmoved',
): string {
  const base = taskInstruction(taskLocation)
  if (attempt <= 0) return base
  return `${base}\n\n${retryNote(reason, attempt)}`
}

/** How a turn ended — never a verdict on the task itself. */
export type TurnOutcome =
  | 'done'
  | 'truncated'
  | 'capped'
  | 'context-overflow'
  | 'stopped'
  | 'not-started'
  | 'error'
  | 'signed-out'

/**
 * What the completion check decided about that turn: `true` (the file left the
 * lot folder), `false` (it is still there, so the task is relaunched) or `null`
 * (the check could not run).
 */
export type TaskMoved = boolean | null

// Which failure an outcome explains: the retry note of a relaunch and the
// sentence of an abort are both written from it. Only the refusal that named its
// own cause says more than the evidence the app has — the file still sitting in
// the lot folder.
export function retryReasonFor(outcome: TurnOutcome): RetryReason {
  return outcome === 'context-overflow' ? 'context-overflow' : 'unmoved'
}

/** One entry per *turn* started — a relaunched task has one entry per attempt. */
export interface TurnRecord {
  number: number
  attempt: number
  outcome: TurnOutcome
  moved: TaskMoved
}

/** idle | running | stopped | failed | finished — the names the bar reads too. */
export type LotStatus = 'idle' | 'running' | 'stopped' | 'failed' | 'finished'

// Which turn outcomes count as a completed task for the bar. `stopped` and
// `error`/`not-started` do not: the bar's number is the count of tasks whose turn
// ran to its end, so a Stop on task 3 leaves it reading 2/3.
export const TURN_COMPLETED: readonly TurnOutcome[] = ['done', 'truncated', 'capped']

// Whether a finished turn moves the bar on. A turn that ended with the task file
// still in the lot folder does not: that task is about to be done again, so
// counting it would read as progress the lot has not made. `moved === null` (the
// check could not run) does count — see `taskMovedOutOfLot`.
export function taskCountedForProgress({
  outcome,
  moved,
}: {
  outcome: TurnOutcome
  moved: TaskMoved
}): boolean {
  return TURN_COMPLETED.includes(outcome) && moved !== false
}

// What the loop does after one attempt at a task. A table rather than inline
// branches so the retry rule is one testable function and the loop reads as its
// actions:
//   'failed'  — the turn itself failed: the lot is one job, so it is over;
//   'stopped' — the user stopped it, which outranks a pending retry: a relaunch
//               would restart work they just interrupted;
//   'abort'   — the retry budget is spent, so the *remaining* tasks are not
//               started either;
//   'retry'   — relaunch this same task, one retry note further;
//   'next'    — nothing says unfinished: move on.
//
// A turn the endpoint refused for exceeding the context window is not a failed
// lot: the oversized prompt is gone with the conversation wiped between attempts,
// so the retry starts on a fresh context. It relaunches under the same budget as
// a task whose file never left the folder.
export function nextBatchAction({
  outcome,
  moved,
  attempt,
  active,
}: {
  outcome: TurnOutcome
  moved: TaskMoved
  attempt: number
  active: boolean
}): 'failed' | 'stopped' | 'abort' | 'retry' | 'next' {
  // A lost sign-in is not a failed task: the lot ends here, honestly.
  if (outcome === 'signed-out') return 'stopped'
  if (outcome === 'error' || outcome === 'not-started') return 'failed'
  if (!active || outcome === 'stopped') return 'stopped'
  if (outcome === 'context-overflow') return attempt >= MAX_TASK_RETRIES ? 'abort' : 'retry'
  if (moved === false) return attempt >= MAX_TASK_RETRIES ? 'abort' : 'retry'
  return 'next'
}

// Whether the form's Launch can be pressed at all: a chosen, legal prefix whose
// lot the folder still holds. The dialog's own copy about *why not* is the
// feature's (`batch/lot-labels.ts`); this is the rule the launch re-checks.
export function canLaunchOf(state: {
  active: boolean
  loading: boolean
  prefix: string
  listing: BatchTaskListing | null
}): boolean {
  if (state.active || state.loading) return false
  if (!PREFIX_PATTERN.test(state.prefix.trim())) return false
  const listing = state.listing
  return !!listing && listing.taskCount > 0 && listing.tasks.length > 0
}

// The WorkBench error line a lot explains itself with, once its retry budget ran
// out. The dialog is closed by then, and the progress bar's `outcomes` already
// name the task and its attempts — so this is the reason the budget ran out.
export function lotAbortSentence(taskLocation: string, reason: RetryReason): string {
  if (reason === 'context-overflow') {
    return (
      `Batch aborted: ${taskLocation} was relaunched ${MAX_TASK_RETRIES} times and ` +
      'every attempt exceeded the model context window, so the remaining tasks ' +
      'were not started.'
    )
  }
  return (
    `Batch aborted: ${taskLocation} was still in the lot folder after ` +
    `${MAX_TASK_RETRIES} retries — its file never reached the done folder, so the ` +
    'remaining tasks were not started.'
  )
}

// The lot's own outcome sentence when the tab lost its sign-in mid-lot: not the
// server's refusal (the session seam drops it) and never "failed" — the lot
// stopped, and the user starts it again by hand. `taskLocation` says how far the
// lot got, which the transcript keeps as-is.
export function lotSignOutSentence(taskLocation: string): string {
  return (
    `Batch stopped: the sign-in was lost during ${taskLocation}, so the lot ` +
    'stopped and its remaining tasks were not started. Sign in and launch the ' +
    'lot again to continue.'
  )
}
