import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { InteractionPanel } from '../src/features/workbench/conversation/InteractionPanel'
import { emptyAssistant, nextMessageId, useChatStore } from '../src/store/chat'
import type { ChatMessage, InteractionEntry } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// The question a reply asked, and the corner pair it adds.
//
// Two halves, one per layer: the block on its own — what each of the entry's four
// states draws, and that a click hands the label back verbatim — and its place in
// the reply card, where the X joins the copy chip in the corner and the reply's own
// text keeps meaning exactly what it meant without the panel.
//
// The entry is hand-built here: the frame that produces it belongs to the stream
// writer's own tests.
// ---------------------------------------------------------------------------

const QUESTION = 'Stage and commit the changes?'
const OPTIONS = ['Yes, on this branch', 'No, leave them alone', 'Show me first']
const CHOSEN = OPTIONS[1]!

function entry(extra: Partial<InteractionEntry> = {}): InteractionEntry {
  return { id: 'q-1', question: QUESTION, options: OPTIONS, state: 'pending', ...extra }
}

function reply(raw: string, interactions: InteractionEntry[] = []): ChatMessage {
  return { ...emptyAssistant(nextMessageId()), raw, streaming: false, interactions }
}

function panel(state: InteractionEntry['state'], extra: Partial<InteractionEntry> = {}) {
  const onAnswer = vi.fn()
  render(<InteractionPanel entry={entry({ state, ...extra })} onAnswer={onAnswer} />)
  return { onAnswer, group: screen.getByRole('group', { name: QUESTION }) }
}

/** One option line of a drawn panel: what it reads as, and whether the answer mark
 * sits in the column reserved beside it. */
function optionLines(group: HTMLElement): Array<{ label: string; marked: boolean }> {
  return Array.from(group.children).map((line) => ({
    label: (line.textContent ?? '').trim(),
    marked: line.querySelector('[role="img"]') !== null,
  }))
}

/** A waiting question and the same question answered, drawn side by side so a
 * before and an after can be compared. */
function pendingAndAnswered(chosen: string) {
  const waiting = render(<InteractionPanel entry={entry()} onAnswer={vi.fn()} />)
  const answered = render(
    <InteractionPanel entry={entry({ state: 'answered', answer: chosen })} onAnswer={vi.fn()} />,
  )
  const groupOf = (view: ReturnType<typeof render>) =>
    within(view.container).getByRole('group', { name: QUESTION })

  return {
    before: optionLines(groupOf(waiting)),
    after: optionLines(groupOf(answered)),
    answeredGroup: groupOf(answered),
  }
}

/** How a question panel reads in a drawing order, whatever its labels say. */
const PANEL = 'the question panel'

/**
 * What a card draws, in the order it draws it: one line per piece of the reply's
 * text, one row per question panel. The corner pair draws no content, so it drops
 * out of the sequence with the empty rows.
 */
function flowOrder(card: HTMLElement): string[] {
  return Array.from(card.children)
    .map((child) =>
      child.querySelector('[role="group"]')
        ? PANEL
        : (child.textContent ?? '').replace(/\s+/g, ' ').trim(),
    )
    .filter((row) => row !== '')
}

const CLIPBOARD_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

function stubClipboard() {
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  return writeText
}

function unstubClipboard() {
  if (CLIPBOARD_DESCRIPTOR) {
    Object.defineProperty(globalThis.navigator, 'clipboard', CLIPBOARD_DESCRIPTOR)
  } else {
    Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  }
}

function card(): HTMLElement {
  return screen.getByTestId('message-card-1')
}

beforeEach(() => {
  useChatStore.setState({ messages: [], phase: 'idle', turn: null, endpointWait: null })
})

afterEach(() => {
  cleanup()
  unstubClipboard()
  useChatStore.setState({ messages: [] })
})

describe('the question drawn inside the reply', () => {
  it('draws the question and every option, in the order the agent gave them', () => {
    const { group } = panel('pending')

    expect(screen.getByText(QUESTION)).toBeInTheDocument()
    expect(optionLines(group).map((line) => line.label)).toEqual(OPTIONS)
  })

  it('offers each waiting option as a link named exactly as the agent wrote it', () => {
    const { group } = panel('pending')

    const links = within(group).getAllByRole('link')
    expect(links).toHaveLength(OPTIONS.length)
    expect(within(group).queryAllByRole('button')).toHaveLength(0)
    links.forEach((link, index) => expect(link).toHaveAccessibleName(OPTIONS[index]!))
  })

  it('hands the clicked label back verbatim', () => {
    const { onAnswer, group } = panel('pending')

    fireEvent.click(within(group).getAllByRole('link')[1]!)

    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith(OPTIONS[1])
  })

  it('holds nothing to type in and nothing preselected', () => {
    const { group } = panel('pending')

    expect(within(group).queryAllByRole('textbox')).toHaveLength(0)
    expect(within(group).queryAllByRole('radio')).toHaveLength(0)
    expect(optionLines(group).every((line) => !line.marked)).toBe(true)
  })

  // The mark sits in the column beside the option, so it cannot print on a label and
  // marking one shifts nothing.
  it('marks the answer beside its option, and on that option alone', () => {
    const { answeredGroup } = pendingAndAnswered(CHOSEN)

    const mark = within(answeredGroup).getByRole('img', { name: 'Chosen as the answer' })
    expect(mark.closest('[role="link"], a, button')).toBeNull()
    expect(
      optionLines(answeredGroup)
        .filter((line) => line.marked)
        .map((line) => line.label),
    ).toEqual([CHOSEN])
  })

  it('adds and removes no option line when an answer is marked', () => {
    const { before, after } = pendingAndAnswered(CHOSEN)

    expect(after.map((line) => line.label)).toEqual(before.map((line) => line.label))
    expect(after.filter((line) => line.marked)).toHaveLength(1)
    expect(before.filter((line) => line.marked)).toHaveLength(0)
  })

  it('marks the chosen label and keeps every option on screen, inert', () => {
    const { onAnswer, group } = panel('answered', { answer: CHOSEN })

    expect(optionLines(group).map((line) => line.label)).toEqual(OPTIONS)
    expect(within(group).queryAllByRole('link')).toHaveLength(0)
    expect(within(group).getByRole('img', { name: 'Chosen as the answer' })).toBeInTheDocument()

    fireEvent.click(within(group).getByRole('img', { name: 'Chosen as the answer' }))
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('draws nothing at all once it is dismissed', () => {
    render(<InteractionPanel entry={entry({ state: 'dismissed' })} onAnswer={vi.fn()} />)

    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.queryByText(QUESTION)).toBeNull()
  })

  it('keeps an answered question as a record with its answer', () => {
    const onAnswer = vi.fn()
    render(
      <InteractionPanel
        entry={entry({ state: 'record', answer: 'Yes, on this branch' })}
        onAnswer={onAnswer}
      />,
    )

    expect(screen.getByText(QUESTION)).toBeInTheDocument()
    expect(screen.getByText('Your answer: Yes, on this branch')).toBeInTheDocument()
    // Every option is still there, and nothing on a record is a control any more.
    const group = screen.getByRole('group', { name: QUESTION })
    expect(optionLines(group).map((line) => line.label)).toEqual(OPTIONS)
    expect(within(group).queryAllByRole('link')).toHaveLength(0)
    expect(within(group).queryAllByRole('button')).toHaveLength(0)

    fireEvent.click(within(group).getByRole('img', { name: 'Chosen as the answer' }))
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('says so about a record that was never answered', () => {
    render(<InteractionPanel entry={entry({ state: 'record' })} onAnswer={vi.fn()} />)

    expect(screen.getByText(QUESTION)).toBeInTheDocument()
    expect(screen.getByText('This question was never answered.')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: QUESTION })
    expect(optionLines(group).map((line) => line.label)).toEqual(OPTIONS)
    expect(within(group).queryAllByRole('link')).toHaveLength(0)
    expect(optionLines(group).every((line) => !line.marked)).toBe(true)
  })
})

describe('the corner pair on a reply card', () => {
  it('carries the X and the copy chip while a question is pending', () => {
    stubClipboard()
    useChatStore.setState({ messages: [reply('All tests are green.', [entry()])] })
    render(<MessageList />)

    const x = within(card()).getByTestId('message-interaction-dismiss')
    expect(x).toBeEnabled()
    expect(within(card()).getByTestId('message-copy')).toBeInTheDocument()
    expect(within(card()).getByRole('group', { name: QUESTION })).toBeInTheDocument()
  })

  it('acts on the pending question, and goes inert once it is answered', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [reply('All tests are green.', [entry({ state: 'answered', answer: 'Yes' })])],
    })
    render(<MessageList />)

    // Still on screen, no longer a control: an answer is not undone by the X.
    const x = within(card()).getByTestId('message-interaction-dismiss')
    expect(x).toBeDisabled()
    expect(within(card()).getByRole('group', { name: QUESTION })).toBeInTheDocument()
  })

  it('carries the copy chip alone on a reply that asked nothing', () => {
    stubClipboard()
    useChatStore.setState({ messages: [reply('All tests are green.')] })
    render(<MessageList />)

    expect(within(card()).queryByTestId('message-interaction-dismiss')).toBeNull()
    expect(within(card()).getAllByRole('button')).toHaveLength(1)
  })

  it('leaves nothing in the flow for a dismissed question', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [reply('All tests are green.', [entry({ state: 'dismissed' })])],
    })
    render(<MessageList />)

    expect(within(card()).queryByRole('group')).toBeNull()
    expect(within(card()).queryByTestId('message-interaction-dismiss')).toBeNull()
    expect(within(card()).getAllByRole('button')).toHaveLength(1)
  })

  it('gives the copy chip the reply text alone, question and answer excluded', async () => {
    const writeText = stubClipboard()
    useChatStore.setState({
      messages: [reply('All tests are green.', [entry({ state: 'answered', answer: 'Yes' })])],
    })
    render(<MessageList />)

    expect(card().textContent).toContain('All tests are green.')

    fireEvent.click(within(card()).getByTestId('message-copy'))
    await Promise.resolve()

    expect(writeText).toHaveBeenCalledWith('All tests are green.')
    expect(writeText.mock.calls.flat()).not.toContainEqual(QUESTION)
  })
})

// ---------------------------------------------------------------------------
// Where a question sits in its own reply: the reply reads as one flow — what the
// agent said, the question it asked there, what it said after the answer — rather
// than as all the text and then all the questions.
// ---------------------------------------------------------------------------

const BEFORE = 'Let me look at the parser.'
const BETWEEN = 'The parser is the older of the two.'
const AFTER = 'So I will start with the parser.'

/** A reply that asked a question part-way into its own text. */
function placed(position: number, extra: Partial<InteractionEntry> = {}): InteractionEntry {
  return entry({ position, ...extra })
}

describe('the reply reads as one flow', () => {
  it('draws the text, the question asked in it, and the text that followed', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [reply(`${BEFORE}\n\n${BETWEEN}`, [placed(BEFORE.length)])],
    })
    render(<MessageList />)

    expect(flowOrder(card())).toEqual([BEFORE, PANEL, BETWEEN])
  })

  it('keeps the order of two questions asked at two places', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [
        reply(`${BEFORE}\n\n${BETWEEN}\n\n${AFTER}`, [
          placed(BEFORE.length),
          placed(BEFORE.length + BETWEEN.length + 4, { id: 'q-2' }),
        ]),
      ],
    })
    render(<MessageList />)

    expect(flowOrder(card())).toEqual([BEFORE, PANEL, BETWEEN, PANEL, AFTER])
  })

  it('puts a question asked before any text first, with nothing above it', () => {
    stubClipboard()
    useChatStore.setState({ messages: [reply('Let me look.', [placed(0)])] })
    render(<MessageList />)

    expect(flowOrder(card())).toEqual([PANEL, 'Let me look.'])
  })

  it('keeps a question with no place after the text', () => {
    stubClipboard()
    useChatStore.setState({ messages: [reply('Let me look.', [entry()])] })
    render(<MessageList />)

    expect(flowOrder(card())).toEqual(['Let me look.', PANEL])
  })

  // The text on either side of a dismissed question is never cut: the reply is
  // drawn as the one piece of text it is, with no block where the question was.
  it('leaves no block and no gap behind a dismissed question', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [reply(`${BEFORE}\n\n${AFTER}`, [placed(BEFORE.length, { state: 'dismissed' })])],
    })
    render(<MessageList />)

    expect(flowOrder(card())).toEqual([`${BEFORE} ${AFTER}`])
    expect(within(card()).queryByRole('group')).toBeNull()
  })

  it('stays one card with one copy chip however many questions it asked', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [
        reply(`${BEFORE}\n\n${AFTER}`, [
          placed(BEFORE.length),
          placed(BEFORE.length, { id: 'q-2', question: 'And afterwards?' }),
        ]),
      ],
    })
    render(<MessageList />)

    expect(screen.getAllByTestId(/^message-card-/)).toHaveLength(1)
    expect(within(card()).queryAllByTestId('message-copy')).toHaveLength(1)
    expect(within(card()).getByRole('group', { name: QUESTION })).toBeInTheDocument()
    expect(within(card()).getByRole('group', { name: 'And afterwards?' })).toBeInTheDocument()
  })
})

// The question is a block inside the reply's own card, not something drawn over the
// transcript: one group named by the question, and no dialog anywhere near it.
describe('the question block is part of the reply, not a dialog', () => {
  it('draws one group named by the question, and no dialog around it', () => {
    stubClipboard()
    useChatStore.setState({
      messages: [reply(`${BEFORE}\n\n${AFTER}`, [placed(BEFORE.length)])],
    })
    render(<MessageList />)

    const groups = within(card()).queryAllByRole('group')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toHaveAccessibleName(QUESTION)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

// The slicing is for drawing only: the copy chip keeps giving the reply as the
// model wrote it, whether or not a question was asked and wherever it was asked.
describe('the copy chip is untouched by where the question sits', () => {
  it('gives the same text with a mid-text question as without one', async () => {
    const writeText = stubClipboard()
    const text = `${BEFORE}\n\n${AFTER}`
    useChatStore.setState({
      messages: [reply(text, [placed(BEFORE.length)]), reply(text)],
    })
    render(<MessageList />)

    fireEvent.click(screen.getAllByTestId('message-copy')[0]!)
    fireEvent.click(screen.getAllByTestId('message-copy')[1]!)
    await Promise.resolve()

    expect(writeText.mock.calls.map((call) => call[0])).toEqual([text, text])
  })
})
