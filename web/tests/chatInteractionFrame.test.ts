import { describe, expect, it } from 'vitest'

import {
  emptyAssistant,
  messagePayload,
  snapshotAssistant,
} from '../src/shared/domain/chat-message'
import type { ChatPhase } from '../src/shared/domain/inference-state'
import { createReasoningBuffer } from '../src/shared/stream/reasoning-buffer'
import { createTurnWriter } from '../src/shared/stream/turn-writer'

// ---------------------------------------------------------------------------
// The question frame, applied to a reply on plain objects.
//
// A question is drawn in the reply's own card, so it joins the reply rather than
// the thread; it is tool traffic, so none of it reaches the answer text; and a
// turn that ends while one is open must not leave a panel that can still be
// clicked. Those three are what these cases pin.
// ---------------------------------------------------------------------------

/** A writer over a plain reply, whose thinking buffer never defers. */
function writer(phase: ChatPhase = 'answering') {
  const assistant = emptyAssistant('a1')
  const buffer = createReasoningBuffer({ schedule: () => 0, unschedule: () => undefined })
  return createTurnWriter(assistant, buffer, () => phase)
}

const ASK_CALL = {
  event: 'tool_call' as const,
  id: 'call-1',
  tool: 'ask_user',
  server: 'interaction',
  argsPreview: '{"question":"Which file first?"}',
  iteration: 1,
  maxIterations: 8,
}

const QUESTION = {
  event: 'interaction' as const,
  id: 'q-1',
  question: 'Which file should I refactor first?',
  options: ['the parser', 'the renderer'],
}

describe('a question frame writes into the reply', () => {
  it('adds a pending entry after the call it belongs to', () => {
    const turn = writer()
    turn.write({ event: 'token', text: 'Let me ask.' })
    turn.write(ASK_CALL)
    turn.write(QUESTION)

    const reply = turn.assistant
    expect(reply.interactions).toEqual([
      {
        id: 'q-1',
        question: 'Which file should I refactor first?',
        options: ['the parser', 'the renderer'],
        state: 'pending',
        position: 'Let me ask.'.length,
      },
    ])
    // The badge of the same call is in the timeline, and the question is not a
    // timeline entry: the card draws it, the left column keeps its tool badge.
    expect(reply.blocks.map((block) => block.kind)).toEqual(['tool'])
  })

  it('says the turn now waits on the user, and marks the reply changed', () => {
    const turn = writer()
    const effects = turn.write(QUESTION)

    expect(effects.phase).toBe('awaiting_user')
    expect(turn.dirty).toBe(true)
  })

  it('writes nothing into the answer text', () => {
    const turn = writer()
    turn.write({ event: 'token', text: 'Let me ask.' })
    const before = turn.assistant.raw
    turn.write(QUESTION)

    expect(turn.assistant.raw).toBe(before)
    // So neither the copy nor the re-posted thread can carry the question.
    expect(messagePayload(turn.assistant).content).toBe(before)
  })

  it('keeps two questions in the order they were asked', () => {
    const turn = writer()
    turn.write({ ...QUESTION, id: 'q-1' })
    turn.write({ ...QUESTION, id: 'q-2', question: 'And the second?' })

    expect(turn.assistant.interactions.map((entry) => entry.id)).toEqual(['q-1', 'q-2'])
  })
})

describe('a question frame records where its panel sits', () => {
  it('takes the position from the text as it stands then', () => {
    const turn = writer()
    turn.write({ event: 'token', text: 'Looking at it.' })
    turn.write(QUESTION)

    expect(turn.assistant.interactions[0]?.position).toBe('Looking at it.'.length)
  })

  it('sits the panel first when the round asked before writing anything', () => {
    const turn = writer()
    turn.write(QUESTION)

    expect(turn.assistant.interactions[0]?.position).toBe(0)
  })

  it('is not moved by the text written after the answer', () => {
    const turn = writer()
    turn.write({ event: 'token', text: 'Before.' })
    turn.write(QUESTION)
    turn.write({ event: 'token', text: ' and after.' })

    expect(turn.assistant.interactions[0]?.position).toBe('Before.'.length)
  })

  it('survives the downgrade of an open question to a record', () => {
    const turn = writer()
    turn.write({ event: 'token', text: 'Before.' })
    turn.write(QUESTION)

    turn.close()

    expect(turn.assistant.interactions[0]?.state).toBe('record')
    expect(turn.assistant.interactions[0]?.position).toBe('Before.'.length)
  })
})

describe('the published copy holds its own questions', () => {
  it('copies each entry, so the transcript stays immutable', () => {
    const turn = writer()
    turn.write(QUESTION)
    const published = snapshotAssistant(turn.assistant)
    published.interactions[0]!.state = 'answered'

    expect(published.interactions[0]!.state).toBe('answered')
    expect(turn.assistant.interactions[0]!.state).toBe('pending')
  })
})

describe('a turn that ends with a question open', () => {
  it('leaves a settled one settled and turns the open one into a record', () => {
    const turn = writer()
    turn.write(QUESTION)
    turn.write({ ...QUESTION, id: 'q-2', question: 'And the second?' })
    // The click path settles one question and leaves the other untouched.
    turn.assistant.interactions[0]!.state = 'answered'
    turn.assistant.interactions[0]!.answer = 'the parser'

    turn.close()

    const [first, second] = turn.assistant.interactions
    expect(first).toMatchObject({ id: 'q-1', state: 'answered', answer: 'the parser' })
    // Nothing is clickable any more, so what was open is kept as a record.
    expect(second).toMatchObject({ id: 'q-2', state: 'record' })
  })

  it('records a question even when the turn streamed nothing else', () => {
    const turn = writer()
    turn.write(QUESTION)

    turn.close()

    expect(turn.assistant.interactions[0]?.state).toBe('record')
    expect(turn.assistant.streaming).toBe(false)
  })
})
