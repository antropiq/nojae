import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { applySession, loadedMessages } from '../src/features/workbench/composer/use-session-loader'
import {
  conversationJson,
  MAX_SESSION_FILE_BYTES,
  parseSessionFile,
  SESSION_FILE_FORMAT,
  SESSION_FILE_VERSION,
  sessionFileName,
} from '../src/features/workbench/composer/session-file'
import { MAX_IMAGE_BYTES } from '../src/shared/api/schema/chat'
import { replyFlow } from '../src/shared/domain/chat-message'
import { TOOL_LINE_MARKER } from '../src/shared/render/markdown'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useHubStore } from '../src/store/hubs'
import { resetChat } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type {
  AssistantMessage,
  ChatMessage,
  InteractionEntry,
} from '../src/shared/domain/chat-message'
import type { LoadedTurn } from '../src/features/workbench/composer/session-file'

// ---------------------------------------------------------------------------
// The session file round-trip the composer offers.
//
// Two halves, and the promise each carries:
//
//   * the **write** goes through the very serializer a live send uses, so the file
//     holds exactly what the model was shown — and nothing the browser only
//     previewed (no tool badges, no badges' figures);
//   * the **read** replaces the thread, and refuses to run while a reply streams.
//     A loaded conversation counts as started, so the hub toggles freeze as after a
//     first accepted send, and the agent the file names wins over the tab's memory.
//
// The file's own rules (an unknown format, a system turn, a tool_calls turn, an
// over-cap image) are asserted as the sentences the loader says, because silently
// dropping one of those would change the conversation's meaning.
// ---------------------------------------------------------------------------

const agents: AgentsPayload = {
  agents: [
    { id: 'code', label: 'Code', modelId: 1, modelName: 'model-1' },
    { id: 'reviewer', label: 'Reviewer', modelId: 2, modelName: 'model-2' },
  ],
}

const QUESTION = 'Stage and commit the changes?'
const OPTIONS = ['Yes, on this branch', 'No, leave them alone']
const CHOSEN = OPTIONS[1]!

function renderComposer() {
  return render(<Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />)
}

function pickSessionFile(text: string): void {
  const file = new File([text], 'session.json', { type: 'application/json' })
  fireEvent.change(screen.getByTestId('composer-session-input'), {
    target: { files: [file] },
  })
}

function errorLine(): HTMLElement {
  return screen.getByTestId('composer-error')
}

async function loaded(count: number): Promise<void> {
  await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(count))
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
  window.confirm = vi.fn(() => true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
  resetChat()
})

describe('the file the composer writes', () => {
  it('holds the thread in the shape a send posts', () => {
    useChatStore.setState({
      messages: [
        { id: 'm1', role: 'user', raw: 'the question', streaming: false, images: [] },
        {
          ...emptyAssistantLike('m2'),
          raw: 'the answer',
          blocks: [{ kind: 'reasoning', text: 'thinking first' }],
        },
      ],
    })

    const file = conversationJson(useChatStore.getState().messages, 'code')
    expect(file.format).toBe(SESSION_FILE_FORMAT)
    expect(file.version).toBe(SESSION_FILE_VERSION)
    expect(file.agentMode).toBe('code')
    expect(file.messages.map((turn) => turn.role)).toEqual(['user', 'assistant'])
    expect(file.messages[0]?.content).toBe('the question')
    // The one extra field an assistant turn may carry: its thinking flows, beside
    // `content` and never inside it.
    expect(file.messages[1]?.reasoning).toEqual(['thinking first'])
  })

  // Tool-loop turns and the per-turn badges are never written: the browser holds
  // only preview-capped tool summaries, so writing them back would be fabrication.
  it('writes no tool badge and no measured figure', () => {
    useChatStore.setState({
      messages: [
        {
          ...emptyAssistantLike('m1'),
          raw: 'answered',
          tools: [
            { id: 't1', tool: 'read_file', server: '', preview: '{}', bad: false, state: 'ok' },
          ],
          tokens: 42,
          took: 3.5,
        },
      ],
    })

    const text = JSON.stringify(conversationJson(useChatStore.getState().messages, null))
    expect(text).not.toContain('read_file')
    expect(text).not.toContain('42')
    expect(text).not.toContain('stats')
    expect(text).not.toContain('agentMode')
  })

  it('names each image part with the file it came from', () => {
    useChatStore.setState({
      messages: [
        {
          id: 'm1',
          role: 'user',
          raw: 'three mockups',
          streaming: false,
          images: [
            { dataUrl: 'data:image/png;base64,AAAA', name: 'one.png', size: 3 },
            { dataUrl: 'data:image/png;base64,BBBB', name: 'two.png', size: 3 },
          ],
        },
      ],
    })

    const parts = conversationJson(useChatStore.getState().messages, null).messages[0]?.content
    expect(Array.isArray(parts)).toBe(true)
    const images = (parts as unknown[]).filter(
      (part) => (part as { type?: string }).type === 'image_url',
    )
    expect(images).toHaveLength(2)
    expect(images.map((part) => (part as { name?: string }).name)).toEqual(['one.png', 'two.png'])
  })

  it('stamps the file to the minute, so a save is tellable', () => {
    const name = sessionFileName(new Date(2026, 0, 5, 7, 3))
    expect(name).toBe('chat-session-2026-01-05-0703.json')
  })
})

describe('the question a saved reply asked', () => {
  function asked(interactions: InteractionEntry[]): ChatMessage {
    return { ...emptyAssistantLike('m2'), raw: 'done', interactions }
  }

  function entry(extra: Partial<InteractionEntry> = {}): InteractionEntry {
    return { id: 'q-1', question: QUESTION, options: OPTIONS, state: 'pending', ...extra }
  }

  /** A reply written to a file and read back out of it. */
  function roundTrip(interactions: InteractionEntry[]): unknown {
    const text = JSON.stringify(conversationJson([asked(interactions)], null))
    return parseSessionFile(text).messages
  }

  it('round-trips a question with its labels and its chosen one', () => {
    const turns = roundTrip([entry({ state: 'answered', answer: CHOSEN })])
    expect(turns).toMatchObject([
      {
        role: 'assistant',
        interactions: [{ question: QUESTION, options: OPTIONS, answer: CHOSEN }],
      },
    ])
  })

  // A question the user dismissed left the flow, so writing it back would put a
  // removed block on the screen again.
  it('writes nothing for a question that was dismissed', () => {
    const text = JSON.stringify(conversationJson([asked([entry({ state: 'dismissed' })])], null))
    expect(text).not.toContain(QUESTION)
    expect(parseSessionFile(text).messages[0]?.interactions).toEqual([])
  })

  // Saved while the question was still waiting, it becomes the never-answered
  // record: the question and its labels, and no answer.
  it('keeps a question that was still pending at save time, with no answer', () => {
    const turns = roundTrip([entry()])
    expect(turns).toMatchObject([
      { role: 'assistant', interactions: [{ question: QUESTION, options: OPTIONS }] },
    ])
  })

  it('writes no interactions key on a reply that asked nothing', () => {
    const text = JSON.stringify(conversationJson([asked([])], null))
    expect(text).not.toContain('interactions')
  })

  // The question's id is the live question's handle: a record has none, and the
  // file must not carry one.
  it('writes no question id', () => {
    const text = JSON.stringify(
      conversationJson([asked([entry({ state: 'answered', answer: CHOSEN })])], null),
    )
    expect(text).not.toContain('q-1')
  })
})

describe('the place a saved question was asked at', () => {
  const BEFORE = 'Let me look at the parser.'
  const AFTER = 'So I start with the parser.'

  /** A live reply holding one answered question asked at `askedAt` of its streamed
   * text, written to a file and read back out of it. */
  function wrote(raw: string, askedAt: number | undefined): LoadedTurn {
    const file = conversationJson(
      [
        {
          ...emptyAssistantLike('m1'),
          raw,
          interactions: [
            {
              id: 'q-1',
              question: QUESTION,
              options: OPTIONS,
              state: 'answered' as const,
              answer: CHOSEN,
              ...(askedAt === undefined ? {} : { position: askedAt }),
            },
          ],
        },
      ],
      null,
    )
    return parseSessionFile(JSON.stringify(file)).messages[0]!
  }

  /** The reply such a turn comes back as: what the card is handed to draw. */
  function reloaded(turn: LoadedTurn): AssistantMessage {
    const [reply] = loadedMessages({ messages: [turn], agentMode: null })
    return reply as AssistantMessage
  }

  function pieceText(pieces: ReturnType<typeof replyFlow>): string[] {
    return pieces.filter((piece) => piece.kind === 'text').map((piece) => piece.text)
  }

  it('round-trips a question with the place it was asked at', () => {
    const turn = wrote(`${BEFORE}\n\n${AFTER}`, BEFORE.length)

    expect(turn.content).toBe(`${BEFORE}\n\n${AFTER}`)
    expect(turn.interactions[0]).toMatchObject({ question: QUESTION, position: BEFORE.length })
  })

  // The live place counts the post-tool-round sentinel, which the written text holds
  // none of, so the number written out has to be measured on the written text.
  it('measures the place on the text it writes, the sentinels out', () => {
    const streamed = `${BEFORE}\n\n${TOOL_LINE_MARKER}${AFTER}`
    const askedAt = streamed.indexOf(AFTER) + 4

    const turn = wrote(streamed, askedAt)

    expect(turn.content).toBe(`${BEFORE}\n\n${AFTER}`)
    expect(turn.interactions[0]?.position).toBe(askedAt - 1)

    const reply = reloaded(turn)
    const pieces = replyFlow(reply.raw, reply.interactions)
    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel', 'text'])
    expect(pieceText(pieces)).toEqual([`${BEFORE}\n\n${AFTER.slice(0, 4)}`, AFTER.slice(4)])
  })

  // A file written before the place was kept says nothing about it, and such a
  // question still draws after the text — exactly as it does today.
  it('draws a question the file gives no place to after the text', () => {
    const turn = parseSessionFile(
      JSON.stringify({
        format: SESSION_FILE_FORMAT,
        version: 5,
        messages: [
          {
            role: 'assistant',
            content: `${BEFORE}\n\n${AFTER}`,
            interactions: [{ question: QUESTION, options: OPTIONS, answer: CHOSEN }],
          },
        ],
      }),
    ).messages[0]!

    expect(turn.interactions[0]?.position).toBeUndefined()
    const reply = reloaded(turn)
    const pieces = replyFlow(reply.raw, reply.interactions)
    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'panel'])
    expect(pieceText(pieces)).toEqual([`${BEFORE}\n\n${AFTER}`])
  })

  it('writes no place for a question that carries none', () => {
    const turn = wrote(`${BEFORE}\n\n${AFTER}`, undefined)
    expect(turn.interactions[0]).not.toHaveProperty('position')
  })
})

describe('loading a session file', () => {
  it('replaces the thread, and freezes the hub toggles', async () => {
    renderComposer()
    const file = JSON.stringify({
      format: SESSION_FILE_FORMAT,
      version: SESSION_FILE_VERSION,
      agentMode: 'reviewer',
      messages: [
        { role: 'user', content: 'asked' },
        { role: 'assistant', content: 'answered', reasoning: ['thought', 'again'] },
      ],
    })

    pickSessionFile(file)
    await loaded(2)

    const [question, reply] = useChatStore.getState().messages
    expect(question?.raw).toBe('asked')
    expect(reply?.role).toBe('assistant')
    // The loaded thinking flows become the reply's panel timeline, in file order.
    expect(reply?.role === 'assistant' ? reply.blocks : []).toEqual([
      { kind: 'reasoning', text: 'thought' },
      { kind: 'reasoning', text: 'again' },
    ])
    // A loaded conversation counts as started.
    expect(useHubStore.getState().mcp.locked).toBe(true)
    // The file names the agent the thread was written by, and it wins over the
    // tab's memory.
    await waitFor(() => expect(useAgentsStore.getState().current).toBe('reviewer'))
    expect(useChatStore.getState().session.spentMs).toBe(0)
  })

  // The strip belonged to the conversation this file replaced: loading is a
  // replacement, not an addition.
  it('empties the composer with the thread it replaces', async () => {
    useComposerStore.getState().setDraft('a brief nobody sent')
    useComposerStore.getState().addStagedRow('staged row')
    renderComposer()

    pickSessionFile(JSON.stringify([{ role: 'user', content: 'from the file' }]))
    await loaded(1)

    expect(useComposerStore.getState().draft).toBe('')
    expect(useComposerStore.getState().staged).toHaveLength(0)
  })

  it('asks before throwing away a conversation, and asks nothing when there is none', async () => {
    renderComposer()
    pickSessionFile(JSON.stringify([{ role: 'user', content: 'first' }]))
    await loaded(1)
    expect(window.confirm).not.toHaveBeenCalled()

    pickSessionFile(JSON.stringify([{ role: 'user', content: 'second' }]))
    await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1))

    // The answer "no" leaves the thread alone.
    useChatStore.setState({
      messages: [{ id: 'm1', role: 'user', raw: 'kept', streaming: false, images: [] }],
    })
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    pickSessionFile(JSON.stringify([{ role: 'user', content: 'third' }]))
    await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(2))
    expect(useChatStore.getState().messages[0]?.raw).toBe('kept')
  })

  it('refuses an oversized file before reading it', async () => {
    renderComposer()
    const huge = new File(['{}'], 'huge.json', { type: 'application/json' })
    Object.defineProperty(huge, 'size', { value: MAX_SESSION_FILE_BYTES + 1 })
    fireEvent.change(screen.getByTestId('composer-session-input'), {
      target: { files: [huge] },
    })

    await waitFor(() => expect(errorLine().textContent).toContain('too large'))
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  it('says the loader’s own sentence for a file it cannot take', async () => {
    renderComposer()
    pickSessionFile('{ not json')
    await waitFor(() => expect(errorLine().textContent).toContain('Not a valid JSON file.'))

    pickSessionFile(JSON.stringify({ format: 'other', messages: [] }))
    await waitFor(() => expect(errorLine().textContent).toContain('Unknown session format'))

    pickSessionFile(JSON.stringify([{ role: 'system', content: 'nope' }]))
    await waitFor(() => expect(errorLine().textContent).toContain('only "user" and "assistant"'))

    pickSessionFile(JSON.stringify([{ role: 'user', content: 'x', tool_calls: [] }]))
    await waitFor(() => expect(errorLine().textContent).toContain('carries tool_calls'))
  })

  // The verb is inert while a reply streams, and the rule is not only the button's:
  // the loader itself refuses, so a stray gesture cannot replace a thread that is
  // being answered.
  it('refuses to load while a reply streams', async () => {
    renderComposer()
    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })

    expect(screen.getByTestId('composer-load-session')).toBeDisabled()
    pickSessionFile(JSON.stringify([{ role: 'user', content: 'mid-reply' }]))
    await waitFor(() => expect(useChatStore.getState().messages).toHaveLength(0))

    act(() => {
      applySession(parseSessionFile(JSON.stringify([{ role: 'user', content: 'mid-reply' }])), {
        agents,
        rows: agents.agents,
      })
    })

    await waitFor(() =>
      expect(errorLine().textContent).toContain(
        'Cannot load a session while a reply is streaming.',
      ),
    )
    expect(useChatStore.getState().messages).toHaveLength(0)
  })

  // A saved agent this installation does not have is said out loud, and the
  // composer falls back to the list's first entry — never to a different persona
  // silently.
  it('names the substitution when the file asks for an agent this install lacks', async () => {
    renderComposer()
    pickSessionFile(
      JSON.stringify({
        format: SESSION_FILE_FORMAT,
        version: SESSION_FILE_VERSION,
        agentMode: 'gone',
        messages: [{ role: 'user', content: 'asked' }],
      }),
    )
    await loaded(1)

    await waitFor(() =>
      expect(screen.getByText(/which this installation does not have/)).toBeInTheDocument(),
    )
    expect(useAgentsStore.getState().current).toBe('code')
  })
})

describe('the loader’s own rules', () => {
  it('accepts a bare array, and ignores unknown keys', () => {
    const session = parseSessionFile(
      JSON.stringify([{ role: 'user', content: 'hand-written', extra: 1 }]),
    )
    expect(session.messages).toHaveLength(1)
    expect(session.agentMode).toBeNull()
  })

  // The stored drafting thread carries an extra `droppedTurns` key, which records
  // how many of its oldest turns the cap forced out. Unknown keys are ignored, so
  // one shape stays readable by both paths.
  it('loads an envelope that records how many of its turns were dropped', () => {
    const session = parseSessionFile(
      JSON.stringify({
        format: SESSION_FILE_FORMAT,
        version: SESSION_FILE_VERSION,
        agentMode: 'architect',
        droppedTurns: 12,
        messages: [
          { role: 'user', content: 'asked' },
          { role: 'assistant', content: 'answered' },
        ],
      }),
    )
    expect(session.agentMode).toBe('architect')
    expect(session.messages.map((turn) => turn.content)).toEqual(['asked', 'answered'])
  })

  // A hand-edited or truncated image cannot be posted, so the turn keeps a
  // placeholder instead of going empty — and an over-cap image fails loudly,
  // because the backend would refuse the very same payload on the next send.
  it('stands in for an unusable image, and fails loudly for an oversized one', () => {
    const unusable = parseSessionFile(
      JSON.stringify([
        {
          role: 'user',
          content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,%%%' } }],
        },
      ]),
    )
    expect(unusable.messages[0]?.content).toContain('could not be restored')
    expect(unusable.messages[0]?.images).toHaveLength(0)

    // A run decoding to just over the cap: well-formed, so the failure is loud.
    const run = 'A'.repeat(((MAX_IMAGE_BYTES + 2) * 4) / 3)
    expect(() =>
      parseSessionFile(
        JSON.stringify([
          {
            role: 'user',
            content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${run}` } }],
          },
        ]),
      ),
    ).toThrow(/carries a .* image \(max/)
  })

  it('refuses a reasoning field that is neither a string nor a list of strings', () => {
    expect(() =>
      parseSessionFile(JSON.stringify([{ role: 'assistant', content: 'a', reasoning: 7 }])),
    ).toThrow(/neither a string nor a list/)
    expect(() =>
      parseSessionFile(JSON.stringify([{ role: 'assistant', content: 'a', reasoning: [7] }])),
    ).toThrow(/entry that is not a string/)
  })

  // A file written before questions were kept carries no such key at all.
  it('loads a file that carries no question at all', () => {
    const session = parseSessionFile(
      JSON.stringify({
        format: SESSION_FILE_FORMAT,
        version: 4,
        messages: [{ role: 'assistant', content: 'answered' }],
      }),
    )
    expect(session.messages[0]?.interactions).toEqual([])
  })

  // Half a question is worse than none: the file is refused, naming its turn.
  it('refuses a malformed interaction entry, naming its turn', () => {
    const file = (interactions: unknown) =>
      JSON.stringify({
        messages: [
          { role: 'user', content: 'asked' },
          { role: 'assistant', content: 'answered', interactions },
        ],
      })

    expect(() => parseSessionFile(file({ question: QUESTION, options: 'yes' }))).toThrow(
      /Message 2 .*not a list/,
    )
    expect(() => parseSessionFile(file([{ options: OPTIONS }]))).toThrow(/Message 2 .*no question/)
    expect(() => parseSessionFile(file([{ question: QUESTION, options: [7] }]))).toThrow(
      /Message 2 .*not a list of labels/,
    )
  })

  // A place is judged rather than trusted: it has to fall inside its own turn's text,
  // be a whole number, and not run backwards — or the panel would be cut out of the
  // text it belongs to.
  it('refuses a place that cannot cut the turn text, naming its turn', () => {
    const file = (positions: unknown[]) =>
      JSON.stringify({
        messages: [
          { role: 'user', content: 'asked' },
          {
            role: 'assistant',
            content: 'answered',
            interactions: positions.map((position) => ({
              question: QUESTION,
              options: OPTIONS,
              position,
            })),
          },
        ],
      })

    expect(() => parseSessionFile(file([8]))).not.toThrow()
    expect(() => parseSessionFile(file([9]))).toThrow(/Message 2 .*outside its text/)
    expect(() => parseSessionFile(file([-1]))).toThrow(/Message 2 .*outside its text/)
    expect(() => parseSessionFile(file(['4']))).toThrow(/Message 2 .*not a whole number/)
    expect(() => parseSessionFile(file([1.5]))).toThrow(/Message 2 .*not a whole number/)
    expect(() => parseSessionFile(file([null]))).toThrow(/Message 2 .*not a whole number/)
    expect(() => parseSessionFile(file([6, 2]))).toThrow(/Message 2 .*runs backwards/)
  })

  it('holds no usable message means no session', () => {
    expect(() => parseSessionFile(JSON.stringify([{ role: 'user', content: '   ' }]))).toThrow(
      /holds no usable message/,
    )
  })
})

// An assistant reply in the shape the store publishes it, with every figure
// zeroed — what a loaded session's turns look like.
function emptyAssistantLike(id: string) {
  return {
    id,
    role: 'assistant' as const,
    raw: '',
    streaming: false,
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
