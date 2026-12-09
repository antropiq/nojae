// The chat request body's contract, and the one rule an attached image is held
// to.
//
// The backend declares no `response_model`, but it **does** declare its request
// bodies, and `ChatImageUrl` is the one of them the browser has to answer about
// before it sends: an image the server would refuse has to be refused while the
// user is still attaching it, not after a round trip. So the rule below is a
// mirror of that validator — the mime list, the base64 alphabet and the decoded
// byte cap — and it is spelled **here and nowhere else**: the composer's attach
// check and the send path's payload both read this module (invariant 10).
//
// The mirror is asserted by a test, which names the backend file it is checked
// against. Nothing in this tree restates the mime list or the cap.

import { z } from 'zod'

import { tr } from '../../i18n'

/** Decoded bytes one attached image may hold. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** How many images one turn may carry, over every staged message plus the draft. */
export const MAX_FLUSH_IMAGES = 6

// The data-URL shape the backend matches: the four mimes, then a base64 run.
const CHAT_IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/

/** The mimes an attached image may carry, in the order the file picker offers them. */
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** The `<input accept>` the picker is given, derived from the mime list above. */
export const IMAGE_ACCEPT = IMAGE_MIME_TYPES.join(',')

/**
 * A base64 run the server's decoder accepts: the alphabet, and a length that
 * decodes. Padding is optional in the shape the server matches, so a run of the
 * wrong length is refused by the decode rather than by the pattern — and the
 * browser refuses it here, at the same moment.
 */
export function isStrictBase64(run: string): boolean {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(run)) return false
  if (run.length % 4 !== 0) return false
  return run.indexOf('=') === -1 || run.endsWith('==') || run.endsWith('=')
}

/**
 * Decoded bytes of a base64 run, without decoding it.
 *
 * A base64 character carries six bits and each `=` stands for a byte that was
 * not there, which is the same count the server measures with a real decode.
 */
export function base64DecodedBytes(run: string): number {
  const padding = run.endsWith('==') ? 2 : run.endsWith('=') ? 1 : 0
  return (run.length * 3) / 4 - padding
}

/** The base64 run of a data URL that has the shape, or null when it has none. */
export function imageDataUrlPayload(url: string): string | null {
  const match = CHAT_IMAGE_DATA_URL.exec(url)
  return match ? (match[2] ?? null) : null
}

/**
 * One image's data URL, as the backend will read it.
 *
 * Three answers, in the order the user can act on them: the shape (a data URL
 * of one of the four mimes), the payload (it decodes as base64 at all), and the
 * size — the **decoded** bytes, not the base64 run, which is ~33 % larger.
 */
export const chatImageDataUrl = z.string().superRefine((url, issue) => {
  const payload = imageDataUrlPayload(url)
  if (payload === null) {
    issue.addIssue({
      code: 'custom',
      message: 'an image must be a base64 data URL (data:image/png|jpeg|webp|gif;base64,…)',
    })
    return
  }
  if (!isStrictBase64(payload)) {
    issue.addIssue({ code: 'custom', message: 'image data is not valid base64' })
    return
  }
  const bytes = base64DecodedBytes(payload)
  if (bytes > MAX_IMAGE_BYTES) {
    issue.addIssue({
      code: 'custom',
      message: `image is too large (${bytes} bytes, max ${MAX_IMAGE_BYTES})`,
    })
  }
})

/** The `image_url` part of one multimodal content part. */
export const chatImageUrl = z.object({ url: chatImageDataUrl })

/** One OpenAI-style content part: text, or an image. */
export const chatContentPart = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('image_url'), image_url: chatImageUrl }),
])

/** One turn of the posted history: the role, and text or parts. */
export const chatMessage = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.union([z.string(), z.array(chatContentPart)]),
})

/**
 * `POST /api/chat`'s body.
 *
 * `agentMode` is **required and non-empty**: the server has no default agent, so
 * a body without it is the 422 naming the field rather than a turn that runs as
 * some agent nobody chose. The composer therefore refuses the send rather than
 * letting the request go.
 */
export const chatRequestBody = z.object({
  messages: z.array(chatMessage).min(1),
  agentMode: z.string().refine((value) => value.trim() !== '', {
    message: 'agentMode is required: nojae has no default agent to fall back to',
  }),
  mcpEnabled: z.array(z.string()).optional(),
  lspEnabled: z.array(z.string()).optional(),
  batchContext: z.string().nullable().optional(),
})

export type ChatRequestBody = z.infer<typeof chatRequestBody>
export type ChatContentPart = z.infer<typeof chatContentPart>

/** A byte count as the composer says it. */
export function humanFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/**
 * Why a picked file cannot be attached, in the user's words, or null when it
 * can.
 *
 * The file's own declared type and byte size are judged **before** it is read,
 * so an oversized image is refused without spending the read on it. The decoded
 * data URL is then held to the schema above.
 */
export function attachRefusal(file: { type: string; size: number }): string | null {
  if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    return tr('workbench.composer.unsupportedImageType', {
      type: file.type || tr('workbench.composer.selectedFile'),
    })
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return tr('workbench.composer.imageTooLarge', {
      size: humanFileSize(file.size),
      max: humanFileSize(MAX_IMAGE_BYTES),
    })
  }
  return null
}

/** A data URL the backend would accept, or the sentence naming why it is not one. */
export function dataUrlRefusal(dataUrl: string): string | null {
  const payload = imageDataUrlPayload(dataUrl)
  if (payload === null) return tr('workbench.composer.notImageDataUrl')
  if (!isStrictBase64(payload)) return tr('workbench.composer.notBase64')
  const bytes = base64DecodedBytes(payload)
  if (bytes > MAX_IMAGE_BYTES) {
    return tr('workbench.composer.imageOverBytes', { bytes, max: MAX_IMAGE_BYTES })
  }
  return null
}
