import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { stageDraft } from '../src/features/workbench/composer/use-composer-staging'
import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { flushGateReason } from '../src/shared/domain/chat-message'
import { emptyAssistant } from '../src/store/chat'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { chatPosts, image, resetChat, stubRoutes } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type { ChatImage } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// The staged messages, drawn in the conversation flow.
//
// The rows are the turn that is about to be sent, so they read at the end of the
// transcript, ahead of the draft preview and beside the lightbox their thumbnails
// open. They cost the composer no height at all. Everything the rows *do* is the
// staging module's verbs; what is asserted here is that the component renders that
// state and decides nothing of its own: the numbers are positions in flush order,
// the verdict is the flush's own, the strip is inert when empty and read-only
// (never hidden) while the composer is shut.
//
// Nothing stages from the outside by hand: every row is put in through the
// composer's own Stage verb, so the row under test is the row the browser would
// hold. The original's structural half — reading the component's source for its
// renderer and its absence of a route — is not ported as source-reading: the route
// is asserted as behaviour (no request reaches the wire) and the renderer as the
// markup the row draws. The Stage button's place in the row's verb order is pinned
// by the Enter-toggle suite, which owns that row.
// ---------------------------------------------------------------------------

const composer = () => useComposerStore.getState()

// A chat-template control token, built from its characters so this file never
// carries a complete run of its own.
const PIPE = '|'
const run = (name: string) => `<${PIPE}${name}${PIPE}>`

function agentsBody(): AgentsPayload {
  return {
    agents: [
      {
        id: 'code',
        label: 'Code',
        mcpEnable: true,
        lspEnable: true,
        modelId: 1,
        modelName: 'model-1',
      },
    ],
  }
}

/** The two surfaces of the right column: the strip is drawn in the conversation. */
function renderComposer({ batchActive = false }: { batchActive?: boolean } = {}) {
  return render(
    <>
      <MessageList />
      <Composer
        agents={agentsBody()}
        config={{ models: [{ id: 1, name: 'model-1', serverId: 1, serverName: 'lab' }] }}
        batch={{ active: batchActive }}
      />
    </>,
  )
}

/** A store write the composer must see: outside `act`, the render never follows it. */
function write(run: () => void): void {
  act(run)
}

/** Stages the way the composer does: type it, attach what travels with it, stage. */
function stage(text: string, images: ChatImage[] = []): void {
  write(() => {
    composer().setDraft(text)
    for (const entry of images) composer().addImage(entry)
  })
  write(() => {
    expect(stageDraft(useChatStore.getState().busy())).toBe(true)
  })
}

function strip(): HTMLElement {
  return screen.getByTestId('composer-staged-strip')
}

function row(ordinal: number): HTMLElement {
  return screen.getByTestId(`staged-message-${ordinal}`)
}

function rowText(ordinal: number): string {
  return (row(ordinal).textContent ?? '').trim()
}

function pullButton(ordinal: number): HTMLElement {
  return within(row(ordinal)).getByRole('button', {
    name: `Pull staged message ${ordinal} back into the composer`,
  })
}

function removeButton(ordinal: number): HTMLElement {
  return within(row(ordinal)).getByRole('button', { name: `Remove staged message ${ordinal}` })
}

function stageButton(): HTMLElement {
  return screen.getByTestId('composer-stage')
}

function draftField(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function sendButton(): HTMLElement {
  return screen.getByTestId('composer-send')
}

/**
 * An image the send path's own schema accepts. The harness's `image()` is a
 * thumbnail fixture; a flush re-asks the backend's rule before it posts, so a row
 * that travels to the wire carries a data URL that decodes.
 */
function png(name: string): ChatImage {
  return { dataUrl: 'data:image/png;base64,AAAA', name, size: 3 }
}

function rowContents(): HTMLElement[] {
  return within(strip()).getAllByRole('listitem')
}

/**
 * The strip's read-only shape, asked the same way in both busy windows: the rows
 * are still drawn at full text with the images they carry, and both verbs are inert
 * with the reason in their title rather than gone.
 */
function assertReadOnlyStrip(): void {
  expect(rowContents()).toHaveLength(2)
  expect(rowText(1)).toBe('1first thought')
  expect(rowText(2)).toBe('2second thought')
  expect(within(row(2)).getAllByRole('button', { name: /^View / })).toHaveLength(1)

  for (const ordinal of [1, 2]) {
    for (const button of [removeButton(ordinal), pullButton(ordinal)]) {
      expect(button).toBeDisabled()
      // Disabled *and* saying why, rather than a mute refusal.
      expect(button.getAttribute('title')).toContain('no reply is streaming')
      expect(button.getAttribute('title')).toContain('no batch runs')
    }
  }
  // The Stage control is gated on the same answer, so a row cannot be added to a
  // strip that cannot be emptied.
  expect(stageButton()).toBeDisabled()
}

beforeEach(() => {
  resetChat()
  composer().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  composer().clear()
  resetChat()
  window.localStorage.clear()
})

describe('the strip renders the staged list in flush order', () => {
  it('draws three numbered rows, in order, with their text', () => {
    renderComposer()
    stage('first thought')
    stage('**second** thought')
    stage('third thought')

    expect(rowContents()).toHaveLength(3)
    expect([rowText(1), rowText(2), rowText(3)]).toEqual([
      '1first thought',
      '2second thought',
      '3third thought',
    ])
    // The text comes through the one markdown renderer, exactly as the draft
    // preview renders it — never raw text handed to the DOM.
    expect(row(2).querySelector('strong')?.textContent).toBe('second')
  })

  it('renumbers after a removal, because a number is a position', () => {
    renderComposer()
    stage('one')
    stage('two')
    stage('three')

    fireEvent.click(removeButton(1))

    expect(rowContents()).toHaveLength(2)
    expect(rowText(1)).toBe('1two')
    expect(rowText(2)).toBe('2three')
    expect(screen.queryByTestId('staged-message-3')).toBeNull()
  })

  it('marks a removal and a pull-back as acting on one named message', () => {
    renderComposer()
    stage('one')
    stage('two')

    // A list of identical "Remove" buttons would be unusable to a screen reader,
    // so each one names the message it acts on — and the two verbs never share a
    // name with each other or with a control elsewhere in the composer.
    const labels = [1, 2].flatMap((ordinal) => [
      removeButton(ordinal).getAttribute('aria-label') ?? '',
      pullButton(ordinal).getAttribute('aria-label') ?? '',
    ])
    expect(new Set(labels).size).toBe(4)
    expect(labels).toEqual([
      'Remove staged message 1',
      'Pull staged message 1 back into the composer',
      'Remove staged message 2',
      'Pull staged message 2 back into the composer',
    ])
    for (const ordinal of [1, 2]) {
      for (const button of [removeButton(ordinal), pullButton(ordinal)]) {
        // Icon-only, named like the rest of this composer: a glyph plus a title.
        expect(button.getAttribute('title')).toBeTruthy()
        expect(button.querySelectorAll('svg')).toHaveLength(1)
        expect(button.textContent).toBe('')
        // The phrase the pinned e2e spec finds the Send button by stays that
        // button's alone, whatever state the strip is in.
        expect(button.getAttribute('aria-label')).not.toContain('Send message')
        expect(button.getAttribute('title')).not.toContain('Send message')
      }
    }
  })

  it('draws one thumbnail per image, each naming its image', () => {
    renderComposer()
    stage('two mockups', [image('a.png', 1), image('b.png', 2)])

    const thumbs = within(row(1)).getAllByRole('button', { name: /^View / })
    expect(thumbs).toHaveLength(2)
    expect(thumbs.map((thumb) => thumb.querySelector('img')?.getAttribute('alt'))).toEqual([
      'a.png',
      'b.png',
    ])
    // One wording for one gesture across the pane, and distinct from the two verbs:
    // the thumbnail opens, the row's buttons act.
    expect(thumbs[0]?.getAttribute('aria-label')).toBe('View a.png at full size')
    expect(thumbs[0]?.getAttribute('aria-label')).not.toContain('Send message')
  })

  it('pulls one row back into the composer: its text and every image', () => {
    renderComposer()
    stage('one', [image('a.png', 1)])
    stage('two')

    fireEvent.click(pullButton(1))

    expect(rowContents()).toHaveLength(1)
    expect(rowText(1)).toBe('1two')
    expect(draftField().value).toBe('one')
    expect(composer().pendingImages.map((entry) => entry.name)).toEqual(['a.png'])
  })
})

describe('an empty strip occupies no space at all', () => {
  it('puts no strip element in the DOM', () => {
    renderComposer()

    expect(screen.queryByTestId('composer-staged-strip')).toBeNull()
    // The composer is exactly what it was: the empty state is still the empty
    // state, and the field and the action row are still there.
    expect(screen.getByTestId('composer')).toBeInTheDocument()
    expect(draftField()).toBeInTheDocument()
    expect(screen.getByTestId('composer-actions-row')).toBeInTheDocument()
  })

  it('appears the moment the strip holds a message', () => {
    renderComposer()
    expect(screen.queryByTestId('composer-staged-strip')).toBeNull()

    stage('a brief')

    expect(screen.getByTestId('composer-staged-strip')).toBeInTheDocument()
  })

  it('outlives the composer that drew it, because it is store state', () => {
    stubRoutes()
    const first = renderComposer()
    stage('a brief written before the glance')
    expect(screen.getByTestId('composer-staged-strip')).toBeInTheDocument()

    // The WorkBench is hidden rather than unmounted when the other tab is open, and
    // a strip held in component state would not survive even that. Unmounting and
    // mounting again is the harsher question: the rows come back, in order.
    first.unmount()
    renderComposer()

    expect(rowContents()).toHaveLength(1)
    expect(rowText(1)).toBe('1a brief written before the glance')
  })

  it('changes nothing about how the transcript renders', () => {
    write(() =>
      useChatStore.setState({
        messages: [
          { id: 'm1', role: 'user', raw: 'asked', streaming: false, images: [] },
          { ...emptyAssistant('m2'), raw: 'answered', streaming: false },
        ],
      }),
    )
    stubRoutes()
    const before = useChatStore.getState().messages
    renderComposer()

    stage('a staged thought')

    // Nothing that reads `messages` sees a row: the thread is byte-identical, and
    // the strip is drawn beside the cards, never among them.
    expect(useChatStore.getState().messages).toEqual(before)
    expect(composer().staged).toHaveLength(1)
  })
})

describe('the strip reads at the end of the conversation flow', () => {
  it('renders after the cards and before the draft preview', async () => {
    write(() =>
      useChatStore.setState({
        messages: [{ id: 'm1', role: 'user', raw: 'asked', streaming: false, images: [] }],
      }),
    )
    renderComposer()
    stage('a staged thought')
    write(() => composer().setDraft('a draft'))
    await waitFor(() => expect(screen.getByTestId('composer-draft-preview')).toBeInTheDocument())

    const panel = screen.getByTestId('conversation-panel')
    const stripEl = strip()
    const draftEl = screen.getByTestId('composer-draft-preview')
    // The order they will be sent in, and the place they will be sent from: the end
    // of the transcript, inside the conversation pane and not the composer.
    expect(panel).toContainElement(stripEl)
    expect(panel).toContainElement(draftEl)
    expect(stripEl.compareDocumentPosition(draftEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      screen.getByTestId('message-card-1').compareDocumentPosition(stripEl) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByTestId('composer')).not.toContainElement(stripEl)
  })

  it('opens a lightbox from a row thumbnail', async () => {
    renderComposer()
    stage('two mockups', [image('one.png', 1), image('two.png', 2)])

    fireEvent.click(within(row(1)).getByRole('button', { name: 'View two.png at full size' }))

    // The same full-size lightbox a sent turn's thumbnails open.
    const shown = await screen.findByTestId('image-lightbox')
    expect(within(shown).getByRole('img')).toHaveAttribute('alt', 'two.png')
  })
})

describe('the strip is read-only, never hidden, while the composer is shut', () => {
  // The two windows the composer is shut in. A lot is entered the way the browser
  // reaches it — the strip is filled while the composer is open, and the lot is
  // launched on top of it, which a non-empty strip neither joins nor blocks.
  it('keeps every row at full text and shuts both verbs while a reply streams', () => {
    renderComposer()
    stage('first thought')
    stage('second thought', [image('a.png', 1)])
    write(() => useChatStore.setState({ phase: 'answering' }))

    assertReadOnlyStrip()
  })

  it('keeps every row at full text and shuts both verbs while a batch owns the conversation', () => {
    const view = renderComposer()
    stage('first thought')
    stage('second thought', [image('a.png', 1)])
    // A lot is entered the way the browser reaches it: the strip is filled while
    // the composer is open, and the lot is launched on top of it. The lot's flag
    // reaches the rows through the chat store, and the Stage button through the
    // composer's own prop — the same pair the browser holds mid-lot.
    act(() => {
      useChatStore.getState().setLotActive(true)
      view.rerender(
        <>
          <MessageList />
          <Composer
            agents={agentsBody()}
            config={{ models: [{ id: 1, name: 'model-1', serverId: 1, serverName: 'lab' }] }}
            batch={{ active: true }}
          />
        </>,
      )
    })

    assertReadOnlyStrip()
  })

  it('looks like nothing in flight: no spinner, no badge, no stream marker', () => {
    renderComposer()
    stage('a staged thought')
    write(() => useChatStore.setState({ phase: 'answering' }))

    // The strip says nothing about a turn it is not part of: no progress element,
    // no busy marker, and no status line — the only thing it ever announces is a
    // row the flush would refuse over, and there is none here.
    expect(strip().querySelector('.MuiCircularProgress-root')).toBeNull()
    expect(strip().querySelector('[aria-busy]')).toBeNull()
    expect(strip().querySelector('[role="status"]')).toBeNull()
    expect(within(strip()).queryAllByRole('alert')).toHaveLength(0)
  })

  it('comes back live when the conversation is idle again', () => {
    renderComposer()
    stage('a staged thought')
    write(() => useChatStore.setState({ phase: 'answering' }))
    expect(removeButton(1)).toBeDisabled()

    write(() => useChatStore.setState({ phase: 'idle' }))
    expect(removeButton(1)).toBeEnabled()
    expect(pullButton(1)).toBeEnabled()
  })
})

describe('a row the flush would be refused over is named', () => {
  // Looks non-empty in the strip; the server strips the run and receives
  // nothing, which is the blank user turn it rejects as a whole request.
  const BLANK = run('im_start')

  function refusalOf(raw: string): string | null {
    return flushGateReason({ raw, images: [] })
  }

  it('renders the verdict’s own sentence, announced, on that row alone', () => {
    renderComposer()
    stage('a good brief')
    stage(BLANK)
    stage('another good brief')

    // The announced line is the marking: one row carries it, and it is the row the
    // flush's own verdict names — so a row and a refused send cannot disagree.
    const marked = [1, 2, 3].filter((ordinal) => within(row(ordinal)).queryByRole('alert'))
    expect(marked).toEqual([2])

    const line = within(row(2)).getByRole('alert')
    // The verdict's own words, not a second copy of the rule.
    expect(line.textContent).toContain(refusalOf(BLANK) ?? '')
  })

  it('marks the row by more than colour alone', () => {
    // A heavier edge and a glyph travel with the marking, so it survives a reader
    // who cannot tell the two colours apart.
    renderComposer()
    stage('a good brief')
    stage(BLANK)

    const refused = getComputedStyle(row(2)).borderLeftWidth
    const good = getComputedStyle(row(1)).borderLeftWidth
    expect(parseFloat(refused)).toBeGreaterThan(parseFloat(good))
    expect(within(row(2)).getByRole('alert').querySelectorAll('svg')).toHaveLength(1)
  })

  it('clears the marking when the row is removed', () => {
    renderComposer()
    stage('a good brief')
    stage(BLANK)
    expect(within(row(2)).queryByRole('alert')).not.toBeNull()

    fireEvent.click(removeButton(2))

    expect(rowContents()).toHaveLength(1)
    expect(within(row(1)).queryByRole('alert')).toBeNull()
  })

  it('clears the marking when the row is fixed in the composer and restaged', () => {
    renderComposer()
    stage(BLANK)
    expect(within(row(1)).queryByRole('alert')).not.toBeNull()

    fireEvent.click(pullButton(1))
    expect(screen.queryByTestId('composer-staged-strip')).toBeNull()

    stage('now it says something')
    expect(rowContents()).toHaveLength(1)
    expect(within(row(1)).queryByRole('alert')).toBeNull()
  })

  it('never marks an image-only message, whose text legitimately arrives empty', () => {
    renderComposer()
    stage('', [image('mockup.png', 1)])

    expect(within(row(1)).queryByRole('alert')).toBeNull()
  })
})

describe('a long strip costs the composer nothing', () => {
  it('leaves the textarea and the action row their own sizes', () => {
    renderComposer()
    for (let index = 0; index < 20; index += 1) stage(`message ${index + 1}`)

    // The strip is not in the composer at all: twenty rows cannot push the field
    // or the button row out of the pane — the conversation pane is the scroller.
    expect(screen.getAllByTestId('composer-draft')).toHaveLength(1)
    expect(screen.getAllByTestId('composer-actions-row')).toHaveLength(1)
    expect(screen.getAllByTestId('composer')).toHaveLength(1)
    expect(screen.getByTestId('conversation-panel')).toContainElement(strip())
  })
})

describe('one flush, one turn, one connection', () => {
  it('sends every staged row and the draft in one request, in order', async () => {
    const calls = stubRoutes()
    renderComposer()
    stage('first staged')
    stage('second staged')
    write(() => composer().setDraft('the draft'))

    fireEvent.click(sendButton())
    await waitFor(() => expect(chatPosts(calls)).toHaveLength(1))

    // One stream for the whole set: three user turns, one request, and the strip is
    // spent — its rows are in the conversation now, not waiting above it.
    expect(chatPosts(calls)).toHaveLength(1)
    const body = chatPosts(calls)[0]?.body as { messages: { content: string }[] }
    expect(body.messages.map((message) => message.content)).toEqual([
      'first staged',
      'second staged',
      'the draft',
    ])
    expect(composer().staged).toHaveLength(0)
    expect(useChatStore.getState().messages.map((message) => message.raw)).toEqual([
      'first staged',
      'second staged',
      'the draft',
      '',
    ])
  })

  it('carries a staged image on its own message, and the composer’s on the draft', async () => {
    const calls = stubRoutes()
    renderComposer()
    stage('the message that carries the mockup', [png('mockup.png')])
    stage('the message that carries nothing')

    fireEvent.click(sendButton())
    await waitFor(() => expect(chatPosts(calls)).toHaveLength(1))

    const body = chatPosts(calls)[0]?.body as { messages: { content: unknown }[] }
    const partsOf = (message: { content: unknown } | undefined): unknown[] =>
      Array.isArray(message?.content)
        ? message.content.filter((part) => (part as { type?: string }).type === 'image_url')
        : []
    expect(partsOf(body.messages[0])).toHaveLength(1)
    expect(body.messages[1]).toEqual({
      role: 'user',
      content: 'the message that carries nothing',
    })
  })

  it('blocks the whole flush on one row that would arrive empty, and names it', async () => {
    const calls = stubRoutes()
    renderComposer()
    stage('a good brief')
    stage(run('im_start'))
    stage('another good brief')

    fireEvent.click(sendButton())

    const line = await screen.findByTestId('composer-error')
    expect(line.textContent).toContain('Nothing was sent')
    expect(line.textContent).toContain('message 2')
    // All-or-nothing: nothing moved, and the row is still marked off the same verdict.
    expect(chatPosts(calls)).toHaveLength(0)
    expect(rowContents()).toHaveLength(3)
    expect(within(row(2)).getByRole('alert')).toBeInTheDocument()
  })

  it('opens no stream for a stage, and none for the strip’s two verbs', () => {
    const calls = stubRoutes()
    renderComposer()
    stage('staged before anything else')
    fireEvent.click(pullButton(1))
    stage('staged again')
    fireEvent.click(removeButton(1))

    expect(chatPosts(calls)).toHaveLength(0)
    expect(useChatStore.getState().phase).toBe('idle')
  })
})

describe('the Stage control', () => {
  it('is the visible half of the chord, and says so', () => {
    renderComposer()
    expect(stageButton()).toBeDisabled()
    expect(stageButton().getAttribute('title')).toContain('Write a message to stage it first')

    write(() => composer().setDraft('a brief'))
    expect(stageButton()).toBeEnabled()
    expect(stageButton().getAttribute('title')).toContain('Ctrl+Enter')
  })

  it('is inert while the composer is shut, with the reason in its title', () => {
    renderComposer()
    write(() => composer().setDraft('a brief'))
    write(() => useChatStore.setState({ phase: 'answering' }))

    expect(stageButton()).toBeDisabled()
    expect(stageButton().getAttribute('title')).toContain('no reply is streaming')
  })
})
