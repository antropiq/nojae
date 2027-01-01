import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import {
  attachRefusal,
  base64DecodedBytes,
  chatImageDataUrl,
  chatRequestBody,
  dataUrlRefusal,
  humanFileSize,
  IMAGE_ACCEPT,
  IMAGE_MIME_TYPES,
  isStrictBase64,
  MAX_FLUSH_IMAGES,
  MAX_IMAGE_BYTES,
} from '../src/shared/api/schema/chat'
import { tr } from '../src/shared/i18n'
import {
  flushImageCount,
  imageBudgetRefusal,
  useComposerStore,
  type StagedRow,
} from '../src/store/composer'
import { useAgentsStore } from '../src/store/agents'
import { resetChat } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type { ChatImage } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// The image rule, in one place.
//
// The backend declares its request bodies, and `ChatImageUrl` in
// `src/api/routes/inputs.py` is the validator this schema mirrors: `image_url.url`
// must match `data:image/<png|jpeg|webp|gif>;base64,…`, must decode as valid
// base64, and is capped at `MAX_CHAT_IMAGE_BYTES` **decoded** bytes. The frontend
// asks the same question before attaching, so the seventh image and the oversized
// one are refused where the user is attaching rather than after a round trip.
//
// Invariant 10: the mirror is a schema, not a comment, and this file is what holds
// it to the backend's rule.
// ---------------------------------------------------------------------------

// A base64 run decoding to exactly `bytes` bytes (no padding), so the cap can be
// asked at its boundary. `bytes` must be a multiple of 3.
function base64For(bytes: number): string {
  return 'A'.repeat((bytes * 4) / 3)
}

function dataUrl(mime = 'image/png', run = 'AAAA'): string {
  return `data:${mime};base64,${run}`
}

function image(name: string, byte = 0): ChatImage {
  return { dataUrl: dataUrl('image/png', `AAAA${byte}`), name, size: 4 }
}

function pendingNames(): string[] {
  return useComposerStore.getState().pendingImages.map((row) => row.name)
}

function chip(ordinal: number): HTMLElement {
  return screen.getByTestId(`composer-pending-image-${ordinal}`)
}

function errorLine(): HTMLElement {
  return screen.getByTestId('composer-error')
}

// One real File through the real FileReader — the path the attach verb takes. The
// reader's load event is a macrotask, so the wait is polled rather than flushed.
async function attach(file: File): Promise<void> {
  fireEvent.change(screen.getByTestId('composer-image-input'), {
    target: { files: [file] },
  })
}

async function attachPng(name: string, byte = 0): Promise<void> {
  const bytes = new Uint8Array([byte, byte + 1, byte + 2, byte + 3])
  await attach(new File([bytes], name, { type: 'image/png' }))
  await waitFor(() => expect(pendingNames()).toContain(name))
}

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

function renderComposer({ supportsVision = true }: { supportsVision?: boolean } = {}) {
  return render(
    <Composer
      agents={agentsBody()}
      config={{
        models: [{ id: 1, name: 'model-1', serverId: 1, serverName: 'lab', supportsVision }],
      }}
      batch={{ active: false }}
    />,
  )
}

function stagedRows(count: number): StagedRow[] {
  return Array.from({ length: count }, (_unused, index) => ({
    id: `staged-${index}`,
    role: 'user' as const,
    raw: `row ${index}`,
    streaming: false,
    images: [image(`${index}.png`)],
  }))
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  useComposerStore.getState().clear()
  resetChat()
})

describe('the schema mirrors the backend rule', () => {
  // The four mimes the validator's pattern accepts, and nothing else.
  it.each(IMAGE_MIME_TYPES)('accepts a %s data URL', (mime) => {
    expect(chatImageDataUrl.safeParse(dataUrl(mime)).success).toBe(true)
  })

  it('refuses a mime the validator does not match', () => {
    for (const mime of ['image/svg+xml', 'image/bmp', 'image/tiff', 'text/plain']) {
      expect(chatImageDataUrl.safeParse(dataUrl(mime)).success).toBe(false)
    }
  })

  // The pattern is anchored at both ends and demands the literal `;base64,`: a URL
  // that merely starts right, or carries a charset, is not a data URL of a
  // supported image.
  it('refuses a URL that only starts the right shape', () => {
    for (const url of [
      'http://example.com/a.png',
      'data:image/png;charset=utf-8;base64,AAAA',
      'data:image/png;base64,AAAA trailing',
      'data:image/png;base64,',
      'data:image/png;base64',
      'not a data url',
    ]) {
      expect(chatImageDataUrl.safeParse(url).success).toBe(false)
    }
    expect(chatImageDataUrl.safeParse(dataUrl('image/png')).success).toBe(true)
  })

  // The validator calls `b64decode(..., validate=True)`: the alphabet is strict, so
  // a URL-safe run (`-`/`_`) or a stray character is refused, not silently decoded.
  it('refuses a run that is not strict base64', () => {
    expect(isStrictBase64('AAAA')).toBe(true)
    expect(isStrictBase64('AA==')).toBe(true)
    expect(isStrictBase64('AAA=')).toBe(true)
    expect(isStrictBase64('A-_A')).toBe(false)
    expect(isStrictBase64('AA!A')).toBe(false)
    expect(isStrictBase64('A=A=')).toBe(false)
    // A length that cannot decode is refused by the decode, and here too.
    expect(isStrictBase64('AAA')).toBe(false)
    expect(chatImageDataUrl.safeParse(dataUrl('image/png', 'A-_A')).success).toBe(false)
    expect(chatImageDataUrl.safeParse(dataUrl('image/png', 'AAA')).success).toBe(false)
  })

  // The cap is on the **decoded** bytes — the same figure the backend measures with
  // a real decode — not on the base64 run, which is ~33 % larger.
  it('caps the decoded bytes, not the base64 run', () => {
    expect(base64DecodedBytes('AAAA')).toBe(3)
    expect(base64DecodedBytes('AAA=')).toBe(2)
    expect(base64DecodedBytes('AA==')).toBe(1)

    const atTheCap = dataUrl('image/png', base64For(MAX_IMAGE_BYTES - 1))
    const oneOver = dataUrl('image/png', base64For(MAX_IMAGE_BYTES + 2))
    expect(chatImageDataUrl.safeParse(atTheCap).success).toBe(true)
    expect(chatImageDataUrl.safeParse(oneOver).success).toBe(false)
    // The run is longer than the cap by a third, and still accepted: the figure
    // that matters is what it decodes to.
    expect(atTheCap.length).toBeGreaterThan(MAX_IMAGE_BYTES)
  })

  it('says which of the three answers it is refusing', () => {
    // The shape check is first, so a bad mime never reaches the base64 checks.
    const tiff = dataUrlRefusal('data:image/tiff;base64,AAAA')
    expect(tiff).toBe(tr('workbench.composer.notImageDataUrl'))
    // The shape's own pattern rejects out-of-alphabet characters, so the base64
    // sentence names a run of the wrong length rather than a bad character.
    expect(dataUrlRefusal('data:image/png;base64,AAAAA')).toBe(tr('workbench.composer.notBase64'))
    expect(dataUrlRefusal(dataUrl('image/png', base64For(MAX_IMAGE_BYTES + 2)))).toBe(
      tr('workbench.composer.imageOverBytes', {
        bytes: base64DecodedBytes(base64For(MAX_IMAGE_BYTES + 2)),
        max: MAX_IMAGE_BYTES,
      }),
    )
    expect(dataUrlRefusal(dataUrl('image/png'))).toBeNull()
  })

  // A picked file is judged on its own declared type and size **before** it is
  // read, so an oversized image never costs the read.
  it('refuses an unsupported type and an oversized file before reading them', () => {
    expect(attachRefusal({ type: 'image/png', size: 10 })).toBeNull()
    expect(attachRefusal({ type: 'image/tiff', size: 10 })).toBe(
      tr('workbench.composer.unsupportedImageType', { type: 'image/tiff' }),
    )
    expect(attachRefusal({ type: '', size: 10 })).toBe(
      tr('workbench.composer.unsupportedImageType', {
        type: tr('workbench.composer.selectedFile'),
      }),
    )
    expect(attachRefusal({ type: 'image/png', size: MAX_IMAGE_BYTES })).toBeNull()
    expect(attachRefusal({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe(
      tr('workbench.composer.imageTooLarge', {
        size: humanFileSize(MAX_IMAGE_BYTES + 1),
        max: humanFileSize(MAX_IMAGE_BYTES),
      }),
    )
  })

  // The picker's `accept` is derived from the same list, so the two cannot drift.
  it('offers the picker exactly the mimes the schema accepts', () => {
    expect(IMAGE_ACCEPT).toBe(IMAGE_MIME_TYPES.join(','))
    expect(IMAGE_ACCEPT.split(',')).toHaveLength(4)
  })

  // The body the composer posts: `agentMode` is required and non-empty, because the
  // server has no default agent to fall back to.
  it('requires agentMode in the posted body', () => {
    const body = { messages: [{ role: 'user', content: 'ask' }], agentMode: 'code' }
    expect(chatRequestBody.safeParse(body).success).toBe(true)
    expect(chatRequestBody.safeParse({ ...body, agentMode: '' }).success).toBe(false)
    expect(chatRequestBody.safeParse({ ...body, agentMode: '   ' }).success).toBe(false)
    const { agentMode: _omitted, ...withoutAgentMode } = body
    expect(chatRequestBody.safeParse(withoutAgentMode).success).toBe(false)
    expect(chatRequestBody.safeParse({ ...body, messages: [] }).success).toBe(false)
  })
})

describe('the turn’s image budget', () => {
  it('counts the strip and the composer as one budget', () => {
    const pendingImages = [image('a.png'), image('b.png')]
    const staged = [stagedRows(1)[0]] as StagedRow[]
    expect(flushImageCount(pendingImages, staged)).toBe(3)
    expect(imageBudgetRefusal(pendingImages, staged)).toBeNull()
  })

  // The seventh image, said at the moment it is picked — the sentence names what
  // the count would become, so the user can tell which row to empty. With six
  // already held, the next one **is** the seventh, and it is refused.
  it('refuses the seventh, and only the seventh', () => {
    const five = Array.from({ length: MAX_FLUSH_IMAGES - 1 }, (_unused, index) =>
      image(`${index}.png`),
    )
    const six = [...five, image('sixth.png')]
    expect(imageBudgetRefusal(five, [])).toBeNull()
    expect(imageBudgetRefusal(six, [])).toContain(`${MAX_FLUSH_IMAGES + 1} images`)
  })

  // A staged row spends budget too: the strip is not a second allowance.
  it('is spent by a staged row’s images as much as by the composer’s', () => {
    const staged = stagedRows(MAX_FLUSH_IMAGES)
    expect(flushImageCount([], staged)).toBe(MAX_FLUSH_IMAGES)
    expect(imageBudgetRefusal([], staged)).toContain(String(MAX_FLUSH_IMAGES + 1))
  })
})

describe('the composer holds a list of images', () => {
  it('starts empty and appends rather than replacing', async () => {
    renderComposer()
    expect(pendingNames()).toEqual([])

    await attachPng('one.png', 0)
    await attachPng('two.png', 10)
    await attachPng('three.png', 20)
    await attachPng('four.png', 30)

    expect(pendingNames()).toEqual(['one.png', 'two.png', 'three.png', 'four.png'])
    // The list is made of the same shape the chips render: data URL, name, size.
    for (const row of useComposerStore.getState().pendingImages) {
      expect(row.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
      expect(row.size).toBe(4)
    }
  })

  it('drops one by position and keeps the rest in order', async () => {
    renderComposer()
    await attachPng('one.png', 0)
    await attachPng('two.png', 10)
    await attachPng('three.png', 20)

    fireEvent.click(within(chip(2)).getByRole('button', { name: 'Remove attached image two.png' }))

    await waitFor(() => expect(pendingNames()).toEqual(['one.png', 'three.png']))
  })

  it('refuses the seventh at attach, and says so on the one error line', async () => {
    renderComposer()
    for (let index = 0; index < MAX_FLUSH_IMAGES; index += 1) {
      await attachPng(`${index}.png`, index * 10)
    }
    expect(pendingNames()).toHaveLength(MAX_FLUSH_IMAGES)

    await attach(new File([new Uint8Array([9, 9, 9, 9])], 'seventh.png', { type: 'image/png' }))

    await waitFor(() => expect(errorLine().textContent).toContain(`${MAX_FLUSH_IMAGES + 1} images`))
    expect(pendingNames()).toHaveLength(MAX_FLUSH_IMAGES)
    expect(pendingNames()).not.toContain('seventh.png')
  })

  it('refuses an oversized image at attach, before reading it', async () => {
    renderComposer()
    // A File whose declared size is over the cap: the read is never started, so the
    // refusal is immediate and the list stays empty.
    const huge = new File([new Uint8Array([1, 2, 3])], 'huge.png', { type: 'image/png' })
    Object.defineProperty(huge, 'size', { value: MAX_IMAGE_BYTES + 1 })
    await attach(huge)

    await waitFor(() =>
      expect(errorLine().textContent).toContain(
        tr('workbench.composer.imageTooLarge', {
          size: humanFileSize(MAX_IMAGE_BYTES + 1),
          max: humanFileSize(MAX_IMAGE_BYTES),
        }),
      ),
    )
    expect(pendingNames()).toEqual([])
  })

  it('refuses a type the schema does not accept', async () => {
    renderComposer()
    await attach(new File(['<svg/>'], 'diagram.svg', { type: 'image/svg+xml' }))

    await waitFor(() =>
      expect(errorLine().textContent).toContain(
        tr('workbench.composer.unsupportedImageType', { type: 'image/svg+xml' }),
      ),
    )
    expect(pendingNames()).toEqual([])
  })

  it('clears them all', async () => {
    renderComposer()
    await attachPng('one.png', 0)
    await attachPng('two.png', 10)

    useComposerStore.getState().clearImages()

    await waitFor(() => expect(pendingNames()).toEqual([]))
    expect(screen.queryByTestId('composer-pending-images')).toBeNull()
  })

  // Attaching appends, so with one already pending the button offers another
  // rather than a replacement — and its name stays distinct from Send's, which the
  // e2e spec queries.
  it('offers another image once one is pending', async () => {
    renderComposer()
    const button = () => screen.getByTestId('composer-attach')
    expect(button()).toHaveAccessibleName('Attach image')

    await attachPng('a.png', 0)
    await attachPng('b.png', 10)

    await waitFor(() => expect(button()).toHaveAccessibleName('Add another image'))
    expect(button()).toHaveAttribute('title', 'Add another image')
    expect(button().getAttribute('aria-label')).not.toContain('Send message')
  })

  // The flag is `/api/config`'s **per model**, so the button answers about the model
  // the next send will run on — the selected agent's.
  it('offers attaching only for a model declared vision-capable', () => {
    renderComposer({ supportsVision: false })
    expect(screen.getByTestId('composer-attach')).toBeDisabled()
    expect(screen.getByTestId('composer-attach')).toHaveAccessibleName('Image input not supported')
  })

  // "There is an image to send" is "the list is non-empty", and that alone opens
  // the send gate.
  it('is a non-empty list, not "an image", that opens the send gate', async () => {
    renderComposer()
    expect(screen.getByTestId('composer-send')).toBeDisabled()

    await attachPng('only.png', 0)
    await waitFor(() => expect(screen.getByTestId('composer-send')).toBeEnabled())

    useComposerStore.getState().clearImages()
    await waitFor(() => expect(screen.getByTestId('composer-send')).toBeDisabled())
  })
})

describe('the send path asks the same schema', () => {
  // Invariant 10's other half: the schema is not only the composer's attach check.
  // An image that reached the store by another path — a hand-written session file,
  // a staged row — is held to the same rule before the request, not after it.
  it('refuses a turn carrying an image the backend would reject', async () => {
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        posts.push(String(url))
        return { ok: false, status: 599, json: async () => ({ detail: 'stubbed' }) } as Response
      }),
    )
    renderComposer()
    useComposerStore.getState().setDraft('a mockup')
    useComposerStore.getState().addImage({
      // Written straight into the store, past the attach verb: this is the shape a
      // hand-edited session file leaves behind.
      dataUrl: 'data:image/png;base64,%%%',
      name: 'broken.png',
      size: 3,
    })

    // The store is written outside React, so the button's own enablement is what
    // says the composer has seen the image.
    await waitFor(() => expect(screen.getByTestId('composer-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('composer-send'))
    await waitFor(() => expect(errorLine().textContent).toContain('broken.png'))

    expect(posts.filter((url) => url.startsWith('/api/chat'))).toHaveLength(0)
    expect(useComposerStore.getState().draft).toBe('a mockup')
  })
})

describe('the pending-attachment strip', () => {
  it('draws one row per image, and removing the second leaves three', async () => {
    renderComposer()
    await attachPng('one.png', 0)
    await attachPng('two.png', 10)
    await attachPng('three.png', 20)
    await attachPng('four.png', 30)

    expect(pendingNames()).toEqual(['one.png', 'two.png', 'three.png', 'four.png'])
    // Each row carries its own lightbox target and its own remove button.
    for (const [index, name] of pendingNames().entries()) {
      const row = chip(index + 1)
      expect(
        within(row).getByRole('button', { name: `View ${name} at full size` }),
      ).toBeInTheDocument()
      expect(
        within(row).getByRole('button', { name: `Remove attached image ${name}` }),
      ).toBeInTheDocument()
    }

    fireEvent.click(within(chip(2)).getByRole('button', { name: 'Remove attached image two.png' }))
    await waitFor(() => expect(pendingNames()).toEqual(['one.png', 'three.png', 'four.png']))
  })

  it('opens the row that was clicked, not the first of the set', async () => {
    renderComposer()
    await attachPng('one.png', 0)
    await attachPng('two.png', 10)

    fireEvent.click(within(chip(2)).getByRole('button', { name: 'View two.png at full size' }))

    const shown = await screen.findByTestId('image-lightbox')
    const second = useComposerStore.getState().pendingImages[1]
    expect(within(shown).getByRole('img')).toHaveAttribute('src', second?.dataUrl ?? '')
    expect(within(shown).getByRole('img')).toHaveAttribute('alt', 'two.png')
    expect(shown).toHaveAccessibleName('Full-size preview of two.png')
  })
})
