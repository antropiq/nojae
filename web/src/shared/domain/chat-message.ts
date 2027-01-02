// The conversation's message shape, and the pure rules that read it.
//
// The transcript is the app's hot path, so its shape lives apart from the store
// that writes it: these are the functions a card, a meter or a payload builder
// asks about a message, with no state of their own and no rendering. The store
// owns *when* a message changes; this module owns *what it means*.
//
// Two of these rules are the ones a rewrite is most likely to re-derive wrongly,
// and both came off the backend's own comments:
//
// * `took` is the turn's whole span and **includes** the waits on a refused
//   endpoint; `waited` is the part that was waiting. Neither is obtained by
//   subtracting the other.
// * `contextTokens` is the occupancy of the **final** round, never a sum, which
//   is what makes it comparable against the endpoint's context window.

import { tr } from '../i18n'
import { TOOL_LINE_MARKER, neutralizeControlTokenRuns } from '../render/markdown'

/** An image attached to a user turn, as the composer holds it. */
export interface ChatImage {
  dataUrl: string
  name: string
  size: number
}

/** One MCP/LSP call of a turn, and how it ended. */
export interface ToolCallEntry {
  id: string
  tool: string
  server: string
  /** The server's preview of the arguments — cut, which is all the badge shows. */
  preview: string
  /** The whole arguments, so a copy is never the cut preview. */
  args?: string
  /** The model wrote the call as text instead of submitting it. */
  bad: boolean
  state: 'running' | 'ok' | 'error'
  resultPreview?: string
  /** The whole result text, `resultPreview` being its cut. */
  result?: string
}

/**
 * A question the reply asked, drawn in the reply's own card.
 *
 * Not a `MessageBlock`: the left column's timeline keeps the ordinary tool badge,
 * and the question belongs to the card. `pending` is the only clickable state;
 * `record` is what one that outlived its stream becomes.
 */
export interface InteractionEntry {
  id: string
  question: string
  options: string[]
  state: 'pending' | 'answered' | 'dismissed' | 'record'
  /** The label the user chose, verbatim. */
  answer?: string
  /**
   * Where the panel is drawn: an index into the reply's own text, taken when the
   * question frame landed and never recomputed. Absent means after the whole text,
   * which is what a reply saved before this field holds.
   */
  position?: number
}

/** One thing a reply's card draws, in order: a slice of its text, or a question. */
export type ReplyFlowPiece =
  { kind: 'text'; text: string } | { kind: 'panel'; entry: InteractionEntry }

/** The panel timeline: one flow of streamed thinking, or one tool badge. */
export type MessageBlock =
  { kind: 'reasoning'; text: string } | { kind: 'tool'; tool: ToolCallEntry }

interface MessageBase {
  /** Stable through every flush: this is what a card subscribes by. */
  id: string
  raw: string
  streaming: boolean
  images: ChatImage[]
}

export interface UserMessage extends MessageBase {
  role: 'user'
}

export interface AssistantMessage extends MessageBase {
  role: 'assistant'
  tools: ToolCallEntry[]
  blocks: MessageBlock[]
  /** The questions this reply asked, in the order the calls happened. */
  interactions: InteractionEntry[]
  /** True between a tool result and the next round's first answer token. */
  pendingStreamQuote: boolean
  tokens: number
  took: number
  ttft: number
  decode: number
  /** Seconds this turn waited on a refused endpoint, over every round. */
  waited: number
  tokensEstimated: boolean
  /** Occupancy of the FINAL round — never a sum across rounds. */
  contextTokens: number
  contextEstimated: boolean
  /** The server ended the stream before the reply was finished. */
  truncated: boolean
  /** The endpoint refused the round: the prompt exceeded its context window. */
  contextOverflow: boolean
  /** The user interrupted this turn, so its fragment is deliberate. */
  paused: boolean
  // Client-side generation timing: the live tok/s badge's basis until an exact
  // figure arrives.
  generatedSeconds: number
  windowStartAt: number
  lastTokenAt: number
  mcpIteration: number
  mcpMax: number
  usageTokens: number
  usageDecode: number
  reasoningChars: number
  usageGeneratedChars: number
  usageGeneratedSeconds: number
}

export type ChatMessage = UserMessage | AssistantMessage

/** The turn's own figures, kept beside the transcript so a card can caption it. */
export interface TurnState {
  id: string
  startedAt: number
  took: number
  ttft: number
  decode: number
  waited: number
  tokens: number
  tokensEstimated: boolean
  contextTokens: number
  contextEstimated: boolean
}

// Only increases, so two live rows cannot share a name. A position stops being a
// handle as soon as a row can be dropped, and a card's subscription is its id.
let messageSeq = 0

export function nextMessageId(): string {
  messageSeq += 1
  return `msg-${messageSeq}`
}

/** A reply the turn has just opened: every figure zeroed, nothing streamed yet. */
export function emptyAssistant(id: string): AssistantMessage {
  return {
    id,
    role: 'assistant',
    raw: '',
    streaming: true,
    images: [],
    tools: [],
    blocks: [],
    interactions: [],
    pendingStreamQuote: false,
    tokens: 0,
    took: 0,
    ttft: 0,
    decode: 0,
    waited: 0,
    tokensEstimated: false,
    contextTokens: 0,
    contextEstimated: false,
    truncated: false,
    contextOverflow: false,
    paused: false,
    generatedSeconds: 0,
    windowStartAt: 0,
    lastTokenAt: 0,
    mcpIteration: 0,
    mcpMax: 0,
    usageTokens: 0,
    usageDecode: 0,
    reasoningChars: 0,
    usageGeneratedChars: 0,
    usageGeneratedSeconds: 0,
  }
}

/**
 * The published shape of a working copy: copied deeply enough that the store's
 * transcript stays immutable while a working copy keeps being written to.
 */
export function snapshotAssistant(message: AssistantMessage): AssistantMessage {
  return {
    ...message,
    tools: message.tools.map((tool) => ({ ...tool })),
    blocks: message.blocks.map((block) =>
      block.kind === 'reasoning' ? { ...block } : { kind: 'tool', tool: { ...block.tool } },
    ),
    interactions: message.interactions.map((entry) => ({ ...entry })),
  }
}

/**
 * Characters this reply generated that the client can see: answer text (minus its
 * rendering-only tool-line sentinels) plus streamed thinking. Only the server's
 * exact `usage` figures account for a tool round's own tokens.
 */
export function generatedChars(message: AssistantMessage): number {
  const answer = (message.raw ?? '').split(TOOL_LINE_MARKER).join('').length
  return answer + (message.reasoningChars ?? 0)
}

/**
 * Seconds of generation measured client-side: every closed window plus the open
 * one, ended at the last chunk seen, so an idle gap never inflates the rate.
 */
export function measuredSeconds(message: AssistantMessage): number {
  const open = message.windowStartAt
    ? Math.max((message.lastTokenAt || 0) - message.windowStartAt, 0) / 1000
    : 0
  return (message.generatedSeconds || 0) + open
}

/**
 * OpenAI content shape for one message: a plain string when text-only,
 * multimodal parts once an image is attached (image-only ones omit the text part).
 *
 * The rendering-only tool-line sentinel never reaches the model. A turn the user
 * interrupted gets its note here, at payload-build time, so the bubble the user
 * reads stays clean. The same serializer writes saved sessions, so a loaded
 * fragment keeps the note — but not the `paused` flag and its caption.
 */
export function messagePayload(message: {
  role: string
  raw: string
  images?: ChatImage[]
  paused?: boolean
}): { role: string; content: unknown } {
  const images = message.images ?? []
  let raw = message.raw.split(TOOL_LINE_MARKER).join('')
  if (message.paused) raw += '\n\n[interrupted by the user]'
  if (!images.length) return { role: message.role, content: raw }
  const parts: unknown[] = []
  if (raw.trim()) parts.push({ type: 'text', text: raw })
  for (const image of images) {
    parts.push({ type: 'image_url', image_url: { url: image.dataUrl } })
  }
  return { role: message.role, content: parts }
}

/**
 * The order a reply's card draws in: a slice of its text, a question panel, the
 * text that followed the answer, the next panel — one flow instead of all the text
 * and then all the questions.
 *
 * A position is an index into the exact text it is handed, so the caller decides
 * which string that is and nothing is converted here. A question the user dismissed
 * leaves no piece behind; one that carries no position keeps today's place, after
 * the text.
 */
export function replyFlow(text: string, entries: readonly InteractionEntry[]): ReplyFlowPiece[] {
  const pieces: ReplyFlowPiece[] = []
  const unplaced: InteractionEntry[] = []
  let cursor = 0
  for (const entry of entries) {
    if (entry.state === 'dismissed') continue
    const at = entry.position
    if (at === undefined) {
      unplaced.push(entry)
      continue
    }
    // Judged against the text and against the pieces already drawn, so a position
    // outside it or running backwards can never cut a piece twice.
    const cut = Math.min(Math.max(at, cursor), text.length)
    if (cut > cursor) {
      pieces.push({ kind: 'text', text: text.slice(cursor, cut) })
      cursor = cut
    }
    pieces.push({ kind: 'panel', entry })
  }
  if (cursor < text.length) pieces.push({ kind: 'text', text: text.slice(cursor) })
  for (const entry of unplaced) pieces.push({ kind: 'panel', entry })
  return pieces
}

/**
 * The thread as markdown — what the composer's whole-conversation copy gives.
 *
 * A flushed group shows as consecutive user sections in flush order, which is the
 * honest rendering of what was sent. Nothing that is not in the thread appears.
 */
export function conversationMarkdown(
  messages: readonly { role: string; raw: string; images?: ChatImage[] }[],
): string {
  return messages
    .map((message) => {
      const parts: string[] = []
      if (message.raw.trim()) parts.push(message.raw)
      for (const image of message.images ?? []) parts.push(`*[image: ${image.name}]*`)
      return parts.length ? `## ${message.role}\n\n${parts.join('\n\n')}` : null
    })
    .filter((section): section is string => section !== null)
    .join('\n\n')
}

/**
 * The last unanswered group of user turns: the maximal run of consecutive user
 * messages ending at the last one, found by adjacency alone — nothing is written
 * into the thread to mark where a flush's run ended. Returns the index of the
 * group's **first** message, or -1 when the thread holds no user turn.
 *
 * A flush opens one turn carrying several user messages in a row, so the group is
 * what "my last message" means; and after a reply the model left unfinished, the
 * run still holds every user turn that reply has not answered.
 */
export function lastUserGroupStart(messages: readonly { role: string }[]): number {
  let end = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') {
      end = i
      break
    }
  }
  if (end === -1) return -1
  let start = end
  while (start > 0 && messages[start - 1]?.role === 'user') start -= 1
  return start
}

/**
 * Whether one user turn would be refused by the server: a sentence naming why, or
 * null when it would be accepted.
 *
 * A blank user turn is refused as a whole *request*, which for a flush would
 * discard every message riding with it — so each one is judged before the send. It
 * judges the text as the server will see it: the incoming door strips chat-template
 * control-token runs, so a message that looks non-empty in the strip can arrive
 * empty. It asks the markdown module's stripper rather than keeping a second copy
 * of that rule.
 */
export function flushGateReason(
  message: { raw?: string; images?: ChatImage[] } | undefined,
): string | null {
  if ((message?.images ?? []).length) return null
  if (neutralizeControlTokenRuns(message?.raw ?? '').trim()) return null
  return tr('workbench.composer.emptyMessage')
}

/** "a", "a and b", "a, b and c" — so a sentence naming refused rows reads as prose.
 * The join word is the active catalogue's, so the sentence reads as prose in the
 * interface's language. */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} ${tr('shared.and')} ${names[names.length - 1]}`
}
