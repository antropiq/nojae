// Batch mode's pure rules: what a task turn means for the lot, and what the
// model is told when the lot asks it again.
//
// No store, no fetch, no React — the loop in `store/batch.ts` reads its decisions
// here, so the retry rule is one testable function rather than inline branches.

import type { AgentRow } from '../api/schema/agents'
import type { BatchLot, BatchLotTask, BatchRequiredConnector } from '../api/schema/batch'
import { tr } from '../i18n'

// The task states the lot's decisions read. They are the store's vocabulary
// (`planning_shared`), not a second one: a task waiting for its turn reads
// `ready`, only the runner's agent marks it `done`, and `on_going` is the stale
// claim of a run that died mid-task — the open resets it back to `ready`.
export const TASK_READY = 'ready'
export const TASK_DONE = 'done'
export const TASK_ON_GOING = 'on_going'

// The per-task user message, verbatim — the task's identity, its markdown body
// as the row holds it, and the state the runner expects. The app hands the body
// over because the model can no longer open a file to find it. It asks for no
// commit: a batch leaves its edits in the working tree for the human to review.
// Byte-identical to the backend's `TASK_INSTRUCTION_TEMPLATE`.
export const TASK_INSTRUCTION_TEMPLATE =
  "You've been given task <task_position>: <task_title> (task id <task_id>) " +
  'to proceed. Do the coding tasks needed to implement the feature.\n' +
  '\n' +
  '<task_body>\n' +
  '\n' +
  'The task is `on_going` in the lot. Once done, mark it `done` with the ' +
  'planning connector; if you cannot finish it, say why in a task remark.'

// How many times an unfinished task may be relaunched before the lot is given
// up on. Fixed rather than configurable: an agent that forgot to mark its task
// needs one nudge, and every attempt costs a full turn of the whole lot.
export const MAX_TASK_RETRIES = 3

// How long to wait before each relaunch, in milliseconds, indexed by the retry
// number about to be made (1-based). A task's own state write can trail its
// turn — a slow store lock, or a brief network cut to the model — and
// relaunching straight away would re-open a turn for work already finishing.
// The rising schedule gives that trailing write more time on each try: a cut of
// under 5s is absorbed by the first relaunch, under 20s by the second, and under
// 50s by the third.
export const RELAUNCH_DELAYS_MS = [5000, 15000, 30000]

// The wait before the retry number `attempt` (1-based). Past the schedule
// (which cannot happen, the retry budget bounds it) the last entry repeats.
export function relaunchDelayMs(attempt: number): number {
  if (attempt <= 0) return 0
  const index = Math.min(attempt, RELAUNCH_DELAYS_MS.length) - 1
  return RELAUNCH_DELAYS_MS[index] ?? 0
}

// Appended to the instruction of a relaunched task, so the model is told *why*
// it is being asked again — the row still not reading `done` is the only
// evidence the app has that the task is unfinished (the usual causes are context
// overflow, a connectivity error, a tool-loop cap, or simply forgetting to mark
// it). Its markdown emphasis renders in the user bubble like the instruction.
export const RETRY_NOTE_TEMPLATE =
  'Important: The task as been relaunch because *it has not been marked* ' +
  '**done** (retry number *<retry_number>*)'

// The note of a relaunch that follows a turn the endpoint refused for exceeding
// the context window. The wiped conversation is what makes that retry worth
// making, and the model is the only one who can keep the next attempt inside the
// window, so the note says what ran out.
export const CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE =
  'Important: The task has been relaunch because the previous attempt *exceeded ' +
  'the model context window* (retry number *<retry_number>*). Work in smaller ' +
  'steps and keep short the files you read.'

/** Why an attempt is a relaunch: it selects the note, never the flow. */
export type RetryReason = 'unmarked' | 'context-overflow'

export function retryNote(reason: RetryReason, attempt: number): string {
  const template =
    reason === 'context-overflow' ? CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE : RETRY_NOTE_TEMPLATE
  return template.replace('<retry_number>', String(attempt))
}

// The task's own identity, as the instruction names it.
export interface TaskIdentity {
  id: number
  position: number
  title: string
}

export function taskInstruction(task: TaskIdentity, body: string): string {
  return TASK_INSTRUCTION_TEMPLATE.replace('<task_position>', String(task.position))
    .replace('<task_title>', task.title)
    .replace('<task_id>', String(task.id))
    .replace('<task_body>', body)
}

// The instruction of attempt N of a task: the same template plus the retry note.
// Attempt 0 — the first try — gets the plain instruction, so a lot whose tasks
// behave is byte-identical to what it sends on a relaunch's first try.
export function taskInstructionForAttempt(
  task: TaskIdentity,
  body: string,
  attempt = 0,
  reason: RetryReason = 'unmarked',
): string {
  const base = taskInstruction(task, body)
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
 * What the completion check decided about that turn: `true` (the row reads
 * `done`), `false` (it does not, so the task is relaunched) or `null` (the check
 * could not run).
 */
export type TaskMarkedDone = boolean | null

// Which failure an outcome explains: the retry note of a relaunch and the
// sentence of an abort are both written from it. Only the refusal that named its
// own cause says more than the evidence the app has — the row still not `done`.
export function retryReasonFor(outcome: TurnOutcome): RetryReason {
  return outcome === 'context-overflow' ? 'context-overflow' : 'unmarked'
}

/** One entry per *turn* started — a relaunched task has one entry per attempt. */
export interface TurnRecord {
  number: number
  attempt: number
  outcome: TurnOutcome
  markedDone: TaskMarkedDone
}

/** idle | running | stopped | failed | finished — the names the bar reads too. */
export type LotStatus = 'idle' | 'running' | 'stopped' | 'failed' | 'finished'

// Which turn outcomes count as a completed task for the bar. `stopped` and
// `error`/`not-started` do not: the bar's number is the count of tasks whose turn
// ran to its end, so a Stop on task 3 leaves it reading 2/3.
export const TURN_COMPLETED: readonly TurnOutcome[] = ['done', 'truncated', 'capped']

// Whether a finished turn moves the bar on. A turn that ended with the row still
// not `done` does not: that task is about to be done again, so counting it would
// read as progress the lot has not made. `markedDone === null` (the check could
// not run) does count — see `taskMarkedDone`.
export function taskCountedForProgress({
  outcome,
  markedDone,
}: {
  outcome: TurnOutcome
  markedDone: TaskMarkedDone
}): boolean {
  return TURN_COMPLETED.includes(outcome) && markedDone !== false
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
// a task whose row was never marked `done`.
export function nextBatchAction({
  outcome,
  markedDone,
  attempt,
  active,
}: {
  outcome: TurnOutcome
  markedDone: TaskMarkedDone
  attempt: number
  active: boolean
}): 'failed' | 'stopped' | 'abort' | 'retry' | 'next' {
  // A lost sign-in is not a failed task: the lot ends here, honestly.
  if (outcome === 'signed-out') return 'stopped'
  if (outcome === 'error' || outcome === 'not-started') return 'failed'
  if (!active || outcome === 'stopped') return 'stopped'
  if (outcome === 'context-overflow') return attempt >= MAX_TASK_RETRIES ? 'abort' : 'retry'
  if (markedDone === false) return attempt >= MAX_TASK_RETRIES ? 'abort' : 'retry'
  return 'next'
}

/** The facts the launch guard reads, as one narrow object so its sentence is a
 * pure function a test can call with plain data. */
export interface LaunchGuardFacts {
  /** The lot's runner agent — the row the served runner id names — or null when
   * no runner can be named. */
  agent: AgentRow | null
  /** The conversation's MCP snapshot. Not loaded means the request carries no
   * filter at all (the server keeps every activated connector), so there is
   * nothing to judge. */
  mcpLoaded: boolean
  mcpEnabled: Record<string, boolean>
  /** The gate's own connectors, served with the documentations. Empty means that
   * read failed, where the server gate is the authority and refuses the launch. */
  requiredConnectors: readonly BatchRequiredConnector[]
}

// The batch posts the conversation's current mcpEnabled allowlist, so a connector
// switched off here stays off for every task. Checked against the
// conversation-scoped filters, not the Settings-activated set.
//
// The runner agent's own `mcpEnable` belongs to the **same** check: false makes
// those connectors unreachable for every task — one list, one reason, one place
// the user learns why Launch is disabled. This only judges; the launch's gate is
// in the slice, and the server's gate is the authority over it.
export function launchGuardSentence(facts: LaunchGuardFacts): string | null {
  const needs: string[] = []
  const fixes: string[] = []
  if (facts.mcpLoaded) {
    const missing = facts.requiredConnectors.filter(
      (connector) => facts.mcpEnabled[connector.id] !== true,
    )
    if (missing.length) {
      const names = missing.map((connector) => `${connector.id} (${connector.what})`)
      needs.push(tr('workbench.batch.needConnectors', { names: names.join(' and ') }))
      fixes.push(tr('workbench.batch.fixConnectors'))
    }
  }
  if (facts.agent && facts.agent.mcpEnable === false) {
    needs.push(tr('workbench.batch.needAgent', { label: facts.agent.label }))
    fixes.push(tr('workbench.batch.fixAgent'))
  }
  if (!needs.length) return null
  return tr('workbench.batch.guardSentence', {
    needs: needs.join(' and '),
    fixes: fixes.join('; '),
  })
}

// The tasks a launch would run: the `ready` ones, plus the stale `on_going` ones
// a dead run left behind — the open resets those back to `ready` before the
// first turn, which is what makes a lot a run left behind restartable.
export function runnableTasksOf(lot: BatchLot | null): BatchLotTask[] {
  if (!lot) return []
  return lot.tasks.filter((task) => task.state === TASK_READY || task.state === TASK_ON_GOING)
}

// Whether the form's Launch can be pressed at all: a chosen documentation whose
// lot still holds work to run. The dialog's own copy about *why not* is the
// feature's (`batch/lot-labels.ts`); this is the rule the launch re-checks.
export function canLaunchOf(state: {
  active: boolean
  loading: boolean
  documentation: number | null
  lot: BatchLot | null
}): boolean {
  if (state.active || state.loading) return false
  if (!state.documentation) return false
  return runnableTasksOf(state.lot).length > 0
}

// The label a lot is named by, in the log's own words: its position and title.
// The transcript and every sentence below say the same thing about it.
export function taskLabelOf(task: { position: number; title: string }): string {
  return `${task.position}: ${task.title}`
}

// The WorkBench error line a lot explains itself with, once its retry budget ran
// out. The dialog is closed by then, and the progress bar's `outcomes` already
// name the task and its attempts — so this is the reason the budget ran out.
export function lotAbortSentence(task: BatchLotTask, reason: RetryReason): string {
  const label = taskLabelOf(task)
  if (reason === 'context-overflow') {
    return tr('workbench.batch.abortContextOverflow', {
      task: label,
      retries: MAX_TASK_RETRIES,
    })
  }
  return tr('workbench.batch.abortUnmarked', { task: label, retries: MAX_TASK_RETRIES })
}

// The lot's own outcome sentence when the tab lost its sign-in mid-lot: not the
// server's refusal (the session seam drops it) and never "failed" — the lot
// stopped, and the user starts it again by hand. The task names how far the lot
// got, which the transcript keeps as-is.
export function lotSignOutSentence(task: BatchLotTask): string {
  return tr('workbench.batch.signOut', { task: taskLabelOf(task) })
}
