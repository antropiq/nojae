// The shared harness for batch mode's suites.
//
// The lot loop drives three routes — `/api/chat`, `/api/batch/tasks` and
// `/api/workspace` — and its only evidence about a task is what the lot read
// says *after* a turn, so the stub models the lot as a set of rows whose `state`
// a turn moves to `done` when the agent marks it.
//
// No case sleeps for a relaunch wait's seconds: the schedule is intercepted and
// recorded, so a suite can assert the waits the loop actually asked for.

import { vi } from 'vitest'

import { RELAUNCH_DELAYS_MS, useBatchStore } from '../../src/store/batch'
import { agentsQuery } from '../../src/shared/api/queries'
import { queryClient } from '../../src/app/query-client'
import { useAgentsStore } from '../../src/store/agents'
import { useChatStore } from '../../src/store/chat'
import { useHubStore } from '../../src/store/hubs'
import { useSessionStore as useSignInSeam } from '../../src/shared/api/session-seam'
import { useSessionStore } from '../../src/store/session'
import { useWorkspaceStore } from '../../src/store/workspace'
import { SESSION_HEADER } from '../../src/shared/api/tab-session'
import { immediateClock, nextSessionId, resetChat } from './chat-harness'
import type { AgentsPayload } from '../../src/shared/api/schema/agents'
import type { BatchLotPayload, BatchLotTask } from '../../src/shared/api/schema/batch'
import type { BatchRunnerAgent } from '../../src/shared/api/schema/batch'

export const batch = () => useBatchStore.getState()
export const chat = () => useChatStore.getState()

/** The connectors the lot launch gate requires, as `GET /api/batch/documentations`
 * serves them: the server's list, never a copy the frontend keeps. */
export const SERVED_CONNECTORS = [
  { id: 'fedit', what: "read and edit the project's files" },
  { id: 'planner', what: 'read the lot and mark a task done' },
]

// The id the **stub's** agent list uses for the row a lot runs in. The app never
// spells it: it reads it back from the `runnerAgent` field of the list read, which
// is exactly the contract the cases below are about.
export const RUNNER_ROW_ID = 'runner-row'
export const RUNNER_ROW_LABEL = 'Task runner'

/** The `runnerAgent` field as the documentations read answers it: the row above,
 * and whether its model is there to run a task with. */
export function servedRunner(runnable = true): BatchRunnerAgent {
  return { id: RUNNER_ROW_ID, label: RUNNER_ROW_LABEL, runnable }
}

// -- the wire ----------------------------------------------------------------

/** One SSE frame as the backend writes it: the name on the line *and* in the payload. */
export function frame(name: string, data: Record<string, unknown>): string {
  return `event: ${name}\ndata: ${JSON.stringify({ event: name, ...data })}\n\n`
}

export const DONE = frame('done', {
  tokens: 12,
  took: 1.5,
  ttft: 0.4,
  decode: 1.1,
  waited: 0,
  tokensEstimated: false,
  contextTokens: 120,
  contextEstimated: false,
})

export const WAIT_TOKEN_FRAME = frame('token', { text: 'task 1, done' })

// One task turn's stream **with an endpoint wait in it** — the frames a server
// that ran tasks 03–07 could actually send for one round: the guard announcing
// its wait, then the replayed round answering. The figures are the ones the
// server's own budget produces; the client reads them, it never counts them.
export function reconnectingFrame({ attempt = 1, budget = 3, waitSeconds = 10 } = {}): string {
  return frame('reconnecting', {
    attempt,
    budget,
    waitSeconds,
    message:
      'the model endpoint answered HTTP 502 for https://api.example/v1/chat/completions: Bad Gateway',
  })
}

export function doneFrameWithWait(waited = 30): string {
  return frame('done', {
    tokens: 12,
    took: 31.5,
    ttft: 0.4,
    decode: 1.1,
    waited,
    tokensEstimated: false,
    contextTokens: 120,
    contextEstimated: false,
  })
}

// A wait that ran out its budget: the waits announced, then the guard's final
// error — the endpoint's sentence plus what the app already did about it.
export function exhaustedFrames({ waits = 3, budget = 3, waitSeconds = 10 } = {}): string[] {
  const frames: string[] = []
  for (let attempt = 1; attempt <= waits; attempt += 1) {
    frames.push(reconnectingFrame({ attempt, budget, waitSeconds }))
  }
  frames.push(
    frame('error', {
      message:
        'LLM call failed: the model endpoint answered HTTP 502 for ' +
        'https://api.example/v1/chat/completions: Bad Gateway (waited ' +
        `${waits * waitSeconds}s over ${waits} further attempts; the model ` +
        'endpoint is still refusing)',
    }),
  )
  return frames
}

// The endpoint refusing a round because the prompt does not fit its window: the
// server's own sentence, plus the flag that names it. No wait frame precedes it —
// re-sending the identical prompt cannot shrink it.
export function contextOverflowFrame(): string {
  return frame('error', {
    message:
      'LLM call failed: the model endpoint answered HTTP 400 for ' +
      'http://192.168.1.4:8080/v1/chat/completions: request exceeds the context ' +
      'window: prompt (526218 tokens) leaves no room to answer in the context ' +
      '(524288); requests are never truncated',
    contextOverflow: true,
  })
}

// The body handed over **one read per frame**, which is what a real stream does
// — and what lets a case look at the app's state *while* a turn is in flight.
// The reader drains the buffer it has just read before asking for the next chunk,
// so entering `read` again is exactly the moment the previous chunk's frames have
// reached the store.
export function sseChunks(frameTexts: string[], onDelivered?: (delivered: number) => unknown) {
  const chunks = frameTexts.map((text) => new TextEncoder().encode(text))
  let next = 0
  return {
    getReader() {
      return {
        async read() {
          if (next > 0 && onDelivered) await onDelivered(next)
          if (next >= chunks.length) return { done: true, value: undefined }
          const value = chunks[next] as Uint8Array
          next += 1
          return { done: false, value }
        },
        releaseLock: () => undefined,
      }
    },
  }
}

// -- the lot -----------------------------------------------------------------

/** One task row: `title` says the same thing `position` does, so a case reads.
 * `state` is the row's state — `on_going` is the stale claim of a dead run. */
export function task(
  position: number,
  title = `Task ${position}`,
  state: BatchLotTask['state'] = 'ready',
): BatchLotTask {
  return { id: 100 + position, position, title, state, content: `# ${title}` }
}

/** A lot whose map is optional and whose tasks are the ones handed over.
 * `status` is the documentation's: `in_progress` is a lot a run left behind. */
export function lotOf(
  tasks: readonly BatchLotTask[],
  {
    bigPicture = null as string | null,
    status = 'taskified',
  }: { bigPicture?: string | null; status?: string } = {},
): BatchLotPayload {
  return {
    id: 7,
    title: 'Checkout',
    status,
    bigPicture:
      bigPicture === null ? null : { id: 7, title: 'The map', state: 'ready', content: bigPicture },
    tasks: tasks.map((item) => ({ ...item })),
    taskCount: tasks.length,
    workspace: '/srv/proj',
  }
}

// An agents payload in the shape `GET /api/agents` answers. No agent id is
// spelled anywhere in this tree, so the app-owned row is not named here either.
export function seededAgentsBody({
  noModelFor,
  chatMcpTools = false,
  runnerMcpTools,
}: {
  noModelFor?: string | undefined
  chatMcpTools?: boolean | undefined
  /** The runner row with its hub switched off — a damaged row, since that row's
   * tools are the app's to give. A guard is what judges it here. */
  runnerMcpTools?: boolean | undefined
} = {}): AgentsPayload {
  const rows = [
    { id: 'chat', label: 'Chat', mcpEnable: chatMcpTools, lspEnable: false, readonly: false },
    { id: 'code', label: 'Code', mcpEnable: true, lspEnable: true, readonly: false },
    { id: 'architect', label: 'Architect', mcpEnable: true, lspEnable: false, readonly: false },
    {
      id: RUNNER_ROW_ID,
      label: RUNNER_ROW_LABEL,
      mcpEnable: runnerMcpTools ?? true,
      lspEnable: true,
      readonly: true,
    },
  ]
  return {
    agents: rows.map((row, index) => {
      const modelId = row.id === noModelFor ? null : index + 1
      return {
        ...row,
        maxToolIteration: 25,
        systemMessage: '',
        modelId,
        modelName: modelId === null ? null : `model-${modelId}`,
      }
    }),
    caps: { minToolIteration: 1, maxIdChars: 32 },
    findings: [],
  }
}

//: The folder every lot in these files belongs to — the tab's workspace, which
//: the lot pins at launch. A case that moves the tab mid-lot says so.
export const LOT_WORKSPACE = '/w/tab-a'

export interface StubOptions {
  sent: string[]
  tasks: BatchLotTask[]
  /** The lot's map body, when the case wants one to ride as `batchContext`. */
  bigPicture?: string | null | undefined
  /** The documentation's status, as the lot read answers it: `in_progress` is a
   * lot a run left behind, which the restart walks again. */
  lotStatus?: string | undefined
  /** How many turns of a task it takes before its row reads `done` (Infinity: never). */
  markedAfter?: Record<number, number> | undefined
  failListing?: boolean | undefined
  duringTurn?: (() => void) | undefined
  payloads?: Record<string, unknown>[] | undefined
  /** The agents read: absent answers the seeded rows, `null` makes it fail. */
  modes?: AgentsPayload | null | undefined
  poolRefusal?: string | null | undefined
  workspaceCalls?: string[] | undefined
  /** The URL of every `/api/chat` post, so a case can say *which folder* a task
   * turn named (the folder is never in the body — it is a query parameter). */
  chatUrls?: string[] | undefined
  /** The URL of every `/api/batch/tasks` read: the launch's own lot and the
   * completion check's re-read. Both are the lot's own folder's lot, which is
   * what keeps a moved tab from judging A's lot by B's lot. */
  listingCalls?: string[] | undefined
  /** The frames of one task turn's SSE body, scripted per task. `null` is the
   * plain `done` frame. */
  framesFor?: ((item: BatchLotTask | undefined, turns: number) => string[] | null) | undefined
  /** Called with the index of the frame the stream has just delivered, *before*
   * the next one is read — with that frame's effect on the app's state applied
   * and the turn still in flight. */
  onFrameApplied?: ((delivered: number, frameTexts: string[]) => unknown) | undefined
  /** Called as the completion check's re-read is asked — i.e. between two task
   * turns, the window in which the phase is idle and the lot still owns the
   * conversation. */
  onListing?: (() => void) | undefined
  /** The server's refusal sentence for every task turn, as a 409 before any frame. */
  refuseTurns?: string | null | undefined
  /** The on-demand sign-out: from this call on, every gated route refuses its
   * request with the identity refusal (401), like a cookie the server can no
   * longer verify. The tab's own session seam records the refusal. */
  refuseLotRoutes?: boolean | undefined
  /** The server's refusal sentence for the launch's lot claim, as a 409 with no
   * body otherwise. `null` admits the folder. */
  lotTaken?: string | null | undefined
  /** The `/api/batch/lot/*` calls, in the order the app made them. The run's two
   * writes are recorded with the body they posted. */
  lotCalls?: string[] | undefined
  /** The open route's refusal sentence: a lot the store will not let run. */
  lotOpenRefusal?: string | null | undefined
  /** The session header of every `/api/chat` POST and every Pause POST: the id
   * each turn was addressed by, so a case can say which tab it belonged to. */
  chatSessions?: string[] | undefined
  pauseSessions?: string[] | undefined
  /** The connectors the documentations read serves. An empty list stands for a
   * read that never arrived, which is the server gate's own business. */
  requiredConnectors?: readonly { id: string; what: string }[] | undefined
  /** Whether the served runner agent has a model to run with. `false` is the
   * unrunnable runner: the launch refuses, and no other agent stands in. */
  runnerRunnable?: boolean | undefined
  /** Set when the list read names no runner at all. */
  runnerAbsent?: boolean | undefined
}

/** The session header of one request, whatever form its headers came in. */
function sessionOfRequest(init?: RequestInit): string {
  const headers = init?.headers
  if (!headers) return ''
  if (headers instanceof Headers) return headers.get(SESSION_HEADER) ?? ''
  if (Array.isArray(headers)) {
    const pair = headers.find(([name]) => name.toLowerCase() === SESSION_HEADER)
    return pair ? pair[1] : ''
  }
  return (headers as Record<string, string>)[SESSION_HEADER] ?? ''
}

export function stubRoutes(options: StubOptions): void {
  const {
    sent,
    tasks,
    bigPicture = null,
    lotStatus = 'taskified',
    markedAfter = {},
    failListing = false,
    duringTurn = null,
    payloads = null,
    modes,
    poolRefusal = null,
    workspaceCalls = null,
    chatUrls = null,
    listingCalls = null,
    framesFor = null,
    onFrameApplied = null,
    onListing = null,
    refuseTurns = null,
    refuseLotRoutes = false,
    lotTaken = null,
    lotCalls = null,
    chatSessions = null,
    pauseSessions = null,
    requiredConnectors = SERVED_CONNECTORS,
    runnerRunnable = true,
    runnerAbsent = false,
    lotOpenRefusal = null,
  } = options
  // The live rows: a turn moves its own task's state to `done` when the case says
  // the agent marked it, which is the completion evidence the loop re-reads.
  const rows = tasks.map((item) => ({ ...item }))
  const turnsOf = new Map<number, number>()
  // The on-demand sign-out: flipped from a hook mid-run (a case signs the tab
  // out while a task turn is in flight).
  let refused = refuseLotRoutes

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      // The stub's own on-demand sign-out switch.
      if (key === '__sign_out__') {
        refused = true
        return { ok: true, status: 200, json: async () => ({}) }
      }
      // A refused launch gate answers the same identity refusal before any
      // turn: nothing is claimed, and the launch refuses on the spot. The
      // session mint is answered like any gated route, so a refused tab holds
      // no id — the tab-session rule, fail closed.
      if (refused && !key.startsWith('/api/chat')) {
        useSignInSeam.getState().noteIdentityRefusal(key)
        return { ok: false, status: 401, json: async () => ({ detail: 'Invalid credentials' }) }
      }
      if (key.startsWith('/api/session')) {
        return refused
          ? { ok: false, status: 401, json: async () => ({ detail: 'Invalid credentials' }) }
          : { ok: true, status: 200, json: async () => ({ id: nextSessionId() }) }
      }
      if (key.startsWith('/api/workspace')) {
        // The launch's pool gate: a read, so it names the lot's folder and
        // answers the pool's sentence — 429 — only when the pool refused it.
        workspaceCalls?.push(key)
        if (poolRefusal) {
          return { ok: false, status: 429, json: async () => ({ detail: poolRefusal }) }
        }
        return { ok: true, status: 200, json: async () => ({ workspace: LOT_WORKSPACE }) }
      }
      if (key.startsWith('/api/agents')) {
        if (modes === null) return { ok: false, status: 500, json: async () => ({}) }
        return { ok: true, status: 200, json: async () => modes ?? seededAgentsBody() }
      }
      if (key.startsWith('/api/chat/pause')) {
        // A Pause is addressed by the pair too: the tab's own id, no body.
        pauseSessions?.push(sessionOfRequest(init))
        return { ok: true, status: 200, json: async () => ({ paused: 'requested' }) }
      }
      if (key.startsWith('/api/chat')) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        const messages = body.messages as { content: string }[]
        const instruction = messages[0]?.content ?? ''
        sent.push(instruction)
        payloads?.push(body)
        chatUrls?.push(key)
        // The tab whose id rode on the turn — the lot has no plumbing of its own.
        chatSessions?.push(sessionOfRequest(init))
        if (refuseTurns) {
          // The chat route refused before any frame — a busy folder, say.
          return { ok: false, status: 409, json: async () => ({ detail: refuseTurns }) }
        }
        // The turn names its task by its position, which is how the harness
        // recognizes which row the agent is answering about.
        const item = rows.find((entry) =>
          instruction.includes(`task ${entry.position}: ${entry.title}`),
        )
        if (item) {
          const turns = (turnsOf.get(item.position) ?? 0) + 1
          turnsOf.set(item.position, turns)
          if (turns >= (markedAfter[item.position] ?? 1)) item.state = 'done'
        }
        duringTurn?.()
        const turns = item ? (turnsOf.get(item.position) ?? 1) : 1
        const frames = framesFor ? framesFor(item, turns) : null
        // The stream is delivered one read at a time, so a sign-out that lands
        // under a turn cuts it: the read after the refusal answers the identity
        // refusal on the spot, exactly like the request's own 401.
        let framesSeen = 0
        return {
          ok: true,
          status: 200,
          body: sseChunks(frames ?? [DONE], async (delivered) => {
            framesSeen = delivered
            await onFrameApplied?.(delivered, frames ?? [DONE])
            // A sign-out under the turn: the refusal is recorded now, so the
            // loop's next read classifies the cut turn as the sign-out it is.
            if (refused && framesSeen > 0) {
              useSignInSeam.getState().noteIdentityRefusal('/api/chat')
            }
          }),
        }
      }
      if (key.startsWith('/api/batch/lot/')) {
        // The claim, the run's two writes, and every ending's release. A claimed
        // folder answers 409 with the server's own sentence, and an unopenable lot
        // answers the refusal sentence the open route carries.
        //
        // The two writes name the documentation in their body, so the recorded line
        // carries it too: a case can say *which* lot was opened and closed.
        const bodyText = typeof init?.body === 'string' ? init.body : ''
        const isRunWrite = key.includes('/lot/open') || key.includes('/lot/close')
        lotCalls?.push(
          `${String(init?.method ?? 'GET')} ${key}${isRunWrite && bodyText ? ` ${bodyText}` : ''}`,
        )
        if (key.startsWith('/api/batch/lot/claim') && lotTaken) {
          return { ok: false, status: 409, json: async () => ({ detail: lotTaken }) }
        }
        if (key.includes('/lot/open') && lotOpenRefusal) {
          return { ok: false, status: 422, json: async () => ({ detail: lotOpenRefusal }) }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            workspace: LOT_WORKSPACE,
            claimed: true,
            released: true,
            documentation: 7,
            status: key.includes('/lot/open') ? 'in_progress' : 'done',
          }),
        }
      }
      if (key.startsWith('/api/batch/documentations')) {
        // The dropdown's source: one runnable documentation, whose id the lot
        // reads then name — plus the connectors the launch gate requires.
        return {
          ok: true,
          status: 200,
          json: async () => ({
            workspace: LOT_WORKSPACE,
            documentations: [{ id: lotOf(rows).id, title: 'Checkout', taskCount: rows.length }],
            requiredConnectors,
            // The other half of the same read: the agent every task turn runs in.
            runnerAgent: runnerAbsent
              ? { id: null, label: null, runnable: false }
              : servedRunner(runnerRunnable),
          }),
        }
      }
      if (key.startsWith('/api/batch/tasks')) {
        listingCalls?.push(key)
        onListing?.()
        if (failListing) {
          return {
            ok: false,
            status: 404,
            json: async () => ({ detail: 'Batch lot could not be read' }),
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => lotOf(rows, { bigPicture, status: lotStatus }),
        }
      }
      throw new Error(`unexpected fetch: ${key}`)
    }),
  )
}

// A lot runs in the Task runner the list read names — never in whatever the
// composer shows — so every case that intends to run one starts from the readable
// list its stub answers *and* the runner row that read names. A case that wants
// another selection sets it after this call; a case that wants the unreadable list
// loads `modes: null` itself, and a case that wants an unrunnable runner passes
// `servedRunner(false)` with `noModelFor` set to the same row on the route stub.
//
// A refused tab answers the identity refusal here too, so the seed read tolerates
// one: this is the case's setup, and the refused reads the launch gate meets are
// its subject, not its premise.
export async function seedLot(
  items: BatchLotTask[],
  {
    agent = 'code',
    bigPicture = null as string | null,
    status = 'taskified',
    requiredConnectors = SERVED_CONNECTORS,
    runner = servedRunner(),
  } = {},
): Promise<void> {
  useBatchStore.setState({
    documentation: 7,
    documentations: [{ id: 7, title: 'Checkout', taskCount: items.length }],
    // What the list read answers beside the options: the gate's connectors, and
    // the agent every task turn of every lot here runs in.
    requiredConnectors: [...requiredConnectors],
    runnerAgent: runner,
    lot: lotOf(items, { bigPicture, status }),
  })
  await queryClient.fetchQuery(agentsQuery()).catch(() => undefined)
  useAgentsStore.setState({ current: agent })
}

export function pointTabAt(root: string): string {
  useWorkspaceStore.setState({ workspace: root })
  return root
}

/** The relaunch waits the loop asked for, in the order it asked for them. */
export function relaunchWaits(): number[] {
  return waitedMs.slice()
}

/** The on-demand sign-out of the stub above: every gated route now refuses,
 * exactly like a cookie the server can no longer verify. Call it from any of
 * the stub's hooks (`duringTurn`, `onListing`, …) mid-run. */
export async function signOutStub(): Promise<void> {
  await fetch('__sign_out__', { method: 'POST' })
}

/** The sign-in half of the stub: the tab may talk again. The re-ask on sign-in
 * is the gate's own (`completeSignIn`); this says only that the refusal ended. */
export function signInStub(): void {
  useSignInSeam.getState().noteSignedIn()
}

let waitedMs: number[] = []

const realSetTimeout = globalThis.setTimeout

export function resetBatch(): void {
  waitedMs = []
  useSignInSeam.getState().reset()
  // The loop tests exercise the retry *path*, not wall-clock seconds, so the
  // three relaunch waits fire on the next microtask. Every other timer is left to
  // the real clock: Query schedules its cache garbage collection with
  // `setTimeout`, and swallowing that call drops the agent read the launch gate
  // needs. `restoreMocks` (vitest config) undoes this after each test.
  const waits = new Set<number>(RELAUNCH_DELAYS_MS)
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: (...args: unknown[]) => void,
    ms?: number,
  ) => {
    if (typeof ms === 'number' && waits.has(ms)) {
      waitedMs.push(ms)
      queueMicrotask(() => callback())
      return 0
    }
    return realSetTimeout(callback as () => void, ms)
  }) as unknown as typeof setTimeout)
  immediateClock()
  resetChat(LOT_WORKSPACE)
  useChatStore.setState({ pausePending: false, lotActive: false })
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useSessionStore.setState({ activeView: 'workbench' })
  useAgentsStore.setState({ current: null, notice: null })
  useBatchStore.setState({
    open: false,
    documentation: null,
    documentations: [],
    requiredConnectors: [],
    documentationsLoading: false,
    lot: null,
    loading: false,
    error: null,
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
  })
  // The remembered agent is the tab's: its storage is `sessionStorage`, so that
  // is what a fresh case clears (`resetChat` above already did).
  window.sessionStorage.clear()
}
