// Batch mode: feed one documentation's task lot to the WorkBench, one task per
// chat turn, then stop — at the end of the lot, on the first turn that ends in
// error, or when a task stays unmarked for too many attempts.
//
// This slice owns *only* the batch: the conversation, the stream and the
// measurements stay in `store/chat.ts`, and every task turn goes through that
// store's `send`. The loop is deliberately client-side, which is also why a
// browser reload discards a batch: there is no server-side "a batch is running"
// to reconnect to.
//
// Three invariants the rest of the design rests on:
//
//   * the app **does** carry a task's body: the lot read hands it over and the
//     instruction contains it verbatim, because the model can no longer open a
//     file to find it;
//   * a task is only *finished* when its row reads `done`. The task-runner agent
//     writes that through the planning connector, and the lot re-read is what the
//     loop checks after every turn: a task not marked `done` is relaunched with a
//     retry note appended to its instruction instead of the lot moving on — up to
//     MAX_TASK_RETRIES times, after which the lot aborts;
//   * the LLM context is reset per task: a task turn posts one message, and the
//     screen is wiped between tasks (the chat store's `reset`) so a task is shown
//     on a clean conversation too — chat stream, reasoning/tool panel, ctx badge
//     and stopwatch included. Continuity between tasks comes from the store's
//     rows plus the system prompt — which is why the lot's big picture rides on
//     every request as `batchContext`.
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
import { tr } from '../shared/i18n'
import { useSessionStore } from '../shared/api/session-seam'
import {
  batchDocumentationsPayload,
  batchLotPayload,
  type BatchDocumentationEntry,
  type BatchDocumentationsPayload,
  type BatchLot,
  type BatchLotTask,
  type BatchRequiredConnector,
} from '../shared/api/schema/batch'
import type { AgentRow, AgentsPayload } from '../shared/api/schema/agents'
import { agentCanRun, agentNoModelSentence } from '../shared/domain/agent-rules'
import {
  TASK_DONE,
  TASK_READY,
  TURN_COMPLETED,
  canLaunchOf,
  lotAbortSentence,
  lotSignOutSentence,
  nextBatchAction,
  relaunchDelayMs,
  retryReasonFor,
  taskCountedForProgress,
  taskInstructionForAttempt,
  type LotStatus,
  type RetryReason,
  type TaskMarkedDone,
  type TurnOutcome,
  type TurnRecord,
} from '../shared/domain/batch-lot-rules'
import { queryClient } from '../app/query-client'
import { useAgentsStore } from './agents'
import { useChatStore } from './chat'
import { useHubStore } from './hubs'
import { useSessionStore as useSessionChromeStore } from './session'
import { useWorkspaceStore } from './workspace'

// The lot's rules — the instruction, the retry budget and its delays, the
// decision table — live in `shared/domain/batch-lot-rules.ts` and are re-exported
// here whole, so a caller still imports one thing.
export * from '../shared/domain/batch-lot-rules'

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

export interface BatchSnapshot {
  // --- dialog state ---
  open: boolean
  /** The documentation id picked in the dropdown. Chosen, never typed. */
  documentation: number | null
  /** The dropdown's options, from `GET /api/batch/documentations`: the
   * `taskified` documents of the tab's workspace, with their task count. */
  documentations: BatchDocumentationEntry[]
  /** The connectors the lot launch gate requires, served with the list above and
   * in the order that gate names them. Empty until that read answers. */
  requiredConnectors: BatchRequiredConnector[]
  documentationsLoading: boolean
  /** Payload of `GET /api/batch/tasks?documentation=<id>` for the chosen lot. */
  lot: BatchLot | null
  /** The lot fetch. */
  loading: boolean
  /** Fetch / validation message inside the dialog. */
  error: string | null
  /** The launch dialog's "Run in background" checkbox: checked, Launch posts
   * the server-side runner instead of the foreground loop. */
  runInBackground: boolean
  // --- run state ---
  /** batch_in_progress — the one flag the UI locks on. */
  active: boolean
  /** How many tasks this run has to walk, in `position` order. */
  total: number
  /** The highest task `position` whose turn ran to its end: a stopped turn does
   * not advance it, so the bar never claims progress the lot has not made. */
  index: number
  /** The task whose turn is streaming. */
  current: BatchLotTask | null
  /** One record per turn, so a relaunched task reads as several lines. */
  outcomes: TurnRecord[]
  status: LotStatus
  /** The agent id this lot's task turns run in, read once at launch. Set only
   * once the launch gate has accepted it. */
  pinnedAgent: string | null
  /** The documentation this run belongs to, read once at launch and named by
   * every completion check. A dropdown moved mid-lot reaches no task of the run. */
  pinnedDocumentation: number | null
  /** The folder this run belongs to, read once at launch and named by every task
   * turn, re-listing and pool gate. It is the text the tab holds (the server's
   * canonical realpath), never what was typed. */
  pinnedWorkspace: string | null
  /** A quiet line in the batch status area, kept for a run's own note (none
   * today): a lot that could not resolve its agent never launched, so a running
   * one always has an agent and nothing to explain here. */
  agentNote: string | null
  /** The folder this tab holds the folder's **lot slot** on, or null. Two lots
   * on one folder would read each other's progress as their own, so the launch
   * takes the slot and every ending gives it back. */
  lotClaimHeld: string | null
  /** The folder whose slot release has not been answered yet, or null. A
   * release the sign-in cut stays owed here until the one re-ask after a
   * sign-in posts it again. */
  owedLotRelease: string | null
}

export interface BatchStore extends BatchSnapshot {
  /** Re-read the option list, then the surviving selection's lot. */
  refreshLot: () => Promise<void>
  /** Fetch the workspace's `taskified` documentations. Answers whether they arrived. */
  fetchDocumentations: () => Promise<boolean>
  /** Fetch the chosen documentation's lot. Answers whether it is usable. */
  validate: () => Promise<boolean>
  openDialog: () => void
  closeDialog: (options?: { reset?: boolean }) => void
  /** The dialog's Launch, in its exact order. */
  requestLaunch: () => Promise<void>
  /** Run the lot. `poolChecked`/`claimed` say the caller already asked the pool
   * and the lot slot. */
  launch: (options?: { poolChecked?: boolean; claimed?: boolean }) => Promise<void>
  stopLot: () => void
  /** Stop + wipe: the one way back to a launchable state after a stopped lot. */
  clearLotRun: () => void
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

// The dropdown's options: the `taskified` documentations of the workspace
// `lotWorkspace` answers, and the connectors the launch gate requires. A read
// that fails is reported on the dialog's error line: an empty dropdown next to a
// silent failure would read as "nothing planned here", a much less actionable
// statement.
async function readDocumentations(): Promise<BatchDocumentationsPayload | null> {
  const { pinnedWorkspace } = useBatchStore.getState()
  const root = lotWorkspace(pinnedWorkspace)
  try {
    return await queryClient.fetchQuery({
      queryKey: queryKeys.batchDocumentations(root),
      queryFn: async () =>
        parseResponse(
          batchDocumentationsPayload,
          await apiGet(lotUrl('/api/batch/documentations', pinnedWorkspace)),
        ),
      // The dialog re-reads on every open: a document that left `taskified` must
      // not stay offered, and a folder the tab has left is a different key.
      staleTime: 0,
    })
  } catch (exc) {
    useBatchStore.setState({
      documentations: [],
      requiredConnectors: [],
      error: exc instanceof Error ? exc.message : String(exc),
    })
    return null
  }
}

// Fetch the chosen documentation's lot. Fires when a documentation is picked and
// once more right before Launch (the lot could be stale by then).
async function readLot(documentation: number): Promise<BatchLot | null> {
  const pinned = useBatchStore.getState().pinnedWorkspace
  const query = new URLSearchParams({ documentation: String(documentation) })
  try {
    return await queryClient.fetchQuery({
      queryKey: queryKeys.batchLot(lotWorkspace(pinned), documentation),
      queryFn: async () =>
        parseResponse(batchLotPayload, await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned))),
      // A task the agent marked `done` must not be launchable again off a stale
      // lot, and the tab's folder may have moved since the last read.
      staleTime: 0,
    })
  } catch (exc) {
    useBatchStore.setState({
      lot: null,
      error: exc instanceof Error ? exc.message : String(exc),
    })
    return null
  }
}

// A second, quiet read of the same lot — the completion check's only source.
// Deliberately *not* the dialog's read above: the dialog is closed while a lot
// runs, so a failed fetch must not write into the dialog's `error`/`lot` and
// leave the launch-time lot inconsistent with the loop iterating it. Answers the
// lot, or null when it could not be read.
async function rereadLot(documentation: number): Promise<BatchLot | null> {
  const pinned = useBatchStore.getState().pinnedWorkspace
  try {
    const query = new URLSearchParams({ documentation: String(documentation) })
    return parseResponse(batchLotPayload, await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned)))
  } catch {
    return null
  }
}

// Did the task's row come back `done`? The task-runner agent declares that
// through the planning connector, and — the row being the only completion
// evidence the run accepts — the re-read above is how the app sees it.
//
// `false` when the fresh lot still carries the task in any other state
// (unfinished: relaunch it), `true` when it reads `done`, `null` when the check
// could not run at all. `null` must not be folded into `false`: retrying a
// finished task on a store outage costs a full turn.
//
// A task the fresh lot no longer holds is `null` too: the run pinned its task
// list at launch, so a lot re-taskified mid-run says nothing about this task.
async function taskMarkedDone(task: BatchLotTask): Promise<TaskMarkedDone> {
  const documentation = useBatchStore.getState().pinnedDocumentation
  if (!documentation) return null
  const fresh = await rereadLot(documentation)
  if (!fresh) return null
  const found = fresh.tasks.find((item) => item.id === task.id)
  if (!found) return null
  return found.state === TASK_DONE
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
    fail(tr('workbench.batch.replyStreaming'))
    return false
  }
  if (chat.messages.length > 0) {
    fail(tr('workbench.batch.restartFirst'))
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
  /** The gate's own connectors, served with the documentations. Empty means that
   * read failed, where the server gate is the authority and refuses the launch. */
  requiredConnectors: readonly BatchRequiredConnector[]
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
    requiredConnectors: useBatchStore.getState().requiredConnectors,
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
    ? tr('workbench.batch.whyUnknownAgent')
    : tr('workbench.batch.whyListUnread')
  fail(tr('workbench.batch.agentUnrunnable', { why }))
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
      error: describeRefusal(body, tr('workbench.batch.poolRefused')),
    })
    return false
  } catch {
    return true
  }
}

// -- the lot's slot on its workspace -------------------------------------------

// A lot runs its tasks on one workspace, and two lots on one workspace would
// read each other's progress as their own — a task is judged by its row's state,
// which a neighbour's turn can write. So the launch takes the workspace's lot
// slot on the server and every ending gives it back.
//
// Only a **refusal** refuses: an unreachable API is left to the first task turn,
// exactly as the pool gate leaves it, so a dead server is explained once.
async function claimLotSlot(): Promise<boolean> {
  // Claimed before the pins exist, so the workspace is the tab's own: the one
  // the launch is about to pin.
  const root = lotWorkspace(null)
  try {
    const res = await fetchOnce(lotUrl('/api/batch/lot/claim', null), { method: 'POST' })
    if (res.ok) {
      useBatchStore.setState({ lotClaimHeld: root })
      return true
    }
    const body: unknown = await res.json().catch(() => null)
    useBatchStore.setState({
      error: describeRefusal(body, tr('workbench.batch.lotSlotTaken')),
    })
    return false
  } catch {
    return true
  }
}

// Give the slot back, once: the first caller clears the held folder and posts
// the release for it, and the others find nothing to release.
function releaseLotSlot(): void {
  const held = useBatchStore.getState().lotClaimHeld
  if (!held) return
  useBatchStore.setState({ lotClaimHeld: null })
  postLotRelease(held)
}

// Post one release, holding the folder **owed** until the server answers. The
// record is what survives a refusal: a release the sign-in cut could not reach
// the server, so the one re-ask after a sign-in posts it again — a stopped lot
// never leaves its folder refusing the next launch, and a tab that never signs
// back in still owes the folder to the server that will verify its next cookie.
// A failed release is otherwise not reported — the server's own idle window
// frees a claim nothing is behind.
function postLotRelease(held: string): void {
  useBatchStore.setState({ owedLotRelease: held })
  void fetchOnce(lotUrl('/api/batch/lot/release', held), { method: 'POST' })
    .then(() => clearOwedRelease(held))
    .catch(() => undefined)
}

// Drop the owed record when the release it waits for has answered.
function clearOwedRelease(held: string): void {
  if (useBatchStore.getState().owedLotRelease === held) {
    useBatchStore.setState({ owedLotRelease: null })
  }
}

// The owed release, posted once after a sign-in. Not a retry loop: the re-ask
// runs on the sign-in itself (see `completeSignIn` in the gate), and it owns
// its own failure — an unobserved rejection is not a sentence for anyone.
export function retryOwedLotRelease(): Promise<void> {
  const held = useBatchStore.getState().owedLotRelease
  if (!held) return Promise.resolve()
  return fetchOnce(lotUrl('/api/batch/lot/release', held), { method: 'POST' })
    .catch(() => undefined)
    .then(() => clearOwedRelease(held))
}

// -- the waits ----------------------------------------------------------------

// The pause before a relaunch, long enough for a task's trailing state write (or a
// brief network blip) to land before the loop re-judges the lot. It wakes on the timer,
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
// selects the message text (the retry note), never a different flow. `reason`
// says which failure the note explains.
//
// The turn carries the agent **and** the folder from the launch pin, named
// explicitly, so whatever the dropdown or the tab shows mid-lot reaches neither
// this turn nor the next one.
async function runOneTurn(
  task: BatchLotTask,
  attempt: number,
  reason: RetryReason,
  pinnedAgent: string,
  pinnedWorkspace: string,
): Promise<TurnOutcome> {
  // The task's markdown body is its turn's message, and it is sent verbatim: the
  // model has no file to open, so the app is the one that hands the row over.
  const instruction = taskInstructionForAttempt(task, task.content, attempt, reason)
  const lotText = useBatchStore.getState().lot?.bigPicture?.content ?? null
  // A turn that never fires would hang the loop on a phase change that never
  // happens, so the store's boolean decides immediately.
  const started = await useChatStore.getState().send({
    userMessages: [
      {
        // The card's handle, not a transcript position: one task can have
        // several turns, and each of them is its own bubble.
        id: `lot-${task.id}-${attempt}`,
        role: 'user',
        raw: instruction,
        streaming: false,
        images: [],
      },
    ],
    // The task's turn is its own instruction alone: `messages` never builds a
    // batch request, so task N+1 arrives with no trace of task N's transcript.
    history: [{ role: 'user', content: instruction }],
    // The lot's big picture rides on every task turn whenever the lot holds one:
    // there is no opt-out — the map is the lot's context, and the per-task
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
  // The tab was refused during the turn: the sign-in was lost, which is not a
  // failure of the task. The seam holds the fact and drops the sentence, so the
  // conversation's error line stays clean and the lot owns this outcome.
  if (useSessionStore.getState().refused) return 'signed-out'
  const messages = useChatStore.getState().messages
  const message = messages[messages.length - 1]
  // A server-cut stream counts as done and the lot moves on — but it has to be
  // read before `error`, because the truncation frame sets both.
  if (message?.role === 'assistant' && message.truncated) return 'truncated'
  // The endpoint refused the round for exceeding its context window. Read before
  // `error`, because the refusal frame sets the error line too: the lot relaunches
  // the task — the oversized prompt went with the wiped conversation — instead of
  // ending on it.
  if (message?.role === 'assistant' && message.contextOverflow) return 'context-overflow'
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

// The checkbox's branch: the same client-side gates the foreground flow runs —
// their sentences are what the user already reads there — then the server-side
// runner carries the tab's pins. A refusal lands on this dialog's error line
// while it is still open; acceptance closes it, and a background lot never
// locks the tab (no chat lock, no lot slot: the server owns those).
async function launchInBackground(): Promise<void> {
  if (!ensureFreshChat()) return
  if (!ensureToolsAvailable()) return
  if (!ensureSelectedAgentRunnable()) return
  const documentation = useBatchStore.getState().documentation
  if (!documentation) return
  // The slice reads the launch's workspace from the pin: the tab's folder as
  // this form lists it, frozen for the post. Nothing else is pinned — a
  // background lot owns neither the conversation nor a folder slot.
  useBatchStore.setState({ pinnedWorkspace: useWorkspaceStore.getState().workspace })
  const { useBackgroundStore } = await import('./background')
  const result = await useBackgroundStore.getState().launchBackground({ documentation })
  useBatchStore.setState({ pinnedWorkspace: null })
  if (!result.ok) {
    useBatchStore.setState({ error: result.sentence })
    return
  }
  useBatchStore.setState({ open: false })
  void useBatchStore.getState().refreshLot()
}

// -- the store ----------------------------------------------------------------

export const useBatchStore = create<BatchStore>()((set, get) => ({
  open: false,
  documentation: null,
  documentations: [],
  requiredConnectors: [],
  documentationsLoading: false,
  lot: null,
  loading: false,
  error: null,
  runInBackground: false,
  active: false,
  total: 0,
  index: 0,
  current: null,
  outcomes: [],
  status: 'idle',
  pinnedAgent: null,
  pinnedDocumentation: null,
  pinnedWorkspace: null,
  agentNote: null,
  lotClaimHeld: null,
  owedLotRelease: null,

  fetchDocumentations: async () => {
    set({ error: null, documentationsLoading: true })
    const answer = await readDocumentations()
    set({ documentationsLoading: false })
    if (answer === null) return false
    set({
      documentations: answer.documentations,
      requiredConnectors: answer.requiredConnectors,
    })
    // A document that left `taskified` (or a workspace that changed) must not
    // stay selected: Launch would have nothing to run, and the dropdown would
    // show a value that is not among its options.
    if (!answer.documentations.some((item) => item.id === get().documentation)) {
      set({ documentation: null, lot: null })
    }
    return true
  },

  validate: async () => {
    const documentation = get().documentation
    set({ error: null })
    if (!documentation) {
      set({ lot: null })
      return false
    }
    set({ loading: true })
    const lot = await readLot(documentation)
    set({ loading: false })
    if (!lot) return false
    set({ lot })
    return true
  },

  // The dialog opened (or a workspace changed): the option list is the first
  // thing to re-read, because it is what the selected documentation belongs to.
  // Only a selection that survived the re-fetch is worth reading — the fetch
  // clears it when it did not.
  refreshLot: async () => {
    await get().fetchDocumentations()
    if (get().documentation) await get().validate()
  },

  openDialog: () => {
    if (get().active) return
    set({ error: null, open: true })
    // A lot that just ran left its tasks `done`, so both the option list and the
    // count are re-read: a document whose lot holds no `ready` task now must
    // disappear from the dropdown, keeping a finished lot from being launched a
    // second time.
    void get().refreshLot()
  },

  // Cancel / Esc / backdrop click: the form is dropped, nothing is launched.
  closeDialog: ({ reset = false } = {}) => {
    set({ open: false })
    if (!reset) return
    set({
      documentation: null,
      documentations: [],
      requiredConnectors: [],
      documentationsLoading: false,
      lot: null,
      loading: false,
      error: null,
      runInBackground: false,
    })
  },

  launch: async ({ poolChecked = false, claimed = false } = {}) => {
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
    // ...nor can two lots share a folder: they would read each other's progress
    // as their own. The slot is taken last, after the gates that cost nothing,
    // and it stops the lot here — before the pins.
    if (!claimed && !(await claimLotSlot())) return

    // Both pins are read after the refusals — a lot that never launched owns
    // neither an agent nor a folder — and together, because they are one
    // decision: which lot, in which folder, as which agent.
    const agent = lotAgent()
    const lot = get().lot
    const documentation = get().documentation
    if (!agent || !lot || !documentation) {
      releaseLotSlot()
      return
    }
    const pinnedAgent = agent.id
    const pinnedWorkspace = useWorkspaceStore.getState().workspace

    // The tasks this run is about, **pinned now**: a lot re-taskified mid-run
    // must not change what the run walks. Only `ready` tasks run — a `failed`
    // row is the user's lever to re-run one task by hand.
    const tasks = lot.tasks
      .filter((task) => task.state === TASK_READY)
      .sort((left, right) => left.position - right.position)
    if (!tasks.length) {
      releaseLotSlot()
      return
    }
    const lastPosition = tasks[tasks.length - 1]?.position ?? 0

    set({
      pinnedAgent,
      pinnedDocumentation: documentation,
      pinnedWorkspace,
      agentNote: null,
      total: tasks.length,
      index: 0,
      outcomes: [],
      status: 'running',
      active: true, // batch_in_progress — the flag the UI locks on
    })
    // The lot owns the conversation from here, including the fraction of a second
    // between two task turns when the phase is back to 'idle'.
    useChatStore.getState().setLotActive(true)

    try {
      for (const task of tasks) {
        if (!get().active) return // Stop won between the turns
        set({ current: task })
        let attempt = 0
        let reason: RetryReason = 'unmarked'
        // One task, retried until its row reads `done` (or until the retry budget
        // is spent). `attempt` is also the retry number quoted in the instruction
        // of the next try, and `reason` is the failure that instruction explains.
        for (;;) {
          const outcome = await runOneTurn(task, attempt, reason, pinnedAgent, pinnedWorkspace)
          const record: TurnRecord = { number: task.position, attempt, outcome, markedDone: null }
          // The completion check only speaks about a turn that reached its end; a
          // Stop, an error or a turn that never started is judged by its own rule,
          // not by the lot re-read.
          if (TURN_COMPLETED.includes(outcome)) {
            record.markedDone = await taskMarkedDone(task)
          }
          set((run) => ({ outcomes: [...run.outcomes, record] }))
          if (taskCountedForProgress(record)) set({ index: task.position })

          const action = nextBatchAction({
            outcome,
            markedDone: record.markedDone,
            attempt,
            active: get().active, // Stop between frames wins over a pending retry
          })
          if (action === 'retry') {
            attempt += 1
            reason = retryReasonFor(outcome)
            // Pause before re-judging the lot, so the task's own trailing state
            // write — or a brief network blip that left the row untouched — has
            // time to land rather than costing a wasted turn. Stop cuts the wait
            // short, and because a stopped lot must keep its transcript rather
            // than wipe it, `active` is re-checked *before* the fresh slate
            // below, not just at the next turn.
            await waitBeforeRelaunch(attempt)
            if (!get().active) return
            // A retry is a fresh turn on a fresh context, exactly like the step to
            // the next task: the model gets a clean conversation carrying one more
            // piece of information — the note that the row was not marked done.
            startNextTaskOnCleanSlate()
            continue
          }
          if (action === 'next') break
          if (action === 'abort') {
            // The WorkBench error line is where a lot explains itself: the dialog
            // is closed by then, and the progress bar's `outcomes` already name
            // the task and its attempts. The sentence is the reason the budget
            // ran out, which is what the last attempt was.
            fail(lotAbortSentence(task, retryReasonFor(outcome)))
          }
          if (outcome === 'signed-out') {
            // The lot's own place, its own sentence: the sign-in was lost, so the
            // lot stopped. The task's row was never judged (the completion check
            // could not run), so no re-read was asked of the refused server.
            fail(lotSignOutSentence(task))
          }
          set({ status: action === 'stopped' ? 'stopped' : 'failed' })
          return
        }
        // The lot moves on: hand the next task a clean screen. The last task of
        // the lot is not wiped — its transcript is the lot's outcome, and the user
        // can still save it or read what the last turn did.
        if (get().active && task.position !== lastPosition) {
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
      set({
        active: false,
        current: null,
        pinnedWorkspace: null,
        pinnedDocumentation: null,
      })
      useChatStore.getState().setLotActive(false)
      // Every ending of a lot — finished, stopped, aborted, thrown — frees the
      // folder here, so a finished lot never leaves a folder refused.
      releaseLotSlot()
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
    // The lot is re-read first, so Launch judges the rows as they are now rather
    // than as the dropdown read them: a task marked `done` since must not run.
    await get().validate()
    if (!canLaunchOf(get())) return
    if (get().runInBackground) {
      await launchInBackground()
      return
    }
    if (!(await ensureWorkspaceToolsAvailable())) return
    // The **lot slot** question is asked here for the same reason, and it is the
    // one that refuses a second lot on a folder: two lots on one folder read each
    // other's progress, so the sentence belongs on this dialog while it is open.
    if (!(await claimLotSlot())) return
    useSessionChromeStore.getState().setActiveView('workbench')
    set({ open: false })
    await get().launch({ poolChecked: true, claimed: true })
    // A refusal still owed by the launch's own gates stops the lot before it
    // starts, and it frees the slot on the way out: no lot, no claim.
    if (!get().active) releaseLotSlot()
  },

  // Stop kills the whole lot; the transcript is kept, exactly like an interactive
  // Stop, and there is no resume. The loop's inter-task guard reads `active`, so
  // the flag is cleared here rather than in the loop.
  stopLot: () => {
    if (!get().active) return
    set({ active: false, status: 'stopped' })
    useChatStore.getState().stop() // aborts the in-flight turn
    // A stopped lot is over, so the folder is free at once: the loop's own
    // `finally` releases too, and whichever runs first is the only release.
    releaseLotSlot()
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
      // Every pin belongs to one run and dies with it: a re-launched lot resolves
      // them again, and a re-opened dialog must list the folder the tab is on now.
      pinnedAgent: null,
      pinnedDocumentation: null,
      pinnedWorkspace: null,
      agentNote: null,
    })
    useChatStore.getState().setLotActive(false)
    // Restart is also an ending: a claim left behind by a lot that never ran
    // would refuse this folder's next launch.
    releaseLotSlot()
  },
}))
