// Save / load a chat session as a JSON file (frontend only).
//
// The file is a thin envelope around the OpenAI user/assistant message list — the
// shape the chat route accepts — so continuing a loaded conversation is free:
// every send already re-posts the thread through `messagePayload()`. Images keep
// their standard `image_url` parts, so the base64 data URL round-trips.
//
// Tool-loop turns and the per-turn badges are never written: the browser holds
// only preview-capped tool summaries, so writing them back would be fabrication,
// and the system prompt is rebuilt server-side per send.
//
// Each image part carries one nojae-only extra key, `name`, needed for the
// restored thumbnail: the backend's content-part model ignores unknown keys, so
// it is dropped on the way to the model.
//
// The one extra field an assistant turn may carry is `reasoning` — that reply's
// streamed thinking flows, one entry per reasoning block of the panel timeline.
// It lives beside `content`, never inside it: thinking is not conversation text,
// and putting it in `content` would change what the model sees on the next send.
// Panel render state only — the payload builder reads `raw`/`images` alone, so a
// restored flow can never reach the model.

import { z } from 'zod'

import {
  base64DecodedBytes,
  humanFileSize,
  imageDataUrlPayload,
  isStrictBase64,
  MAX_IMAGE_BYTES,
} from '../../../shared/api/schema/chat'
import {
  messagePayload,
  type AssistantMessage,
  type ChatImage,
  type ChatMessage,
} from '../../../shared/domain/chat-message'

export const SESSION_FILE_FORMAT = 'nojae-chat-session'
// v2 added the optional per-assistant-turn `reasoning` list, v3 started saving the
// attached images instead of stripping them, v4 records the conversation's agent
// in the envelope. Older files simply carry no image parts and no `agentMode`, so
// the loader needs no version branch either way.
export const SESSION_FILE_VERSION = 4
// Stands in for a loaded image part whose data URL is unusable (a hand-edited or
// truncated file), so an image-only turn keeps a non-empty content — an empty one
// would fail the next send.
export const SESSION_IMAGE_PLACEHOLDER = '[image from the saved session could not be restored]'
// Refuse an oversized file before even reading it, so a stray blob cannot freeze
// the tab inside JSON.parse. Kept well above what a *valid* session can hold — an
// image is capped at MAX_IMAGE_BYTES decoded, i.e. ~13.4 MB of base64, and every
// per-turn image lives in this one file — so the guard stays a guard against junk,
// not against real saved images. An image that is itself too large is reported per
// turn by `parseSessionFile` instead.
export const MAX_SESSION_FILE_BYTES = 64 * 1024 * 1024

/** One turn of a loaded file, in the shape the store rebuilds from it. */
export interface LoadedTurn {
  role: 'user' | 'assistant'
  content: string
  images: ChatImage[]
  reasoning: string[]
}

export interface LoadedSession {
  messages: LoadedTurn[]
  agentMode: string | null
}

interface SessionImagePart {
  type: 'image_url'
  image_url: { url: string }
  name?: string
}

export interface SessionFileMessage {
  role: string
  content: string | unknown[]
  reasoning?: string[]
}

export interface SessionFile {
  format: string
  version: number
  agentMode?: string
  messages: SessionFileMessage[]
}

// -- the write ---------------------------------------------------------------

/** The thinking flows of one reply, in panel order: one entry per reasoning block. */
function reasoningFlows(message: AssistantMessage): string[] {
  return message.blocks
    .filter((block) => block.kind === 'reasoning')
    .map((block) => block.text ?? '')
    .filter((text) => text.trim())
}

/**
 * The thread as a session file. Each turn goes through the very serializer a live
 * send uses, so the file holds exactly what the model was shown; each image part
 * then gets its file `name`, which the backend drops on its way to the model.
 *
 * `agentMode` is the one piece of *conversation* state the envelope carries: the
 * agent is not a message and never belongs in the list, but a saved thread was
 * written by one persona, and re-opening it in another would change what its next
 * turn means. Omitted when the list is not loaded, and the loader then leaves the
 * tab's own choice alone.
 */
export function conversationJson(
  messages: readonly ChatMessage[],
  agentMode: string | null,
): SessionFile {
  const items: SessionFileMessage[] = []
  for (const message of messages) {
    const payload = messagePayload(message)
    // The payload builder answers `content` as a string or a part list; the list
    // half is what the file keeps verbatim.
    const parts: unknown[] =
      typeof payload.content === 'string' ? [] : (payload.content as unknown[])
    const imageParts = parts.filter(
      (part): part is SessionImagePart =>
        typeof part === 'object' &&
        part !== null &&
        (part as { type?: string }).type === 'image_url',
    )
    const hasText =
      typeof payload.content === 'string'
        ? payload.content.trim().length > 0
        : parts.some(
            (part) =>
              typeof part === 'object' &&
              part !== null &&
              (part as { type?: string }).type === 'text' &&
              Boolean(((part as { text?: string }).text ?? '').trim()),
          )
    // A turn with neither text nor an image carries nothing worth restoring.
    if (!hasText && imageParts.length === 0) continue

    const images = message.images ?? []
    imageParts.forEach((part, index) => {
      const image = images[index]
      if (image) part.name = image.name || 'image'
    })
    const item: SessionFileMessage = {
      role: message.role,
      content: typeof payload.content === 'string' ? payload.content : parts,
    }
    if (message.role === 'assistant') {
      // Omitted entirely when the reply streamed no thinking, so files stay small.
      const flows = reasoningFlows(message)
      if (flows.length) item.reasoning = flows
    }
    items.push(item)
  }
  // No `stats` block on purpose: tok/s and ctx badges are client-only render state.
  return {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    ...(agentMode ? { agentMode } : {}),
    messages: items,
  }
}

/** The file's name, stamped to the minute: the browser's Save-As lets it be renamed. */
export function sessionFileName(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  return `chat-session-${stamp}.json`
}

// -- the read ----------------------------------------------------------------

const loadedImagePart = z.object({
  type: z.literal('image_url'),
  image_url: z.object({ url: z.string() }),
  name: z.string().optional(),
})

/**
 * One loaded image part as the client holds it, or null when its data URL is
 * unusable: the caller inserts the placeholder text instead, so the turn stays
 * postable. A well-formed but oversized image fails loudly instead — the backend
 * would reject the very same payload on the next send, a far more confusing place
 * to hit the error.
 */
function normalizeLoadedImage(part: unknown, index: number): ChatImage | null {
  const parsed = loadedImagePart.safeParse(part)
  if (!parsed.success) return null
  const url = parsed.data.image_url.url
  const run = imageDataUrlPayload(url)
  if (run === null) return null
  if (!isStrictBase64(run)) return null
  const bytes = base64DecodedBytes(run)
  if (bytes > MAX_IMAGE_BYTES) {
    throw new Error(
      `Message ${index + 1} carries a ${humanFileSize(bytes)} image (max ${humanFileSize(MAX_IMAGE_BYTES)}).`,
    )
  }
  const name = parsed.data.name?.trim() || 'image'
  return { dataUrl: url, name, size: bytes }
}

/** One turn's content, split as the client keeps it: text parts joined into `raw`. */
function normalizeLoadedContent(
  content: unknown,
  role: 'user' | 'assistant',
  index: number,
): { text: string; images: ChatImage[] } {
  if (typeof content === 'string') return { text: content, images: [] }
  if (!Array.isArray(content)) return { text: '', images: [] }
  const texts: string[] = []
  const images: ChatImage[] = []
  for (const part of content) {
    if (
      typeof part === 'object' &&
      part !== null &&
      (part as { type?: string }).type === 'image_url'
    ) {
      const image = normalizeLoadedImage(part, index)
      // Image parts are only ever restored onto user turns — the backend rejects
      // multimodal assistant content — so a hand-written file gets the placeholder
      // there.
      if (!image || role === 'assistant') texts.push(SESSION_IMAGE_PLACEHOLDER)
      else images.push(image)
    } else if (typeof part === 'object' && part !== null) {
      const text = (part as { text?: unknown }).text
      if (typeof text === 'string') texts.push(text)
    }
  }
  return { text: texts.join('\n'), images }
}

/**
 * The optional per-assistant-turn thinking flows of a loaded turn: a list of
 * strings, a lone string accepted too for hand-written files. Returns [] when the
 * key is absent or empty and throws when it holds anything else, so a malformed
 * file fails loudly instead of restoring half a timeline.
 */
function normalizeLoadedReasoning(reasoning: unknown, index: number): string[] {
  if (reasoning === undefined || reasoning === null) return []
  const flows = typeof reasoning === 'string' ? [reasoning] : reasoning
  if (!Array.isArray(flows)) {
    throw new Error(
      `Message ${index + 1} has a "reasoning" field that is neither a string nor a list of strings.`,
    )
  }
  const texts: string[] = []
  for (const flow of flows) {
    if (typeof flow !== 'string') {
      throw new Error(`Message ${index + 1} has a "reasoning" entry that is not a string.`)
    }
    if (flow.trim()) texts.push(flow)
  }
  return texts
}

/**
 * Validates a session file's text and returns its turns. Throws with a precise
 * message: silently dropping a system/tool turn would change the conversation's
 * meaning, so an invalid file must fail loudly. Unknown extra keys are ignored,
 * and a bare `[{role, content}, ...]` array is accepted for hand-written files.
 */
export function parseSessionFile(text: string): LoadedSession {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Not a valid JSON file.')
  }

  let items: unknown[]
  let agentMode: string | null = null
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (parsed && typeof parsed === 'object') {
    const envelope = parsed as { format?: unknown; messages?: unknown; agentMode?: unknown }
    if (envelope.format && envelope.format !== SESSION_FILE_FORMAT) {
      throw new Error(
        `Unknown session format "${String(envelope.format)}" (expected "${SESSION_FILE_FORMAT}").`,
      )
    }
    if (!Array.isArray(envelope.messages)) {
      throw new Error('Not a chat session file: no "messages" list found.')
    }
    items = envelope.messages
    // An agent id of the wrong shape is tolerated rather than fatal: the rule that
    // judges it ("is this an agent the *current* install offers?") belongs to the
    // agent slice, where a file with no key keeps the tab's choice.
    if (typeof envelope.agentMode === 'string' && envelope.agentMode.trim()) {
      agentMode = envelope.agentMode.trim()
    }
  } else {
    throw new Error('Not a chat session file: expected a JSON object or array.')
  }

  const messages: LoadedTurn[] = []
  for (const [index, item] of items.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Message ${index + 1} is not an object.`)
    }
    const turn = item as {
      role?: unknown
      content?: unknown
      reasoning?: unknown
      tool_calls?: unknown
    }
    if (turn.tool_calls) {
      throw new Error(
        `Message ${index + 1} carries tool_calls: saved sessions store conversation text only.`,
      )
    }
    if (turn.role !== 'user' && turn.role !== 'assistant') {
      throw new Error(
        `Message ${index + 1} has role ${JSON.stringify(turn.role ?? '')}: only "user" and "assistant" turns can be loaded.`,
      )
    }
    const role = turn.role
    const { text: content, images } = normalizeLoadedContent(turn.content, role, index)
    // A turn is usable when it has text or a restorable image.
    if (!content.trim() && images.length === 0) continue
    // A user turn never carries thinking: the key is ignored there.
    const reasoning = role === 'assistant' ? normalizeLoadedReasoning(turn.reasoning, index) : []
    messages.push({ role, content, images, reasoning })
  }
  if (!messages.length) throw new Error('Session file holds no usable message.')
  return { messages, agentMode }
}
