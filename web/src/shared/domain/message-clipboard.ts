// What one reply's copy chip puts on the clipboard.
//
// The rule is a *removal*: a tool-loop reply carries the rendering-only line
// marker in its raw text so each post-tool round starts on its own line with its
// own icon, and that marker must never reach the clipboard (nor the model, nor a
// saved session — `messagePayload` in `chat-message.ts` strips the same runs).
// The copy is otherwise verbatim: no trimming, no re-flowing, no markdown
// rewriting. What the model wrote is what the user gets.

import { TOOL_LINE_MARKER } from '../render/markdown'

export function messageClipboardText(message: { raw: string } | undefined): string {
  if (!message) return ''
  return (message.raw ?? '').split(TOOL_LINE_MARKER).join('')
}
