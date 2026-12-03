import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { DRAFT_PREVIEW_DELAY_MS } from '../src/features/workbench/composer/Composer'
import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { Providers } from '../src/app/providers'
import { useAgentsStore } from '../src/store/agents'
import { emptyAssistant, useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { resetChat } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type { Bullet } from '../src/features/workbench/composer/bullet-rules'

// ---------------------------------------------------------------------------
// Three surfaces of the composer that are its own, and asserted nowhere else.
//
//   * the **whole-conversation copy** button — the transcript's own chip copies
//     one reply (FE-22); this one answers about the thread, as markdown;
//   * the **draft preview** — the draft mirrored as rendered markdown, so what is
//     previewed is exactly what is sent, and the mirror is debounced rather than
//     re-cut on every keystroke. It is drawn at the end of the conversation flow,
//     not under the field, so the composer keeps its whole height for the draft.
//   * the **draft focus** — a memory bullet appends to the draft and puts the
//     caret back in the textarea, through this feature's own ref and not a global
//     registry. The registration card a bullet opens is the composer's own view
//     state, so its cases live with the bullets (`promptHelpers.test.tsx`).
// ---------------------------------------------------------------------------

const CLIPBOARD_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

function stubClipboard(impl: (text: string) => Promise<void> | undefined) {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText: vi.fn(impl) },
    configurable: true,
  })
  return globalThis.navigator.clipboard.writeText as unknown as ReturnType<typeof vi.fn>
}

function unstubClipboard() {
  if (CLIPBOARD_DESCRIPTOR) {
    Object.defineProperty(globalThis.navigator, 'clipboard', CLIPBOARD_DESCRIPTOR)
  } else {
    Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  }
}

const agents: AgentsPayload = {
  agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'model-1' }],
}

function renderComposer({ bullets = [] }: { bullets?: readonly Bullet[] } = {}) {
  // The registration card a bullet opens writes through Query, so the composer is
  // mounted inside the provider tree the app gives it. The conversation pane is
  // mounted beside it because that is where the draft preview is drawn.
  return render(
    <Providers>
      <MessageList />
      <Composer
        agents={agents}
        config={{ models: [] }}
        batch={{ active: false }}
        bullets={bullets}
      />
    </Providers>,
  )
}

function draftField(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function copyButton(): HTMLElement {
  return screen.getByTestId('composer-copy')
}

function preview(): HTMLElement | null {
  return screen.queryByTestId('composer-draft-preview')
}

/** Lets the preview's debounce elapse. */
async function previewSettled(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, DRAFT_PREVIEW_DELAY_MS + 10))
  })
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
})

afterEach(() => {
  cleanup()
  unstubClipboard()
  useComposerStore.getState().clear()
  resetChat()
})

describe('the whole-conversation copy button', () => {
  it('copies every turn as markdown, in conversation order', async () => {
    const writeText = stubClipboard(async () => {})
    useChatStore.setState({
      messages: [
        { id: 'm1', role: 'user', raw: 'the question', streaming: false, images: [] },
        { ...emptyAssistant('m2'), raw: 'the answer' },
      ],
    })
    renderComposer()

    expect(copyButton()).toBeEnabled()
    fireEvent.click(copyButton())
    await act(async () => {})

    const text = writeText.mock.calls[0]?.[0] ?? ''
    expect(text).toContain('## user')
    expect(text).toContain('the question')
    expect(text).toContain('## assistant')
    expect(text).toContain('the answer')
    expect(text.indexOf('the question')).toBeLessThan(text.indexOf('the answer'))
  })

  it('names an attached image rather than inventing a thumbnail', async () => {
    const writeText = stubClipboard(async () => {})
    useChatStore.setState({
      messages: [
        {
          id: 'm1',
          role: 'user',
          raw: 'look at this',
          streaming: false,
          images: [{ dataUrl: 'data:image/png;base64,AAAA', name: 'mockup.png', size: 3 }],
        },
      ],
    })
    renderComposer()

    fireEvent.click(copyButton())
    await act(async () => {})

    expect(writeText.mock.calls[0]?.[0]).toContain('*[image: mockup.png]*')
  })

  // A running lot owns the conversation, and its thread is not the user's to copy
  // out of band: the button is inert for the whole lot.
  it('is inert with no thread, and while a batch runs', () => {
    stubClipboard(async () => {})
    renderComposer()
    expect(copyButton()).toBeDisabled()

    cleanup()
    useChatStore.setState({
      messages: [{ id: 'm1', role: 'user', raw: 'ask', streaming: false, images: [] }],
    })
    render(<Composer agents={agents} config={{ models: [] }} batch={{ active: true }} />)
    expect(copyButton()).toBeDisabled()
  })
})

describe('the draft preview', () => {
  it('mirrors the draft as rendered markdown', async () => {
    stubClipboard(async () => {})
    renderComposer()
    expect(preview()).toBeNull()

    fireEvent.change(draftField(), { target: { value: '**bold** and a [link](http://x)' } })
    await previewSettled()

    const shown = preview()
    expect(shown).not.toBeNull()
    expect(shown?.querySelector('strong')?.textContent).toBe('bold')
    expect(shown?.querySelector('a')?.getAttribute('href')).toBe('http://x')
    expect(shown).toHaveAccessibleName('Message preview (not sent yet)')
  })

  // Whitespace only is nothing to preview, and the preview is not a second copy of
  // the draft: it renders the trimmed text.
  it('renders nothing for a draft of whitespace', async () => {
    stubClipboard(async () => {})
    renderComposer()

    fireEvent.change(draftField(), { target: { value: '   \n  ' } })
    await previewSettled()

    expect(preview()).toBeNull()
  })

  // The mirror is debounced: a burst of keystrokes re-cuts the markdown once, not
  // once per character.
  it('waits for the keystrokes to stop before re-cutting', async () => {
    stubClipboard(async () => {})
    renderComposer()

    fireEvent.change(draftField(), { target: { value: 'one' } })
    expect(preview()).toBeNull()

    fireEvent.change(draftField(), { target: { value: 'one two' } })
    await previewSettled()

    expect(preview()?.textContent?.trim()).toBe('one two')
    expect(useComposerStore.getState().previewRaw).toBe('one two')
  })

  it('goes away when the draft does', async () => {
    stubClipboard(async () => {})
    renderComposer()
    fireEvent.change(draftField(), { target: { value: 'a thought' } })
    await previewSettled()
    expect(preview()).not.toBeNull()

    fireEvent.change(draftField(), { target: { value: '' } })
    await previewSettled()
    expect(preview()).toBeNull()
  })
})

describe('Restart', () => {
  // Restart is the one verb that empties the composer as well as the thread, and
  // the chat store owns that sweep — so a batch's between-task wipe, which reaches
  // the same reset, cannot leave a strip behind.
  it('takes the draft, the images and the strip with the conversation', () => {
    stubClipboard(async () => {})
    useChatStore.setState({
      messages: [{ id: 'm1', role: 'user', raw: 'asked', streaming: false, images: [] }],
    })
    useComposerStore.getState().setDraft('a brief')
    useComposerStore.getState().addStagedRow('a staged row')
    useComposerStore.getState().addImage({
      dataUrl: 'data:image/png;base64,AAAA',
      name: 'a.png',
      size: 3,
    })
    renderComposer()

    fireEvent.click(screen.getByTestId('composer-restart'))

    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(useComposerStore.getState().draft).toBe('')
    expect(useComposerStore.getState().staged).toHaveLength(0)
    expect(useComposerStore.getState().pendingImages).toHaveLength(0)
  })

  it('is inert while the conversation holds nothing', () => {
    stubClipboard(async () => {})
    renderComposer()
    expect(screen.getByTestId('composer-restart')).toBeDisabled()
  })
})

describe('the draft focus', () => {
  const bullets: Bullet[] = [{ id: 7, color: '#808080', content: 'Always run the suite.' }]

  it('a bullet appends to the draft and puts the caret back in the textarea', async () => {
    stubClipboard(async () => {})
    renderComposer({ bullets })

    // What a click on the bullet really does: focus lands on the affordance.
    const bullet = screen.getByRole('button', {
      name: 'Memory bullet 1 (edit with Ctrl+click)',
    })
    bullet.focus()
    expect(document.activeElement).toBe(bullet)

    fireEvent.click(bullet)

    await waitFor(() => expect(draftField().value).toBe('Always run the suite.'))
    await waitFor(() => expect(document.activeElement).toBe(draftField()))
  })

  // A second bullet joins the draft as its own paragraph, so the two never read as
  // one sentence — and a draft the user already typed keeps its text.
  it('joins an appended bullet with a blank line', async () => {
    stubClipboard(async () => {})
    useComposerStore.getState().setDraft('typed first')
    renderComposer({
      bullets: [
        { id: 7, color: '#808080', content: 'first' },
        { id: 8, color: '#808080', content: 'second' },
      ],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Memory bullet 1 (edit with Ctrl+click)' }))
    await waitFor(() => expect(draftField().value).toBe('typed first\n\nfirst'))
    fireEvent.click(screen.getByRole('button', { name: 'Memory bullet 2 (edit with Ctrl+click)' }))

    await waitFor(() => expect(draftField().value).toBe('typed first\n\nfirst\n\nsecond'))
  })

  // Ctrl/Cmd+click is the card's gesture, not the append's, and an empty bullet
  // has nothing to append. The card is the composer's own view state, so what is
  // observed here is that it opened — for the row that was clicked, by its id.
  it('opens the registration card instead of appending, for a Ctrl+click or an empty bullet', () => {
    stubClipboard(async () => {})
    renderComposer({
      bullets: [
        { id: 7, color: '#808080', content: 'filled' },
        { id: 8, color: '#808080', content: '' },
      ],
    })

    fireEvent.click(
      screen.getByRole('button', { name: 'Memory bullet 1 (edit with Ctrl+click)' }),
      { ctrlKey: true },
    )
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('Memory bullet 1')
    expect(screen.getByTestId('composer-draft')).toHaveValue('')

    // The card is modal, so the row comes back before the next gesture: an empty
    // bullet opens it on its own, and names **that** row.
    fireEvent.click(screen.getByTestId('composer-memory-cancel'))
    fireEvent.click(screen.getByRole('button', { name: 'Memory bullet 2 (empty — configure)' }))
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('Memory bullet 2')
    expect(useComposerStore.getState().draft).toBe('')
  })

  // With no bullets at all, the card is still reachable: the add control is the
  // only way in, and it opens a form for a row the store does not hold.
  it('offers an add control when the store holds no bullet', () => {
    stubClipboard(async () => {})
    renderComposer()

    fireEvent.click(screen.getByRole('button', { name: 'Add a memory bullet' }))
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('New memory bullet')
  })
})
