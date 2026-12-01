// Batch mode: feed a numbered lot of markdown task files to the WorkBench, one
// task per chat turn, then stop — at the end of the lot, on the first turn that
// ends in error, or when a task stays unfinished for too many attempts.
//
// This slice owns *only* the batch: the conversation, the stream and the
// measurements stay in `store/chat.ts`, and every task turn goes through that
// store's `send`. The loop is deliberately client-side, which is also why a
// browser reload discards a batch: there is no server-side "a batch is running"
// to reconnect to.
//
// Three invariants the rest of the design rests on:
//
//   * the app never reads a task body: the instruction names the file's path and
//     the model opens it with its own connectors, so the listing endpoint stays
//     the only file surface batch mode has;
//   * a task is only *finished* when its file left the lot folder. The move into
//     `<dir>/done` is the agent's own acknowledgement of completeness and, with
//     the rule above, the re-listing is the only way the app can read it. So
//     after every turn the loop checks it: a task whose file is still in the lot
//     is relaunched with a retry note appended to its instruction instead of the
//     lot moving on — up to MAX_TASK_RETRIES times, after which the lot aborts.
//   * the LLM context is reset per task: a task turn posts one message, and the
//     screen is wiped between tasks (the chat store's `reset`) so a task is shown
//     on a clean conversation too — chat stream, reasoning/tool panel, ctx badge
//     and stopwatch included. Continuity between tasks comes from disk (git,
//     todos/done/) plus the system prompt — which is why the lot's big picture
//     rides on every request as `batchContext`.
//
// The loop reads the conversation **through the chat slice**, never through a
// registry: the two `register*Guard` hooks the old composable needed to stay
// acyclic have no reason to exist here — the chat slice mirrors `lotActive` and
// this slice reads `phase` out of the same store.
//
// Nothing here retries. The lot's outcome accounting reads the turn's normal
// terminal frame, and a browser retry on top of the server's own
// `--network-max-retry` budget would double it and corrupt that accounting.

import { create } from 'zustand'

import {
  describeRefusal,
  fetchOnce,
  apiGet,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import {
  batchPrefixesPayload,
  batchTaskListing,
  type BatchPrefixEntry,
  type BatchTaskEntry,
  type BatchTaskListing,
} from '../shared/api/schema/batch'
import type { AgentRow, AgentsPayload } from '../shared/api/schema/agents'
import { agentCanRun, agentNoModelSentence } from '../shared/domain/agent-rules'
import { queryClient } from '../app/query-client'
import { useAgentsStore } from './agents'
import { useChatStore } from './chat'
import { useHubStore } from './hubs'
import { useSessionStore } from './session'
import { useWorkspaceStore } from './workspace'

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

// Client-side mirror of the backend PREFIX_PATTERN (core/batch.py): the same
// single check that keeps the query out of glob-injection territory, so an
// illegal prefix is reported without a round-trip.
export const PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

// The connectors the instruction depends on: reading and editing the task's
// files, and moving them into done/. With either off, every task would fail the
// same way, so Launch refuses rather than burning the whole lot to prove the
// point. These are the connector ids declared in the workspace's
// .nojae/mcp-settings.json.
export const REQUIRED_MCP_CONNECTORS = [
  { id: 'fedit', what: 'read and edit the task files' },
  { id: 'console', what: 'run mv into todos/done' },
] as const

// A lot runs its tasks in **the agent the composer's dropdown shows** — there is
// no agent a lot picks for itself — and in **the folder of the tab that started
// it**; both are pinned at launch, so a dropdown or a folder moved mid-lot
// reaches no task in the run. Either one unresolvable, or an agent with no model,
// is a **launch refusal**: the lot never runs under an agent nobody chose.
//
// "A batch is running" is therefore a fact about **one tab**, never about the
// app: this slice's `active` flag and the mirrors it writes are per tab, and a
// browser tab is one module instance — so starting a lot in A blocks neither a
// lot nor a conversation nor a save in B. The server-side counterpart of the
// same rule is the in-flight chat slot, which is keyed by workspace; this file's
// half is the tab's.
//
// Last, a lot needs the folder's **tools** to exist: a workspace the hub pool
// refused (the ceiling) would run its tasks with no connectors, so the launch
// asks the pool first and refuses with the pool's own sentence rather than
// burning a turn to discover it.

export function taskInstruction(taskLocation: string): string {
  return TASK_INSTRUCTION_TEMPLATE.replace('<task_location>', taskLocation)
}

// The instruction of attempt N of a task: the same template plus the retry note.
// Attempt 0 — the first try — gets the plain instruction, so a lot whose tasks
// behave is byte-identical to what it sent before retries existed.
export function taskInstructionForAttempt(taskLocation: string, attempt = 0): string {
  const base = taskInstruction(taskLocation)
  if (attempt <= 0) return base
  return `${base}\n\n${RETRY_NOTE_TEMPLATE.replace('<retry_number>', String(attempt))}`
}

// Shown in place of the dropdown when the lot folder holds no task lot, so the
// dialog says what to do next instead of presenting an empty select.
export const NO_BATCH_ITEMS_MESSAGE =
  'There is no existing batch items available. Create batch tasks with the ' + 'Todo builder agent.'

/** How a turn ended — never a verdict on the task itself. */
export type TurnOutcome = 'done' | 'truncated' | 'capped' | 'stopped' | 'not-started' | 'error'

/**
 * What the completion check decided about that turn: `true` (the file left the
 * lot folder), `false` (it is still there, so the task is relaunched) or `null`
 * (the check could not run).
 */
export type TaskMoved = boolean | null

/** One entry per *turn* started — a relaunched task has one entry per attempt. */
export interface TurnRecord {
  number: number
  attempt: number
  outcome: TurnOutcome
  moved: TaskMoved
}

/** idle | running | stopped | failed | finished — the names the bar reads too. */
export type LotStatus = 'idle' | 'running' | 'stopped' | 'failed' | 'finished'

export interface BatchSnapshot {
  // --- dialog state ---
  open: boolean
  /** The prefix picked in the dropdown ('ed-'). Chosen, never typed. */
  prefix: string
  /** The lot folder, relative to the workspace the tab is on. */
  dir: string
  /** The dropdown's options, from `GET /api/batch/prefixes`: one entry per prefix
   * that has at least one task in `dir`. Names only — batch mode reads no file body. */
  prefixes: BatchPrefixEntry[]
  prefixesLoading: boolean
  /** Payload of `GET /api/batch/tasks` for the chosen prefix. */
  listing: BatchTaskListing | null
  /** The lot listing fetch. */
  loading: boolean
  /** Fetch / validation message inside the dialog. */
  error: string | null
  // --- run state ---
  /** batch_in_progress — the one flag the UI locks on. */
  active: boolean
  /** taskCount: the highest task number, not a file count. */
  total: number
  /** Highest task number whose turn ran to its end: a numbering gap still fills
   * the bar honestly, and a stopped turn does not advance it. */
  index: number
  /** The task whose turn is streaming. */
  current: BatchTaskEntry | null
  /** One record per turn, so a relaunched task reads as several lines. */
  outcomes: TurnRecord[]
  status: LotStatus
  /** The agent id this lot's task turns run in, read once at launch. Set only
   * once the launch gate has accepted it. */
  pinnedAgent: string | null
  /** The folder this run belongs to, read once at launch and named by every task
   * turn, re-listing and pool gate. It is the text the tab holds (the server's
   * canonical realpath), never what was typed. */
  pinnedWorkspace: string | null
  /** A quiet line in the batch status area, kept for a run's own note (none
   * today): a lot that could not resolve its agent never launched, so a running
   * one always has an agent and nothing to explain here. */
  agentNote: string | null
}

export interface BatchStore extends BatchSnapshot {
  /** Re-read the option list, then the surviving selection's lot. */
  refreshLot: () => Promise<void>
  /** Fetch the prefixes of the lot folder. Answers whether they arrived. */
  fetchPrefixes: () => Promise<boolean>
  /** Fetch the lot listing for the current prefix/dir. Answers whether it is usable. */
  validate: () => Promise<boolean>
  openDialog: () => void
  closeDialog: (options?: { reset?: boolean }) => void
  /** The dialog's Launch, in its exact order. */
  requestLaunch: () => Promise<void>
  /** Run the lot. `poolChecked` says the caller already asked the pool. */
  launch: (options?: { poolChecked?: boolean }) => Promise<void>
  stopLot: () => void
  /** Stop + wipe: the one way back to a launchable state after a stopped lot. */
  clearLotRun: () => void
}

// Which turn outcomes count as a completed task for the bar. `stopped` and
// `error`/`not-started` do not: the bar's number is the count of tasks whose turn
// ran to its end, so a Stop on task 3 leaves it reading 2/3.
const TURN_COMPLETED: readonly TurnOutcome[] = ['done', 'truncated', 'capped']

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
//   'abort'   — the file is still in the lot and the retry budget is spent, so
//               the *remaining* tasks are not started either;
//   'retry'   — relaunch this same task, one retry note further;
//   'next'    — nothing says unfinished: move on.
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
  if (outcome === 'error' || outcome === 'not-started') return 'failed'
  if (!active || outcome === 'stopped') return 'stopped'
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

// -- the lot's folder ---------------------------------------------------------

// The folder this lot belongs to: the run's **pin** while one is going, the
// tab's workspace otherwise. One answer for every batch request, so a two-tab
// pair cannot list one folder's lot and turn into another's. `''` is a value
// here (the interim "no field"), which is why the test is `??` and not `||`: a
// run that pinned "no folder" keeps it.
function lotWorkspace(pinned: string | null): string {
  return pinned ?? useWorkspaceStore.getState().workspace
}

// A batch request's URL: the lot's folder on the field, spelled by the one
// helper, so no call site names the parameter.
function lotUrl(url: string, pinned: string | null): string {
  return withWorkspace(url, lotWorkspace(pinned))
}

// -- the two reads ------------------------------------------------------------

// The dropdown's options: every prefix with at least one task in `dir`, of the
// folder `lotWorkspace` answers. A folder that cannot be listed is reported on
// the dialog's error line: an empty dropdown next to a silent failure would read
// as "no tasks", a much less actionable statement.
async function readPrefixes(): Promise<BatchPrefixEntry[] | null> {
  const { dir, pinnedWorkspace } = useBatchStore.getState()
  const root = lotWorkspace(pinnedWorkspace)
  const folder = dir.trim()
  try {
    const query = new URLSearchParams({ dir: folder })
    const body = await queryClient.fetchQuery({
      queryKey: queryKeys.batchPrefixes(root, folder),
      queryFn: async () =>
        parseResponse(
          batchPrefixesPayload,
          await apiGet(lotUrl(`/api/batch/prefixes?${query}`, pinnedWorkspace)),
        ),
      // The dialog re-reads on every open: a lot whose files moved into done/
      // must not stay offered, and a folder the tab has left is a different key.
      staleTime: 0,
    })
    return body.prefixes
  } catch (exc) {
    useBatchStore.setState({
      prefixes: [],
      error: exc instanceof Error ? exc.message : String(exc),
    })
    return null
  }
}

// Fetch the lot listing for the current prefix/dir. Fires when a prefix is
// picked, when `dir` changes, and once more right before Launch (the listing
// could be stale by then).
async function readListing(prefix: string, dir: string): Promise<BatchTaskListing | null> {
  const pinned = useBatchStore.getState().pinnedWorkspace
  const query = new URLSearchParams({ prefix, dir })
  try {
    return await queryClient.fetchQuery({
      queryKey: queryKeys.batchTasks(lotWorkspace(pinned), prefix, dir),
      queryFn: async () =>
        parseResponse(batchTaskListing, await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned))),
      // A task that moved into done/ must not be launchable a second time off a
      // stale listing, and the tab's folder may have moved since the last read.
      staleTime: 0,
    })
  } catch (exc) {
    useBatchStore.setState({
      listing: null,
      error: exc instanceof Error ? exc.message : String(exc),
    })
    return null
  }
}

// A second, quiet listing of the same lot — the completion check's only source.
// Deliberately *not* the dialog's read above: the dialog is closed while a lot
// runs, so a failed fetch must not write into the dialog's `error`/`listing` and
// leave the launch-time listing inconsistent with the loop iterating it. Returns
// the payload, or null when the folder could not be listed.
async function relistLot(prefix: string, dir: string): Promise<BatchTaskListing | null> {
  const pinned = useBatchStore.getState().pinnedWorkspace
  try {
    const query = new URLSearchParams({ prefix, dir })
    return parseResponse(
      batchTaskListing,
      await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned)),
    )
  } catch {
    return null
  }
}

// Did the task file leave the lot folder? That move into `<dir>/done` is the
// agent's own acknowledgement of completeness, and — because batch mode reads no
// task body and has no stat route — the re-listing above is the only way the app
// can see it.
//
// `false` when the fresh listing still carries the task's `taskLocation`
// (unfinished: relaunch it), `true` when it is gone, `null` when the check could
// not run at all. `null` must not be folded into `false`: retrying a finished
// task on an outage costs a full turn.
//
// "Gone from the listing" is the honest limit: a file renamed inside the lot
// folder to a name the prefix no longer matches also reads as moved.
async function taskMovedOutOfLot(task: BatchTaskEntry): Promise<TaskMoved> {
  const { prefix, dir } = useBatchStore.getState()
  const fresh = await relistLot(prefix.trim(), dir.trim())
  if (!fresh) return null
  return !fresh.tasks.some((item) => item.taskLocation === task.taskLocation)
}

// -- the launch gates ---------------------------------------------------------

// A refusal about the conversation lands on the WorkBench error line: the dialog
// is closed by then, so the message has to be visible where the user already is.
function fail(message: string): void {
  useChatStore.setState({ error: message })
}

// Launch needs the WorkBench at its initial state: a task lot on top of a human
// thread is meaningless, and the transcript is never auto-purged — so refusing
// beats silently wiping somebody's conversation.
function ensureFreshChat(): boolean {
  const chat = useChatStore.getState()
  if (chat.phase !== 'idle') {
    fail('Cannot start a batch while a reply is streaming.')
    return false
  }
  if (chat.messages.length > 0) {
    fail('Restart the conversation first — a batch starts on an empty thread.')
    return false
  }
  return true
}

/** The facts the launch guard reads, as one narrow object so its sentence is a
 * pure function a test can call with plain data. */
export interface LaunchGuardFacts {
  /** The agent the composer's dropdown holds, or null when none can be named. */
  agent: AgentRow | null
  /** The conversation's MCP snapshot. Not loaded means the request carries no
   * filter at all (the server keeps every activated connector), so there is
   * nothing to judge. */
  mcpLoaded: boolean
  mcpEnabled: Record<string, boolean>
}

// The batch posts the conversation's current mcpEnabled allowlist, so a connector
// switched off here stays off for every task. Checked against the
// conversation-scoped filters, not the Settings-activated set.
//
// The agent's own `mcpEnable` belongs to the **same** check: false makes those
// connectors unreachable for every task — one list, one reason, one place the
// user learns why Launch is disabled. This only judges.
export function launchGuardSentence(facts: LaunchGuardFacts): string | null {
  const needs: string[] = []
  const fixes: string[] = []
  if (facts.mcpLoaded) {
    const missing = REQUIRED_MCP_CONNECTORS.filter(
      (connector) => facts.mcpEnabled[connector.id] !== true,
    )
    if (missing.length) {
      const names = missing.map((connector) => `${connector.id} (${connector.what})`)
      needs.push(`the MCP connectors ${names.join(' and ')}`)
      fixes.push(
        'activate them (Settings → MCP), then tick them in the WorkBench MCP panel ' +
          'for this conversation',
      )
    }
  }
  if (facts.agent && facts.agent.mcpEnable === false) {
    needs.push(
      `agent ${facts.agent.label} to have MCP tools — it has none, so a task could ` +
        'not move its own file',
    )
    fixes.push('switch the WorkBench dropdown to an agent that has tools')
  }
  if (!needs.length) return null
  return (
    `Batch mode needs ${needs.join(' and ')} — ${fixes.join('; ')} and launch ` +
    'again. Neither can change mid-lot.'
  )
}

// The agent a lot runs its tasks in — the composer's dropdown selection — or null
// when there is none to run as: the agents list could not be read, or the
// selection names a row the list no longer holds. Never a guess and never an
// agent of the runner's own choosing. The list is the installation-scoped Query
// read the shell issued at boot, so this reads the cache entry rather than
// keeping a second copy of it.
function lotAgent(): AgentRow | null {
  const payload = queryClient.getQueryData<AgentsPayload>(queryKeys.agents())
  if (!payload) return null
  return payload.agents.find((row) => row.id === useAgentsStore.getState().current) ?? null
}

// The batch posts the conversation's current mcpEnabled allowlist, so a connector
// switched off here stays off for every task. Checked against the
// conversation-scoped filters, not the Settings-activated set.
function ensureToolsAvailable(): boolean {
  const hubs = useHubStore.getState()
  const sentence = launchGuardSentence({
    agent: lotAgent(),
    mcpLoaded: hubs.mcp.loaded,
    mcpEnabled: hubs.mcp.enabled,
  })
  if (!sentence) return true
  fail(sentence)
  return false
}

// The launch gate for the agent: the lot must have one, and that agent must have
// a model. A lot has no agent of its own to fall back on, so both refusals are
// about the selection the user is looking at.
//
// An unreadable list is the same refusal as an unresolvable selection: either way
// the app cannot name the agent the lot would run under, and running the lot
// under an agent nobody chose is what the rule forbids.
function ensureSelectedAgentRunnable(): boolean {
  const agent = lotAgent()
  if (agent) {
    if (agentCanRun(agent)) return true
    fail(agentNoModelSentence(agent))
    return false
  }
  const why = queryClient.getQueryData(queryKeys.agents())
    ? 'the agent selected in the WorkBench dropdown is not one this installation has'
    : 'the agent list could not be read'
  fail(
    'Batch mode runs in the agent selected in the WorkBench dropdown, but ' +
      `${why} — the lot cannot launch without an agent to run it. Fix that, ` +
      'then launch again.',
  )
  return false
}

// The pool gate: a lot needs its folder's **tools**. If the hub pool refused it —
// the ceiling, with its own sentence naming the bound and the live workspaces —
// every task would run with no connectors, so the launch refuses here instead.
// The pool's sentence is the server's own (`GET /api/workspace` answers 429 with
// it), so the client re-spells no rule of its own, and it lands on the dialog's
// message line while the dialog is still open.
//
// Only a refusal refuses: an unreachable API is left to the first task turn,
// which is where a dead server already reports itself — a launch gate that also
// failed on an outage would explain the outage twice, in two words. It makes one
// attempt: this is a gate, not a cache.
async function ensureWorkspaceToolsAvailable(): Promise<boolean> {
  const pinned = useBatchStore.getState().pinnedWorkspace
  try {
    const res = await fetchOnce(lotUrl('/api/workspace', pinned))
    if (res.status !== 429) return true
    const body: unknown = await res.json().catch(() => null)
    useBatchStore.setState({
      error: describeRefusal(
        body,
        'The workspace hub pool refused this folder, so its tools are not running.',
      ),
    })
    return false
  } catch {
    return true
  }
}

// -- the waits ----------------------------------------------------------------

// The pause before a relaunch, long enough for a task's trailing `mv` (or a brief
// network blip) to land before the loop re-judges the lot. It wakes on the timer,
// but a Stop must not have to wait out the remaining seconds: it also resolves
// the moment `active` drops, and the loop's own guard then stops it from launching
// the retry.
function waitBeforeRelaunch(attempt: number): Promise<void> {
  const ms = relaunchDelayMs(attempt)
  return new Promise((resolve) => {
    if (!useBatchStore.getState().active || ms <= 0) {
      resolve()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const timer = setTimeout(finish, ms)
    const unsubscribe = useBatchStore.subscribe((state) => {
      if (!state.active) finish()
    })
  })
}

// One-shot wait on the signal every component already trusts: the phase returns to
// 'idle' from the terminal frame, from the `pause_ack` case, or from the non-OK
// path — i.e. after every ending of a reply.
function waitUntilIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (useChatStore.getState().phase === 'idle') {
      resolve()
      return
    }
    const unsubscribe = useChatStore.subscribe((state) => {
      if (state.phase !== 'idle') return
      unsubscribe()
      resolve()
    })
  })
}

// -- one task turn ------------------------------------------------------------

// One task turn: hand the instruction to the chat store, wait for the terminal
// frame, then read the outcome off the message the placeholder became and off the
// chat error line. No new event, no new frame, nothing in core/.
//
// `attempt` is how many times this task has already been relaunched: it only
// selects the message text (the retry note), never a different flow.
//
// The turn carries the agent **and** the folder from the launch pin, named
// explicitly, so whatever the dropdown or the tab shows mid-lot reaches neither
// this turn nor the next one.
async function runOneTurn(
  task: BatchTaskEntry,
  attempt: number,
  pinnedAgent: string,
  pinnedWorkspace: string,
): Promise<TurnOutcome> {
  const instruction = taskInstructionForAttempt(task.taskLocation, attempt)
  const lotText = useBatchStore.getState().listing?.lot?.text ?? null
  // A turn that never fires would hang the loop on a phase change that never
  // happens, so the store's boolean decides immediately.
  const started = await useChatStore.getState().send({
    userMessages: [
      {
        // The card's handle, not a transcript position: one task can have
        // several turns, and each of them is its own bubble.
        id: `lot-${task.number}-${attempt}`,
        role: 'user',
        raw: instruction,
        streaming: false,
        images: [],
      },
    ],
    // The task's turn is its own instruction alone: `messages` never builds a
    // batch request, so task N+1 arrives with no trace of task N's transcript.
    history: [{ role: 'user', content: instruction }],
    // The lot's big picture rides on every task turn whenever the listing found
    // one: there is no opt-out — a 00 file is the lot's context, and the per-task
    // context reset is exactly why it must not be left to a checkbox.
    ...(lotText ? { batchContext: lotText } : {}),
    agentMode: pinnedAgent,
    // The pin, never the tab's current value.
    workspace: pinnedWorkspace,
    fromLot: true,
  })
  if (!started) return 'not-started'
  await waitUntilIdle()

  // Stop wins over everything else: the partial turn went the way an interactive
  // Stop takes it, and the reason we are back at idle is the user.
  if (!useBatchStore.getState().active) return 'stopped'
  const messages = useChatStore.getState().messages
  const message = messages[messages.length - 1]
  // A server-cut stream counts as done and the lot moves on — but it has to be
  // read before `error`, because the truncation frame sets both.
  if (message?.role === 'assistant' && message.truncated) return 'truncated'
  // The reply hit the shared tool-iteration cap and still ended as a normal
  // `done`. Both numbers come from the server-reported frames; the client never
  // re-derives the limit, and never advises about the value.
  if (
    message?.role === 'assistant' &&
    message.mcpMax > 0 &&
    message.mcpIteration >= message.mcpMax
  ) {
    return 'capped'
  }
  // An errored turn aborts the batch — the lot is one job, and 8 identical
  // failures teach nothing while each costs a round-trip.
  if (useChatStore.getState().error) return 'error'
  return 'done'
}

// Between two tasks: wipe the visible conversation exactly as the Restart button
// does. The LLM context was already per-task (a task turn posts one message), but
// the browser thread kept task N's bubbles and its ctx badge read task N's
// occupancy until task N+1's first `usage` frame landed. Only reached when a next
// turn really follows: a stopped or failed lot keeps its residue, like an
// interactive Stop.
function startNextTaskOnCleanSlate(): void {
  // refetchHubs: false — the wipe must not unlock and re-seed the
  // conversation-scoped MCP/LSP toggles: the whole lot runs under one identical
  // tool set, and a connector activated mid-lot must not join task N+1's tools.
  useChatStore.getState().reset({ refetchHubs: false })
}

// -- the store ----------------------------------------------------------------

export const useBatchStore = create<BatchStore>()((set, get) => ({
  open: false,
  prefix: '',
  dir: 'todos',
  prefixes: [],
  prefixesLoading: false,
  listing: null,
  loading: false,
  error: null,
  active: false,
  total: 0,
  index: 0,
  current: null,
  outcomes: [],
  status: 'idle',
  pinnedAgent: null,
  pinnedWorkspace: null,
  agentNote: null,

  fetchPrefixes: async () => {
    set({ error: null, prefixesLoading: true })
    const prefixes = await readPrefixes()
    set({ prefixesLoading: false })
    if (prefixes === null) return false
    set({ prefixes })
    // A prefix that no longer has a lot (its files moved into done/, or the
    // folder changed) must not stay selected: Launch would have nothing to run,
    // and the dropdown would show a value that is not among its options.
    if (!prefixes.some((item) => item.prefix === get().prefix)) {
      set({ prefix: '', listing: null })
    }
    return true
  },

  validate: async () => {
    const prefix = get().prefix.trim()
    set({ error: null })
    if (!prefix) {
      set({ listing: null })
      return false
    }
    if (!PREFIX_PATTERN.test(prefix)) {
      set({
        error:
          "Prefix must start with a letter or digit, then letters, digits, '_' " +
          'or "-" — no path or glob characters.',
        listing: null,
      })
      return false
    }
    set({ loading: true })
    const listing = await readListing(prefix, get().dir.trim())
    set({ loading: false })
    if (!listing) return false
    set({ listing })
    return true
  },

  // The lot folder changed (or the dialog opened): the option list is the first
  // thing to re-read, because it is what the selected prefix belongs to. Only a
  // prefix that survived the re-fetch is worth listing — `fetchPrefixes` clears
  // the selection when it did not.
  refreshLot: async () => {
    await get().fetchPrefixes()
    if (get().prefix.trim()) await get().validate()
  },

  openDialog: () => {
    if (get().active) return
    set({ error: null, open: true })
    // A lot that just ran left its tasks in `done/`, so both the option list and
    // the count are re-read: a prefix whose lot is empty now must disappear from
    // the dropdown, keeping a finished task from being launched a second time.
    void get().refreshLot()
  },

  // Cancel / Esc / backdrop click: the form is dropped, nothing is launched.
  closeDialog: ({ reset = false } = {}) => {
    set({ open: false })
    if (!reset) return
    set({
      prefix: '',
      dir: 'todos',
      prefixes: [],
      prefixesLoading: false,
      listing: null,
      loading: false,
      error: null,
    })
  },

  launch: async ({ poolChecked = false } = {}) => {
    if (get().active || !canLaunchOf(get())) return // one batch at a time
    if (!ensureFreshChat()) return
    if (!ensureToolsAvailable()) return
    // An agent with no model — or no agent at all — cannot run a task, so both
    // refusals stop the lot here, before anything is held or sent.
    if (!ensureSelectedAgentRunnable()) return
    // ...and neither can a folder the pool refused: its tasks would run with no
    // connectors at all, which is a lot that cannot move a file. The refusal is
    // the pool's sentence, and it stops the lot here — before the pins, so a lot
    // that never launched owns neither an agent nor a folder.
    if (!poolChecked && !(await ensureWorkspaceToolsAvailable())) return

    // Both pins are read after the refusals — a lot that never launched owns
    // neither an agent nor a folder — and together, because they are one
    // decision: which folder, as which agent.
    const agent = lotAgent()
    const listing = get().listing
    if (!agent || !listing) return
    const pinnedAgent = agent.id
    const pinnedWorkspace = useWorkspaceStore.getState().workspace

    set({
      pinnedAgent,
      pinnedWorkspace,
      agentNote: null,
      total: listing.taskCount,
      index: 0,
      outcomes: [],
      status: 'running',
      active: true, // batch_in_progress — the flag the UI locks on
    })
    // The lot owns the conversation from here, including the fraction of a second
    // between two task turns when the phase is back to 'idle'.
    useChatStore.getState().setLotActive(true)

    const tasks = listing.tasks
    try {
      for (const task of tasks) {
        if (!get().active) return // Stop won between the turns
        set({ current: task })
        let attempt = 0
        // One task, retried until its file leaves the lot folder (or until the
        // retry budget is spent). `attempt` is also the retry number quoted in
        // the instruction of the next try.
        for (;;) {
          const outcome = await runOneTurn(task, attempt, pinnedAgent, pinnedWorkspace)
          const record: TurnRecord = { number: task.number, attempt, outcome, moved: null }
          // The completion check only speaks about a turn that reached its end; a
          // Stop, an error or a turn that never started is judged by its own rule,
          // not by the listing.
          if (TURN_COMPLETED.includes(outcome)) {
            record.moved = await taskMovedOutOfLot(task)
          }
          set((run) => ({ outcomes: [...run.outcomes, record] }))
          if (taskCountedForProgress(record)) set({ index: task.number })

          const action = nextBatchAction({
            outcome,
            moved: record.moved,
            attempt,
            active: get().active, // Stop between frames wins over a pending retry
          })
          if (action === 'retry') {
            attempt += 1
            // Pause before re-judging the lot, so the task's own trailing `mv` —
            // or a brief network blip that left the file in place — has time to
            // land rather than costing a wasted turn. Stop cuts the wait short,
            // and because a stopped lot must keep its transcript rather than wipe
            // it, `active` is re-checked *before* the fresh slate below, not just
            // at the next turn.
            await waitBeforeRelaunch(attempt)
            if (!get().active) return
            // A retry is a fresh turn on a fresh context, exactly like the step to
            // the next task: the model gets a clean conversation carrying one more
            // piece of information — the note that the move never happened.
            startNextTaskOnCleanSlate()
            continue
          }
          if (action === 'next') break
          if (action === 'abort') {
            // The WorkBench error line is where a lot explains itself: the dialog
            // is closed by then, and the progress bar's `outcomes` already name
            // the task and its attempts.
            fail(
              `Batch aborted: ${task.taskLocation} was still in the lot folder ` +
                `after ${MAX_TASK_RETRIES} retries — its file never reached the ` +
                'done folder, so the remaining tasks were not started.',
            )
          }
          set({ status: action === 'stopped' ? 'stopped' : 'failed' })
          return
        }
        // The lot moves on: hand the next task a clean screen. The last task of
        // the lot is not wiped — its transcript is the lot's outcome, and the user
        // can still save it or read what the last turn did.
        if (get().active && task !== tasks[tasks.length - 1]) {
          startNextTaskOnCleanSlate()
        }
      }
      if (get().status === 'running') set({ status: 'finished' })
    } finally {
      // The folder pin lasts exactly as long as the run: its whole job is the
      // tasks still to come, and once the lot is over the dialog must list the
      // folder the tab is on **now** rather than the one this run started on.
      // Releasing it here is what keeps a re-opened dialog from offering a lot
      // belonging to a folder the user has left.
      set({ active: false, current: null, pinnedWorkspace: null })
      useChatStore.getState().setLotActive(false)
    }
  },

  // The dialog's Launch, in this exact order: re-validate, ask the pool, switch
  // to the WorkBench *before* the lock-down flag exists (the guard a running lot
  // puts on the screen controls would otherwise block the launch's own switch),
  // close the dialog, then run.
  //
  // The **pool** question is asked here, while the dialog is still open, because
  // its answer is a dialog line: a folder the ceiling refused would otherwise run
  // its tasks with no connectors at all, and the sentence belongs where the user
  // can act on it (point another tab away, or wait) rather than on a WorkBench
  // error line under a dialog that has already gone. `launch` is told not to ask a
  // second time.
  requestLaunch: async () => {
    if (get().active || get().loading) return
    if (!PREFIX_PATTERN.test(get().prefix.trim())) {
      await get().validate() // shows the message in the dialog, launches nothing
      return
    }
    await get().validate()
    if (!canLaunchOf(get())) return
    if (!(await ensureWorkspaceToolsAvailable())) return
    useSessionStore.getState().setActiveView('workbench')
    set({ open: false })
    await get().launch({ poolChecked: true })
  },

  // Stop kills the whole lot; the transcript is kept, exactly like an interactive
  // Stop, and there is no resume. The loop's inter-task guard reads `active`, so
  // the flag is cleared here rather than in the loop.
  stopLot: () => {
    if (!get().active) return
    set({ active: false, status: 'stopped' })
    useChatStore.getState().stop() // aborts the in-flight turn
  },

  // Restart means Stop + wipe: the one way back to a launchable state after a
  // stopped lot. Paired with the chat store's reset — otherwise the loop is left
  // stranded on a wiped conversation.
  clearLotRun: () => {
    get().stopLot()
    set({
      status: 'idle',
      total: 0,
      index: 0,
      current: null,
      outcomes: [],
      // Both pins belong to one run and die with it: a re-launched lot resolves
      // them again, and a re-opened dialog must list the folder the tab is on now.
      pinnedAgent: null,
      pinnedWorkspace: null,
      agentNote: null,
    })
    useChatStore.getState().setLotActive(false)
  },
}))
