import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import {
  dropStagedRow,
  pullStagedRowBack,
  stageDraft,
} from '../src/features/workbench/composer/use-composer-staging'
import { MessageList } from '../src/features/workbench/conversation/MessageList'
import { MAX_FLUSH_IMAGES, MAX_IMAGE_BYTES, humanFileSize } from '../src/shared/api/schema/chat'
import { tr } from '../src/shared/i18n'
import { conversationMarkdown } from '../src/shared/domain/chat-message'
import { conversationJson } from '../src/features/workbench/composer/session-file'
import { flushImageCount, useComposerStore, type StagedRow } from '../src/store/composer'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { chatPosts, image, resetChat, stubRoutes } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type { ChatImage } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// The strip: messages the composer has accepted but no turn has carried.
//
// It is input state of the same order as the draft — per tab, per conversation,
// never part of the thread, never a request — so the cases here assert the state
// machine and nothing about rendering: a stage moves the draft (with its images)
// to the end of the strip and opens no stream; a row is removed or pulled back by
// its id; and the image budget bounds the request a flush would make, counted over
// the strip plus the composer and refused as an image is added.
//
// The original's structural half — reading the component's source for its wording,
// its absence of a route and its absence of a second renderer — is not ported as
// source-reading. The route and the stream are asserted as *behaviour* (no request
// reaches the wire, the phase never moves), and the wording as the accessible names
// the strip renders.
// ---------------------------------------------------------------------------

const composer = () => useComposerStore.getState()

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

function renderComposer(): void {
  // The staged rows are drawn in the conversation pane, so both surfaces of the
  // right column are mounted — that is the pair the browser holds.
  render(
    <>
      <MessageList />
      <Composer
        agents={agentsBody()}
        config={{
          models: [
            { id: 1, name: 'model-1', serverId: 1, serverName: 'lab', supportsVision: true },
          ],
        }}
        batch={{ active: false }}
      />
    </>,
  )
}

/** A store write the composer must see. */
function write(run: () => void): void {
  act(run)
}

/** The composer's own busy answer, which is what every staging verb is gated on. */
function busy(): boolean {
  return useChatStore.getState().busy()
}

function typeDraft(text: string): void {
  write(() => composer().setDraft(text))
}

function attachImage(entry: ChatImage): void {
  write(() => composer().addImage(entry))
}

function stage(text: string): boolean {
  typeDraft(text)
  let moved = false
  write(() => {
    moved = stageDraft(busy())
  })
  return moved
}

function pendingNames(): string[] {
  return composer().pendingImages.map((row) => row.name)
}

function stagedTexts(): string[] {
  return composer().staged.map((row) => row.raw)
}

// One real File through the real FileReader — the path the attach verb takes. The
// reader's load event is a macrotask, so the wait is polled rather than flushed.
async function attach(name: string, byte = 0): Promise<boolean> {
  const bytes = new Uint8Array([byte, byte + 1, byte + 2, byte + 3])
  fireEvent.change(screen.getByTestId('composer-image-input'), {
    target: { files: [new File([bytes], name, { type: 'image/png' })] },
  })
  try {
    await waitFor(() => expect(pendingNames()).toContain(name))
    return true
  } catch {
    return false
  }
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

describe('a stage moves the draft to the end of the strip', () => {
  it('appends a row after the ones already there, and opens no request', () => {
    const calls = stubRoutes()
    expect(stage('first thought')).toBe(true)
    expect(stagedTexts()).toEqual(['first thought'])

    expect(stage('second thought')).toBe(true)

    expect(stagedTexts()).toEqual(['first thought', 'second thought'])
    // Order is the flush order, and the rows are addressed by an id each.
    const [first, second] = composer().staged
    expect(first?.id).toBeTruthy()
    expect(first?.id).not.toBe(second?.id)
    // Nothing about a stage is a turn: no request, no stream, no clock.
    expect(chatPosts(calls)).toHaveLength(0)
    expect(useChatStore.getState().phase).toBe('idle')
    expect(useChatStore.getState().session.startedAt).toBe(0)
  })

  it('carries the composer’s images onto the row and empties the composer', () => {
    stubRoutes()
    attachImage(image('one.png', 0))
    attachImage(image('two.png', 10))
    typeDraft('two mockups')

    let moved = false
    write(() => {
      moved = stageDraft(busy())
    })
    expect(moved).toBe(true)

    expect(composer().staged).toHaveLength(1)
    const row = composer().staged[0] as StagedRow
    expect(row.raw).toBe('two mockups')
    // A staged row is what a user message is: no stream, and its own images.
    expect(row.role).toBe('user')
    expect(row.streaming).toBe(false)
    expect(row.images.map((entry) => entry.name)).toEqual(['one.png', 'two.png'])

    // The composer is empty again: text, images, and the preview that mirrored them.
    expect(composer().draft).toBe('')
    expect(composer().previewRaw).toBe('')
    expect(composer().pendingImages).toEqual([])
  })

  it('stages an image-only draft', () => {
    stubRoutes()
    attachImage(image('only.png', 0))

    let moved = false
    write(() => {
      moved = stageDraft(busy())
    })

    expect(moved).toBe(true)
    expect(composer().staged).toHaveLength(1)
    expect(composer().staged[0]?.raw).toBe('')
    expect(composer().staged[0]?.images.map((entry) => entry.name)).toEqual(['only.png'])
    expect(composer().pendingImages).toEqual([])
  })

  it('does nothing at all for an empty draft with no image', () => {
    const calls = stubRoutes()
    write(() => useChatStore.setState({ error: null }))

    expect(stage('')).toBe(false)
    expect(composer().staged).toEqual([])
    expect(useChatStore.getState().error).toBeNull()
    expect(chatPosts(calls)).toHaveLength(0)
  })

  it('keeps the row’s text raw, exactly as typed, for the one renderer to cut', () => {
    stubRoutes()
    stage('  **bold**  ')

    // The row holds the trimmed text and no pre-rendered HTML: the strip renders it
    // through the same markdown seam a sent turn uses, so the state and the render
    // cannot hold two copies of one message.
    expect(composer().staged[0]?.raw).toBe('**bold**')
    expect('html' in (composer().staged[0] as object)).toBe(false)
  })
})

describe('a staged message is not the conversation', () => {
  it('leaves the transcript, the markdown copy and the session file alone', () => {
    stubRoutes()
    write(() =>
      useChatStore.setState({
        messages: [{ id: 'm1', role: 'user', raw: 'already sent', streaming: false, images: [] }],
      }),
    )
    const before = useChatStore.getState().messages

    stage('still staged')

    expect(useChatStore.getState().messages).toEqual(before)
    // The two serializers read the thread, and a row is not in the thread.
    expect(conversationMarkdown(useChatStore.getState().messages)).toBe('## user\n\nalready sent')
    expect(conversationMarkdown(useChatStore.getState().messages)).not.toContain('still staged')
    const doc = conversationJson(useChatStore.getState().messages, 'code')
    expect(doc.messages.map((item) => item.content)).toEqual(['already sent'])
    expect(JSON.stringify(doc)).not.toContain('still staged')
  })
})

describe('the strip is read-only while the conversation is busy', () => {
  function withOneRow(): string {
    stubRoutes()
    stage('staged thought')
    write(() => useChatStore.setState({ error: null }))
    return composer().staged[0]?.id ?? ''
  }

  function assertUntouched(id: string): void {
    expect(composer().staged).toHaveLength(1)
    expect(composer().staged[0]?.id).toBe(id)
    expect(composer().staged[0]?.raw).toBe('staged thought')
  }

  it('refuses a stage while a reply streams', () => {
    const id = withOneRow()
    write(() => useChatStore.setState({ phase: 'answering' }))
    typeDraft('typed mid-reply')

    let moved = false
    write(() => {
      moved = stageDraft(busy())
    })
    expect(moved).toBe(false)
    assertUntouched(id)
    // The draft is untouched too: a refused stage moves nothing.
    expect(composer().draft).toBe('typed mid-reply')
  })

  it('refuses a stage while a batch owns the conversation', () => {
    const id = withOneRow()
    write(() => useChatStore.setState({ lotActive: true }))
    typeDraft('typed mid-lot')

    let moved = false
    write(() => {
      moved = stageDraft(busy())
    })
    expect(moved).toBe(false)
    assertUntouched(id)
    expect(composer().draft).toBe('typed mid-lot')
  })

  it('refuses a remove and a pull-back in both busy windows', () => {
    const id = withOneRow()
    const phases = [
      () => useChatStore.setState({ phase: 'answering' }),
      () => useChatStore.setState({ phase: 'idle', lotActive: true }),
    ]
    for (const enter of phases) {
      write(enter)
      let removed = false
      let pulled = false
      write(() => {
        removed = dropStagedRow(id, busy())
        pulled = pullStagedRowBack(id, busy())
      })
      expect(removed).toBe(false)
      expect(pulled).toBe(false)
      assertUntouched(id)
      expect(composer().draft).toBe('')
      expect(composer().pendingImages).toEqual([])
      write(() => useChatStore.setState({ phase: 'idle', lotActive: false }))
    }
  })
})

describe('a row is removed and pulled back by its id', () => {
  function stageThree(): string[] {
    stubRoutes()
    for (const text of ['one', 'two', 'three']) stage(text)
    return composer().staged.map((row) => row.id)
  }

  it('drops exactly the row named, keeping the rest in order', () => {
    const [first, second, third] = stageThree()
    let removed = false
    write(() => {
      removed = dropStagedRow(second as string, busy())
    })
    expect(removed).toBe(true)
    expect(composer().staged.map((row) => row.id)).toEqual([first, third])
    expect(stagedTexts()).toEqual(['one', 'three'])

    // An id the strip no longer holds (a second click) touches nothing.
    let again = true
    write(() => {
      again = dropStagedRow(second as string, busy())
    })
    expect(again).toBe(false)
    expect(composer().staged).toHaveLength(2)
  })

  it('pulls a row back into the composer: its text and all its images', () => {
    stageThree()
    const ids = composer().staged.map((row) => row.id)
    // Give the middle row two images, the way a staged mockup set carries them.
    write(() =>
      useComposerStore.setState((state) => ({
        staged: state.staged.map((row, index) =>
          index === 1 ? { ...row, images: [image('a.png', 1), image('b.png', 2)] } : row,
        ),
      })),
    )

    let pulled = false
    write(() => {
      pulled = pullStagedRowBack(ids[1] as string, busy())
    })
    expect(pulled).toBe(true)

    expect(composer().staged.map((row) => row.id)).toEqual([ids[0], ids[2]])
    expect(composer().draft).toBe('two')
    expect(pendingNames()).toEqual(['a.png', 'b.png'])
  })

  it('appends a pulled-back row’s images after the composer’s own', () => {
    stubRoutes()
    stage('staged')
    const id = composer().staged[0]?.id as string
    write(() =>
      useComposerStore.setState((state) => ({
        staged: state.staged.map((row) => ({ ...row, images: [image('staged.png', 1)] })),
        pendingImages: [image('composer.png', 2)],
      })),
    )

    write(() => {
      pullStagedRowBack(id, busy())
    })

    expect(pendingNames()).toEqual(['composer.png', 'staged.png'])
    // A transfer, not an addition: the budget it was already inside still holds.
    expect(useChatStore.getState().error).toBeNull()
  })
})

describe('the strip offers no verb and no field this lot did not ask for', () => {
  it('offers no re-ordering verb: order is the flush order, and only that', () => {
    const api = composer()
    // Whole names, not substrings: `removeStagedRow` legitimately carries "move".
    const reordering = Object.keys(api).filter((name) =>
      /^(reorder|sortStaged|moveStaged|moveRow|moveUp|moveDown|swapStaged)/.test(name),
    )
    expect(reordering).toEqual([])
    // The three verbs that exist are the three the lot asked for, and nothing
    // beside them acts on a row's position.
    expect(typeof api.addStagedRow).toBe('function')
    expect(typeof api.removeStagedRow).toBe('function')
    expect(typeof api.pullBackStagedRow).toBe('function')
  })

  it('names a staged message as waiting, never as reaching the reply in flight', () => {
    // Staging is refused while a reply streams, so no string may suggest that a
    // staged message joins the turn in flight. What is read here is the pair of
    // accessible names the feature renders, not a source file.
    stubRoutes()
    stage('a staged thought')
    renderComposer()

    const strip = screen.getByTestId('composer-staged-strip')
    const stageButton = screen.getByTestId('composer-stage')
    expect(strip).toHaveAccessibleName('Staged messages (not sent yet)')
    expect(stageButton).toHaveAccessibleName('Stage the draft as a message not yet sent')
    for (const name of [
      strip.getAttribute('aria-label') ?? '',
      stageButton.getAttribute('aria-label') ?? '',
      stageButton.getAttribute('title') ?? '',
    ]) {
      const words = name.toLowerCase()
      for (const word of ['steer', 'inject', 'while it answers', 'into the running']) {
        expect(words).not.toContain(word)
      }
    }
  })

  it('stages no per-message agent, model or folder choice', () => {
    stubRoutes()
    stage('one brief')

    // A row is what a user message is plus the id that addresses it. Anything that
    // named an agent, a model or a folder here would be a per-message choice this
    // feature deliberately does not have — one flush runs as one agent, in one
    // folder, on one connection.
    expect(Object.keys(composer().staged[0] as StagedRow).sort()).toEqual([
      'id',
      'images',
      'raw',
      'role',
      'streaming',
    ])
  })
})

describe('the image budget bounds the request a flush would make', () => {
  it('is a named constant, not a literal at the call site', () => {
    expect(MAX_FLUSH_IMAGES).toBe(6)
  })

  it('refuses the seventh image with a sentence naming the budget and the count', async () => {
    stubRoutes()
    renderComposer()
    for (let index = 0; index < MAX_FLUSH_IMAGES; index += 1) {
      expect(await attach(`image-${index}.png`, index * 10)).toBe(true)
    }
    expect(composer().pendingImages).toHaveLength(MAX_FLUSH_IMAGES)

    expect(await attach('seventh.png', 90)).toBe(false)

    const line = await screen.findByTestId('composer-error')
    expect(line.textContent).toContain(String(MAX_FLUSH_IMAGES))
    expect(line.textContent).toContain('7 images')
    // Nothing changed: the six already attached are still there.
    expect(pendingNames()).toEqual([
      'image-0.png',
      'image-1.png',
      'image-2.png',
      'image-3.png',
      'image-4.png',
      'image-5.png',
    ])
  })

  it('counts the strip’s images too, because a flush would carry them', async () => {
    stubRoutes()
    renderComposer()
    expect(await attach('one.png', 0)).toBe(true)
    expect(await attach('two.png', 10)).toBe(true)
    expect(stage('a brief with two mockups')).toBe(true)

    // Four more fit; the fifth would be the seventh image of the set.
    for (let index = 0; index < 4; index += 1) {
      expect(await attach(`filler-${index}.png`, 20 + index)).toBe(true)
    }
    expect(composer().pendingImages).toHaveLength(4)
    expect(flushImageCount(composer().pendingImages, composer().staged)).toBe(MAX_FLUSH_IMAGES)

    expect(await attach('extra.png', 90)).toBe(false)
    const line = await screen.findByTestId('composer-error')
    expect(line.textContent).toContain('7 images')
    expect(line.textContent).toContain(String(MAX_FLUSH_IMAGES))
    expect(composer().pendingImages).toHaveLength(4)
  })

  it('leaves the per-image size limit exactly where it was', async () => {
    stubRoutes()
    renderComposer()
    const huge = new File([new Uint8Array([1])], 'huge.png', { type: 'image/png' })
    // Pretend the file is oversized without allocating ten megabytes.
    Object.defineProperty(huge, 'size', { value: 10 * 1024 * 1024 + 1 })
    fireEvent.change(screen.getByTestId('composer-image-input'), { target: { files: [huge] } })

    const line = await screen.findByTestId('composer-error')
    expect(line.textContent).toContain(
      tr('workbench.composer.imageTooLarge', {
        size: humanFileSize(10 * 1024 * 1024 + 1),
        max: humanFileSize(MAX_IMAGE_BYTES),
      }),
    )
    // Not the budget sentence: this is the per-image size limit, not the count.
    expect(line.textContent).not.toBe(
      tr('workbench.composer.imageBudget', { wouldBe: 7, max: MAX_FLUSH_IMAGES }),
    )
    expect(composer().pendingImages).toEqual([])
  })
})
