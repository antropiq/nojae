import { describe, expect, it } from 'vitest'

import { TOOL_LINE_MARKER } from '../src/shared/render/markdown'
import { messageClipboardText } from '../src/shared/domain/message-clipboard'

// ---------------------------------------------------------------------------
// The text a reply's copy chip puts on the clipboard.
//
// The rule is a removal, not a rewrite: a tool-loop reply carries the
// rendering-only line marker in its raw text so each post-tool round starts on
// its own line, and that marker must never reach the clipboard. Everything else
// is verbatim — no trimming, no re-flowing.
// ---------------------------------------------------------------------------

function assistant(raw: string) {
  return { role: 'assistant', raw, streaming: false }
}

describe('messageClipboardText: the text a reply copies as', () => {
  it('is the reply verbatim', () => {
    expect(messageClipboardText(assistant('hello **there**'))).toBe('hello **there**')
  })

  it('drops the tool-line sentinel the raw text carries for rendering', () => {
    const raw = `first round${TOOL_LINE_MARKER}second round`
    expect(messageClipboardText(assistant(raw))).toBe('first roundsecond round')
  })

  it('is empty for a message with nothing in it', () => {
    expect(messageClipboardText(assistant(''))).toBe('')
    expect(messageClipboardText(undefined)).toBe('')
  })
})
