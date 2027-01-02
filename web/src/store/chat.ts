// The transcript, the turn's lifecycle, and the session's meters.
//
// This is the hot path, and it is the one place a Vue-to-React port breaks when
// it is ported literally. Mutating the transcript in place (`assistant.raw +=
// data.text`) renders nothing in React: the object a component is reading never
// changed. So the streaming rules this file is built on are:
//
// 1. Coalescing lives in this store, not in a component. Frames are applied to a
//    working copy of the streaming reply, and each flush publishes a **new**
//    transcript array holding a **new** object for that reply. Every other message
//    keeps its identity, so a card subscribed to its own message by id does not
//    re-render for a token that landed in a neighbour.
// 2. Nothing here renders markdown. A card renders its own message when its own
//    reference changes.
// 3. Streamed thinking keeps the coalescing buffer from `shared/stream/`: deltas
//    accumulate in a plain string and the timeline is touched once per frame.
//
// What a frame *does* is `shared/stream/turn-writer.ts`; what a message *means* is
// `shared/domain/chat-message.ts`. This file is the turn: opening it, running it to
// its end, and banking what it spent.
//
// One stream owner (invariant 1): the transport is `shared/stream/reader.ts`, and
// this store is the only consumer of the frames it decodes. Nothing here retries —
// the retry budget that matters sits between the server and the model endpoint,
// and a browser retry on top of it doubles the wait and corrupts a batch lot's
// accounting. A stream that broke after text arrived is final, with the partial
// kept and never replayed.
//
// The composer's draft, images and staged strip are not here: they are input
// state, and nothing that reads `messages` may ever see a staged row.

import { create } from 'zustand'

import { apiSend, withWorkspace } from '../shared/api/client'
import { tr } from '../shared/i18n'
import { sessionHeaders, sessionRefusal, tabSessionId } from '../shared/api/tab-session'
import { answerParkedQuestion, dismissParkedQuestion } from '../shared/api/interaction'
import {
  emptyAssistant,
  flushGateReason,
  lastUserGroupStart,
  messagePayload,
  nextMessageId,
  snapshotAssistant,
  type ChatMessage,
  type InteractionEntry,
  type TurnState,
  type UserMessage,
} from '../shared/domain/chat-message'
import { phaseInFlight, type ChatPhase } from '../shared/domain/inference-state'
import {
  createReasoningBuffer,
  type FrameClock,
  type ReasoningBuffer,
} from '../shared/stream/reasoning-buffer'
import {
  createTurnWriter,
  estimateGeneratedTail,
  type EndpointWait,
  type TurnEffects,
  type TurnWriter,
} from '../shared/stream/turn-writer'
import { type ServerFrame } from '../shared/stream/frames'
import { readChatStream, type StreamOutcome } from '../shared/stream/reader'
import { freezeHubs, hubAllowlists, unlockHubs, type HubAllowlists } from './hubs'
import { useComposerStore } from './composer'
import { useAgentsStore } from './agents'
import { useWorkspaceStore } from './workspace'

export type { ChatPhase } from '../shared/domain/inference-state'
export type { FrameClock } from '../shared/stream/reasoning-buffer'
export type { EndpointWait } from '../shared/stream/turn-writer'
export {
  conversationMarkdown,
  emptyAssistant,
  flushGateReason,
  lastUserGroupStart,
  messagePayload,
  nextMessageId,
  type AssistantMessage,
  type ChatImage,
  type ChatMessage,
  type MessageBlock,
  type ToolCallEntry,
  type TurnState,
  type UserMessage,
} from '../shared/domain/chat-message'
export {
  endpointWaitLine,
  estimateGeneratedTail,
  estimateTokens,
  liveTokenRate,
} from '../shared/stream/turn-writer'

/** The session clock. Only `reset()` zeroes it. */
export interface SessionClock {
  startedAt: number
  spentMs: number
  /** The agent **this** turn was sent as, recorded when the request opened. */
  agentMode: string | null
}

export interface ChatSnapshot {
  messages: ChatMessage[]
  phase: ChatPhase
  /** The one error line above the composer. The server's sentence, verbatim. */
  error: string | null
  session: SessionClock
  /** The reasoning panel's Live View: on paints only what the box can hold. */
  liveView: boolean
  /** A pause is armed and its `pause_ack` has not landed. */
  pausePending: boolean
  /** The wait's status line, or null when no wait is in progress. */
  endpointWait: EndpointWait | null
  turn: TurnState | null
  /** A batch lot owns the conversation: the phase rests between two task turns. */
  lotActive: boolean
}

export interface SendOptions {
  /** The turns this turn opens on, in flush order. */
  userMessages: UserMessage[]
  /**
   * What is posted. Absent means the accumulated thread plus these turns, which
   * is the interactive shape; a batch task names its own instruction alone, so
   * task N+1 arrives with no trace of task N's transcript.
   */
  history?: unknown[]
  /** A lot's big picture, which rides on every task turn without being a bubble. */
  batchContext?: string | null
  /** The agent this turn runs as. Required: the server has no default. */
  agentMode: string
  /** An explicit folder, for a task whose lot started on another one. */
  workspace?: string
  /**
   * Who owns this turn. A lot's task turn is allowed while the lot holds the
   * conversation — that is how a lot runs at all — and is gated only on a reply
   * already streaming. The interactive flush is gated on both, because a lot owns
   * the composer between its tasks.
   */
  fromLot?: boolean
}

export interface ChatStore extends ChatSnapshot {
  /** Opens one turn. Answers whether it was started — a lot needs that flag. */
  send: (options: SendOptions) => Promise<boolean>
  /** One frame of the union, dispatched exhaustively. */
  applyFrame: (frame: ServerFrame) => void
  appendToken: (text: string) => void
  /** Publishes everything the coalescing buffers hold, now. */
  flush: () => void
  pause: () => Promise<void>
  stop: () => void
  /** Restart. The only thing that zeroes the meters and unlocks the hubs. */
  reset: (options?: { refetchHubs?: boolean }) => void
  /** The one function that empties `endpointWait`. */
  clearEndpointWait: () => void
  toggleLiveView: () => void
  /** The last unanswered group of user turns, or [] when the thread holds none. */
  lastUserGroup: () => UserMessage[]
  /** Drops that group, and everything after it, from the thread and returns it. */
  dropLastUserGroup: () => UserMessage[]
  /** The batch store's answer, mirrored here: it owns the conversation or it does not. */
  setLotActive: (active: boolean) => void
  /** The panel's click: this label is the parked turn's answer. */
  answerInteraction: (messageId: string, questionId: string, label: string) => Promise<void>
  /** The panel's **X**: none of the options, and the composer takes the keyboard. */
  dismissInteraction: (messageId: string, questionId: string) => Promise<void>
  /** The one busy rule: a control that locks mid-reply asks this, not `phase`. */
  busy: () => boolean
}

// -- the frame clock ---------------------------------------------------------

// Injectable so the coalescing is testable without a browser frame clock: what
// matters is *how many* transcript updates a burst of frames produced, not when a
// frame happened to fire.
let clock: FrameClock = {
  schedule: (run: () => void) => requestAnimationFrame(run),
  unschedule: (handle: number) => cancelAnimationFrame(handle),
}

export function setChatFrameClock(next: FrameClock): void {
  clock = next
}

// -- the turn in flight ------------------------------------------------------

// One reply streams at a time, so these belong to the turn rather than to a
// component. They hold what a frame cannot carry: the abort handle, and whether
// the user ended the turn (Stop discards the partial; a dropped connection keeps
// it, and Pause's local fallback keeps it too).
let controller: AbortController | null = null
let userStopped = false
let userPaused = false

// Streamed thinking, coalesced into the timeline once per frame, and the writer
// over the reply the turn opened.
let reasoningBuffer: ReasoningBuffer = createReasoningBuffer(clock)
let writer: TurnWriter | null = null

// The store holds the transcript, and it is only ever replaced, never mutated:
// the streaming reply lives in it as an immutable snapshot of the working copy the
// writer holds.
let frameScheduled = false

/**
 * The one publish: a new transcript array, and a new object for the streaming
 * reply. Every other entry keeps its identity, which is what a card's
 * subscription by id depends on.
 */
function publish(): void {
  const active = writer
  if (!active?.dirty) return
  active.acknowledge()
  const snapshot = snapshotAssistant(active.assistant)
  useChatStore.setState((state) => ({
    messages: state.messages.map((message) => (message.id === snapshot.id ? snapshot : message)),
  }))
}

function scheduleFlush(): void {
  if (frameScheduled) return
  frameScheduled = true
  clock.schedule(() => {
    frameScheduled = false
    reasoningBuffer.flush()
    publish()
  })
}

/**
 * Applies one frame: the writer mutates the working reply and says what the frame
 * asks about the turn, and this is the only place that answer reaches the store.
 */
function applyEffects(effects: TurnEffects): void {
  const patch: Partial<ChatSnapshot> = {}
  if (effects.phase) patch.phase = effects.phase
  if (effects.wait) patch.endpointWait = effects.wait
  // One field, emptied by one function: every arrival that means the endpoint
  // answered again and every terminal path asks for this, so the line cannot
  // outlive its wait and there is no second copy of that rule to forget.
  if (effects.waitOver) patch.endpointWait = null
  if (effects.error) patch.error = effects.error
  if (Object.keys(patch).length) useChatStore.setState(patch)
  if (effects.turn) {
    useChatStore.setState((state) =>
      state.turn ? { turn: { ...state.turn, ...effects.turn } } : {},
    )
  }
  if (effects.dropEmptyTurn) dropLiveTurn()
}

/** Takes the streaming reply out of the thread (an empty turn, or a discarded one). */
function dropLiveTurn(): void {
  const active = writer
  if (!active) return
  const id = active.assistant.id
  writer = null
  useChatStore.setState((state) => ({
    messages: state.messages.filter((message) => message.id !== id),
  }))
}

/**
 * Ends the turn: the local fallback for every ending that reached no terminal
 * frame — Stop's abort, a dropped connection, a stream closed between two waits.
 */
function finishTurn(): void {
  // Nothing may read a timeline still missing its last chunks: the payload of the
  // next send and a saved session both read these blocks, and neither waits for a
  // frame.
  reasoningBuffer.flush()
  const active = writer
  if (active) {
    // Stream ended without an exact usage report: exact cumulative tokens from the
    // last `usage` frame plus the ~4 chars/token heuristic on what streamed since,
    // flagged as estimated.
    if (!active.assistant.tokens) {
      const carried = active.assistant.usageTokens || 0
      const tail = estimateGeneratedTail(active.assistant)
      if (carried + tail > 0) {
        active.assistant.tokens = carried + tail
        active.assistant.tokensEstimated = true
      }
    }
    active.close()
    // Published while the reply is still the live one, so its final figures reach
    // the transcript. Then the turn is over: nothing more is written to it.
    publish()
  }
  writer = null

  const session = useChatStore.getState().session
  // Bank this turn's span: the app bar's clock reads the conversation's total time,
  // so an ended reply stops ticking without losing what it counted. Only reset()
  // zeroes it.
  //
  // The banked span **excludes the seconds this turn waited on a refused endpoint**
  // (`waited`, off the `done` frame): a wait is neither inference nor thinking, so
  // a provider outage must not read as session time. The turn's own span keeps them
  // and is shown beside the clock, which is why that separate figure exists.
  //
  // A turn that ended with no `done` frame (Stop, an abort, a dropped connection, a
  // `pause_ack`) banks its whole span with `waited` read as 0: the app cannot know
  // what such a turn waited, and inventing a figure would be worse.
  const waited = active?.assistant.waited ?? 0
  const banked =
    session.startedAt > 0 ? Math.max(Date.now() - session.startedAt - waited * 1000, 0) : 0
  useChatStore.setState({
    phase: 'idle',
    session: {
      startedAt: 0,
      spentMs: session.spentMs + banked,
      // The turn is over, so nothing is running on any agent: the bar's running
      // line goes blank, rather than keeping the last model's name.
      agentMode: null,
    },
    // A pause whose ack never arrives: the reply is over either way, so the button
    // must stop blinking. The per-message flag only drives a caption.
    pausePending: false,
    // The turn is over, so a wait's line cannot survive it either.
    endpointWait: null,
  })
}

// -- the turn, end to end ----------------------------------------------------

async function runTurn(options: SendOptions): Promise<void> {
  const { userMessages, batchContext = null, agentMode, workspace } = options
  userStopped = false
  // Fresh turn: a previous turn's pause must not survive into it (its fragment
  // already carries its own `paused` flag, which is per message).
  userPaused = false

  const working = emptyAssistant(nextMessageId())
  writer = createTurnWriter(working, reasoningBuffer, () => useChatStore.getState().phase)
  // The client never sends a system message: the server stays the only place one is
  // created. An interactive send posts the whole accumulated thread plus this turn's
  // own messages; a task turn names its own instruction instead.
  const thread = useChatStore.getState().messages
  const history =
    options.history ?? [...thread, ...userMessages].map((message) => messagePayload(message))
  // A flush carries the whole strip in one request, so every message goes in, in
  // order, before the reply's bubble. The thread holds the reply's published shape,
  // never the working copy.
  const startedAt = Date.now()
  useChatStore.setState({
    messages: [...thread, ...userMessages, snapshotAssistant(working)],
    error: null,
    phase: 'waiting',
    endpointWait: null,
    // `agentMode` is recorded when the request is **opened**, so a dropdown moved
    // mid-reply — or a lot running under its own pin — cannot make the bar name an
    // agent the stream is not answering as.
    session: { ...useChatStore.getState().session, startedAt, agentMode },
    turn: {
      id: working.id,
      startedAt,
      took: 0,
      ttft: 0,
      decode: 0,
      waited: 0,
      tokens: 0,
      tokensEstimated: false,
      contextTokens: 0,
      contextEstimated: false,
    },
  })

  controller = new AbortController()
  const allowlists: HubAllowlists = hubAllowlists()

  // `agentMode` is **required** in the body: without it the server answers 422
  // naming the field, not a turn that runs as some agent nobody chose.
  const payload: Record<string, unknown> = { messages: history, agentMode }
  // Conversation-scoped allowlists: only the toggles currently on may contribute
  // tools. Omitted when a snapshot failed to load, so chat keeps working with every
  // activated connector rather than silently disabling ones the user never got to
  // toggle.
  if (allowlists.mcpEnabled) payload.mcpEnabled = allowlists.mcpEnabled
  if (allowlists.lspEnabled) payload.lspEnabled = allowlists.lspEnabled
  // The lot's big picture: the server appends it to its own system message, so it
  // rides on every task turn without ever becoming a visible bubble — which is what
  // survives the per-task context reset.
  if (batchContext) payload.batchContext = batchContext
  // A lot's task turn is machine-written, so the server keeps its instruction out
  // of the composer's buffer. Absent for an interactive send.
  if (options.fromLot) payload.fromLot = true

  // The turn is **about a folder**: the field rides on the URL like every other
  // workspace-scoped request (a query parameter, never a body field), so the server
  // injects that folder's project instructions and roots that folder's tools.
  // `workspace` names an **explicit** folder rather than the tab's current one: a
  // lot's task passes its run's pin, so a tab that moves during the lot cannot
  // re-root the task still being executed.
  const root = workspace ?? useWorkspaceStore.getState().workspace
  const url = withWorkspace('/api/chat', root)

  const outcome: StreamOutcome = await readChatStream(
    { url, body: payload, signal: controller.signal },
    {
      // The request was accepted: the conversation has started, so the MCP and LSP
      // toggles freeze until Restart resets them (sticky by design —
      // edit-and-resend of the last message does not unlock them). A request the
      // server refused freezes nothing.
      onAccepted: freezeHubs,
      onFrame: (frame) => {
        const active = writer
        if (!active) return
        applyEffects(active.write(frame))
        // Answer text is coalesced onto the frame clock.
        scheduleFlush()
      },
    },
  )

  try {
    switch (outcome.kind) {
      case 'completed':
        // The turn closed on one of its terminal frames; nothing else to do here.
        break
      case 'refusal':
        // The server answered the request and refused it: one final error line, no
        // retry, and the empty bubble it opened goes back.
        useChatStore.setState({ error: outcome.sentence })
        if (writer && !writer.assistant.raw) dropLiveTurn()
        break
      case 'identity-refused':
        // An identity refusal is the seam's, and it was dropped there: the empty
        // bubble goes back and no line carries the sentence.
        if (writer && !writer.assistant.raw) dropLiveTurn()
        break
      case 'transport':
        // The browser's own link broke. Nothing is retried here.
        useChatStore.setState({
          error: tr('editor.notices.apiUnreachable', { error: String(outcome.error) }),
        })
        break
      case 'incomplete':
        // A body that ended with no terminal frame is an unfinished turn: the
        // partial stays, and it is never replayed.
        break
      case 'aborted': {
        // An explicit Stop discards the partial reply, tool badges included; the
        // user message stays so it can be edited and re-sent. Pause's local fallback
        // keeps the fragment, except when nothing was generated.
        const discard = (userStopped && !userPaused) || (userPaused && !writer?.assistant.raw)
        if (discard) dropLiveTurn()
        break
      }
    }
  } finally {
    finishTurn()
    controller = null
  }
}

// -- the panel's click -------------------------------------------------------

/**
 * Settles one question of a reply: the working copy first, so the next flush
 * publishes the state the click landed and not the one it replaced.
 *
 * Answers whether there was a live question to settle. One that is already
 * settled has nothing to answer, which is also what keeps a second click from
 * posting a second answer.
 */
function settleQuestion(
  messageId: string,
  questionId: string,
  patch: Partial<InteractionEntry>,
): boolean {
  const message = useChatStore.getState().messages.find((row) => row.id === messageId)
  if (message?.role !== 'assistant') return false
  const entry = message.interactions.find((row) => row.id === questionId)
  if (!entry || entry.state !== 'pending') return false

  const apply = (row: InteractionEntry): InteractionEntry =>
    row.id === questionId ? { ...row, ...patch } : row
  const live = writer?.assistant
  if (live && live.id === messageId) live.interactions = live.interactions.map(apply)
  useChatStore.setState((state) => ({
    messages: state.messages.map((row) =>
      row.id === messageId && row.role === 'assistant'
        ? { ...row, interactions: row.interactions.map(apply) }
        : row,
    ),
  }))
  return true
}

/** A refusal is the app's to log, never the panel's to explain: what the user
 * reads is the panel itself, already inert. */
function logRefusal(action: string, failure: unknown): void {
  console.warn(`Chat interaction ${action} was refused:`, failure)
}

// -- the pause request -------------------------------------------------------

// The stream belongs to `shared/stream/reader.ts`: exactly one module reads a
// response body (invariant 1). This builds the URL, which is where the workspace
// field is read from the workspace store.
async function pauseChatTurn(workspace: string): Promise<void> {
  // No body: the server keys its in-flight reply by the pair. The workspace
  // field and the session header together name **this tab's** reply.
  const session = await tabSessionId()
  if (!session) throw new Error(sessionRefusal())
  await apiSend(
    withWorkspace('/api/chat/pause', workspace),
    undefined,
    'POST',
    sessionHeaders(session),
  )
}

// -- the store ---------------------------------------------------------------

export const useChatStore = create<ChatStore>()((set, get) => ({
  messages: [],
  phase: 'idle',
  error: null,
  session: { startedAt: 0, spentMs: 0, agentMode: null },
  liveView: true,
  pausePending: false,
  endpointWait: null,
  turn: null,
  lotActive: false,

  // Opens one turn: the user turns it carries, then the reply's. A flush of several
  // messages is still **one** turn — one request, one agent, one clock span.
  //
  // Everything that can refuse runs first, and a refusal moves nothing: a busy
  // conversation must never eat a written brief. Validation is all-or-nothing for
  // the same reason the flush's is — the server rejects a request carrying a blank
  // user turn, which would discard every message that rode with it.
  send: async (options) => {
    // A lot's task turn is gated on the phase alone; an interactive flush also
    // yields to a lot that owns the conversation.
    if (options.fromLot ? phaseInFlight(get().phase) : get().busy()) return false
    const turns = options.userMessages ?? []
    if (!turns.length) return false
    for (const turn of turns) {
      if (flushGateReason(turn)) return false
    }
    // The turn addresses this tab's reply, so it waits for the mint. A tab whose
    // mint definitively failed has no id: refused here, visibly, rather than
    // posted unaddressed.
    if (!(await tabSessionId())) {
      set({ error: sessionRefusal() })
      return false
    }
    await runTurn(options)
    return true
  },

  applyFrame: (frame) => {
    // A frame outside a turn is nothing to apply: the transport only ever hands
    // frames to the store while `runTurn` holds the writer.
    const active = writer
    if (!active) return
    applyEffects(active.write(frame))
    // Answer text is coalesced onto the frame clock; a caller that wants the
    // transcript now asks for `flush()`.
    scheduleFlush()
  },

  appendToken: (text) => {
    get().applyFrame({ event: 'token', text })
  },

  flush: () => {
    reasoningBuffer.flush()
    publish()
  },

  // Non-destructive twin of stop(): the server closes the upstream stream at its
  // next message boundary and terminates the reply with `pause_ack`, which keeps the
  // partial turn in the conversation. One-way — the ack puts the app back to idle,
  // and the user's next Send is the only way back into inference.
  //
  // Like stop(), it ends a turn and leaves the staged strip alone: a staged message
  // is uncommitted input, not part of what is in flight.
  pause: async () => {
    // Blinking = waiting for the ack: not clickable, and nothing to pause once the
    // reply is over.
    if (get().phase === 'idle' || get().pausePending) return
    set({ pausePending: true })
    try {
      await pauseChatTurn(useWorkspaceStore.getState().workspace)
    } catch {
      // Endpoint unreachable: fall back to a local abort that keeps the fragment.
      // The abort ends the read, so finishTurn() clears the flag.
      userPaused = true
      // Flag the fragment here, since no `pause_ack` will: it gets the caption and
      // the payload note that tells the model this turn is unfinished.
      if (writer) {
        writer.assistant.paused = true
        publish()
      }
      controller?.abort()
    }
  },

  // Ends the turn in flight, and nothing else: what the user staged is not part of
  // that turn, so the strip keeps its rows, order and images. The abort reaches the
  // stream, never the composer's input state.
  stop: () => {
    userStopped = true
    controller?.abort()
  },

  reset: ({ refetchHubs = true } = {}) => {
    // Restart does not wait for the abort it starts to settle.
    controller?.abort()
    controller = null
    userPaused = false
    writer = null
    frameScheduled = false
    reasoningBuffer = createReasoningBuffer(clock)
    set({
      messages: [],
      // Restart ends the turn in flight, so the composer reopens at once: the
      // abort it started settles later, and nothing may read a phase that no
      // longer has a turn behind it.
      phase: 'idle',
      error: null,
      pausePending: false,
      // The abort above ends a turn that reached no terminal frame, so the wait's
      // status line needs the same sweep: Restart during a wait would otherwise
      // leave a stale line under a composer holding no turn.
      endpointWait: null,
      turn: null,
      // The conversation the meters described is gone, so they start over: the
      // **only** place the clock and the counters go back to blank. Batch mode's
      // between-task wipe reaches this too, and that is intended — a task's model
      // context is its own, so the next task must not open on its predecessor's
      // occupancy or speed.
      session: { startedAt: 0, spentMs: 0, agentMode: null },
    })
    // Restart wipes everything, so the composer's draft, its images and the strip
    // go with the conversation: a queue that outlived it would be the only survivor
    // of a thread nobody can see. Silent on purpose — Restart already means wipe.
    // Asked here rather than at the button, because every entry point to a new
    // conversation (Restart, a batch's between-task wipe) owes the same sweep.
    useComposerStore.getState().clear()
    // The notice explained a conversation that no longer exists.
    useAgentsStore.getState().clearNotice()
    // A new conversation unlocks the toggles against freshly fetched snapshots,
    // keeping the previous on/off choices. `refetchHubs: false` is batch mode's
    // between-task wipe: the allowlist must NOT be re-seeded, or a connector that
    // appeared mid-lot would silently join the remaining tasks' tool set.
    if (refetchHubs) unlockHubs()
  },

  clearEndpointWait: () => {
    set({ endpointWait: null })
  },

  // Owned here rather than by whichever component draws the control: the flag is
  // conversation state and the lock is this store's own busy rule, so it can never
  // be switched mid-reply from a second place.
  toggleLiveView: () => {
    if (get().busy()) return
    set((state) => ({ liveView: !state.liveView }))
  },

  // The pencil's gesture takes the whole unanswered group, not one message: a flush
  // opens a turn with several user turns in a row, and a partial reply the model
  // left after the last of them goes with it — the group is what is unanswered. The
  // turns themselves go to the composer's strip; this store only answers what the
  // thread loses.
  lastUserGroup: () => {
    const start = lastUserGroupStart(get().messages)
    if (start === -1) return []
    return get()
      .messages.slice(start)
      .filter((message) => message.role === 'user')
  },

  dropLastUserGroup: () => {
    if (get().busy()) return []
    const start = lastUserGroupStart(get().messages)
    if (start === -1) return []
    const group = get()
      .messages.slice(start)
      .filter((message) => message.role === 'user')
    writer = null
    set({ messages: get().messages.slice(0, start), error: null })
    return group
  },

  // The panel's two gestures. Both flip the entry the moment the click lands, so
  // the panel is locked before the request is even out, and neither ever touches
  // `phase`: the turn leaves `awaiting_user` when the frame arrives, which is the
  // server's doing and not the click's.
  answerInteraction: async (messageId, questionId, label) => {
    if (!settleQuestion(messageId, questionId, { state: 'answered', answer: label })) return
    try {
      await answerParkedQuestion(useWorkspaceStore.getState().workspace, questionId, label)
    } catch (failure) {
      logRefusal('answer', failure)
    }
  },

  // A dismissal is not a pause: nothing is armed, no request ends the turn and
  // nothing stops it — the agent wraps up on its own terms while the user types.
  dismissInteraction: async (messageId, questionId) => {
    if (!settleQuestion(messageId, questionId, { state: 'dismissed' })) return
    useComposerStore.getState().requestDraftFocus()
    try {
      await dismissParkedQuestion(useWorkspaceStore.getState().workspace, questionId)
    } catch (failure) {
      logRefusal('dismissal', failure)
    }
  },

  // The batch store owns the lot; it writes this flag because what it answers is
  // whether **this conversation** is spoken for. It replaces the injected busy guard
  // the old composable needed to stay acyclic: a store slice needs no registry, and
  // the batch store reads `turn`/`phase` out of this slice anyway.
  setLotActive: (lotActive) => set({ lotActive }),

  // The same busy rule the guards here use: a control that locks while a reply
  // streams reads this rather than watching `phase`, so the two cannot disagree. A
  // running batch is the one caller-owned reason the phase is momentarily 'idle'
  // between two task turns.
  busy: () => phaseInFlight(get().phase) || get().lotActive,
}))
