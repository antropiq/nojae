import { describe, expect, it } from 'vitest'

import type { InteractionEntry, ReplyFlowPiece } from '../src/shared/domain/chat-message'
import { replyFlow } from '../src/shared/domain/chat-message'
import { TOOL_LINE_MARKER } from '../src/shared/render/markdown'

// ---------------------------------------------------------------------------
// Where a question sits inside its reply's text, decided on plain objects.
//
// A reply is one flow: text, panel, the text the round wrote after the answer, the
// next panel. A position is an index into the very string it is drawn against, so
// these cases hand the rule a literal string and read the pieces back.
// ---------------------------------------------------------------------------

/** One question of a reply, with or without a place in its text. */
function entry(
  id: string,
  position: number | undefined,
  state: InteractionEntry['state'] = 'pending',
): InteractionEntry {
  return {
    id,
    question: 'Which file should I refactor first?',
    options: ['the parser', 'the renderer'],
    state,
    ...(position === undefined ? {} : { position }),
  }
}

const BEFORE = 'Let me look at the parser.'
const BETWEEN = 'The parser is the older of the two.'
const AFTER = 'So I will start with the parser.'

function pieceText(pieces: ReplyFlowPiece[]): string[] {
  return pieces.filter((piece) => piece.kind === 'text').map((piece) => piece.text)
}

function panelIds(pieces: ReplyFlowPiece[]): string[] {
  return pieces.filter((piece) => piece.kind === 'panel').map((piece) => piece.entry.id)
}

describe('a reply answers as one flow', () => {
  it('alternates the text around two questions', () => {
    const text = `${BEFORE}\n\n${BETWEEN}\n\n${AFTER}`
    const pieces = replyFlow(text, [
      entry('q-1', BEFORE.length),
      entry('q-2', text.length - AFTER.length, 'answered'),
    ])

    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel', 'text', 'panel', 'text'])
    expect(pieceText(pieces)).toEqual([BEFORE, `\n\n${BETWEEN}\n\n`, AFTER])
    expect(panelIds(pieces)).toEqual(['q-1', 'q-2'])
  })

  it('adds and removes nothing to the reply text', () => {
    const text = `${BEFORE}\n\n${BETWEEN}\n\n${AFTER}`
    const pieces = replyFlow(text, [entry('q-1', BEFORE.length), entry('q-2', BEFORE.length)])

    expect(pieceText(pieces).join('')).toBe(text)
  })

  it('keeps two questions at the same place in the order they were asked', () => {
    const text = `${BEFORE}\n\n${AFTER}`
    const pieces = replyFlow(text, [entry('q-1', BEFORE.length), entry('q-2', BEFORE.length)])

    expect(panelIds(pieces)).toEqual(['q-1', 'q-2'])
  })
})

describe('a question at an edge of the text', () => {
  it('sits first and leaves no empty block above it', () => {
    const pieces = replyFlow('Let me look.', [entry('q-1', 0)])

    expect(pieces.map((piece) => piece.kind)).toEqual(['panel', 'text'])
    expect(pieceText(pieces)).toEqual(['Let me look.'])
  })

  it('sits last when it was asked at the end of the text', () => {
    const text = 'Let me look.'
    const pieces = replyFlow(text, [entry('q-1', text.length)])

    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel'])
    expect(pieceText(pieces)).toEqual([text])
  })

  it('keeps a question with no place after the text', () => {
    const pieces = replyFlow('Let me look.', [entry('q-1', undefined)])

    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel'])
    expect(pieceText(pieces)).toEqual(['Let me look.'])
  })

  it('keeps a question with no place after the ones that have one', () => {
    const pieces = replyFlow('Let me look.', [entry('q-1', 0), entry('q-2', undefined)])

    expect(pieces.map((piece) => piece.kind)).toEqual(['panel', 'text', 'panel'])
  })
})

describe('a dismissed question leaves nothing behind', () => {
  it('contributes no piece and spares the text around it', () => {
    const text = `${BEFORE}\n\n${BETWEEN}`
    const pieces = replyFlow(text, [
      entry('q-1', BEFORE.length),
      entry('q-2', BEFORE.length + 4, 'dismissed'),
      entry('q-3', text.length),
    ])

    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel', 'text', 'panel'])
    expect(pieceText(pieces)).toEqual([BEFORE, `\n\n${BETWEEN}`])
    expect(panelIds(pieces)).toEqual(['q-1', 'q-3'])
  })

  it('leaves a reply with only dismissed questions as its own text', () => {
    const pieces = replyFlow('Let me look.', [entry('q-1', 0, 'dismissed')])

    expect(pieces).toEqual([{ kind: 'text', text: 'Let me look.' }])
  })
})

describe('a post-tool round marker follows its panel', () => {
  it('stays at the head of the piece after the panel', () => {
    const text = `${BEFORE}\n\n${TOOL_LINE_MARKER}${AFTER}`
    const pieces = replyFlow(text, [entry('q-1', `${BEFORE}\n\n`.length)])

    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel', 'text'])
    const [first, , last] = pieces
    expect(first?.kind === 'text' && first.text.endsWith(TOOL_LINE_MARKER)).toBe(false)
    expect(last?.kind === 'text' && last.text.startsWith(TOOL_LINE_MARKER)).toBe(true)
  })
})
