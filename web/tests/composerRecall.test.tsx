import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { isMacintosh, recallGesture } from '../src/features/workbench/composer/use-composer-keys'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  DONE,
  chatResponse,
  immediateClock,
  nextSessionId,
  resetChat,
  workspaceOf,
} from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'

// ---------------------------------------------------------------------------
// The recall chord, wired into the composer.
//
// What the walk *decides* is `composerRecallWalk`'s suite; what is asserted here
// is everything around it: which key is the chord on which platform, that an IME
// owns it, that a shut composer ignores it, that it writes the draft and nothing
// else, that the caret lands at the end, that a boundary is silent **and still
// prevented**, and that a send, a refusal and a folder change end the walk.
// ---------------------------------------------------------------------------

const ONE = '/one'
const TWO = '/two'
const ENTRIES: Record<string, string[]> = {
  [ONE]: ['first', 'second', 'third'],
  [TWO]: ['alpha', 'beta'],
}

function agentsBody(): AgentsPayload {
  return {
    agents: [
      {
        id: 'code',
        label: 'Code',
        mcpEnable: true,
        lspEnable: true,
        readonly: false,
        deletable: false,
        maxToolIteration: 25,
        systemMessage: '',
        modelId: 1,
        modelName: 'model-1',
      },
    ],
  }
}

interface RecordedCall {
  url: string
  method: string
}

function stubRoutes(): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      calls.push({ url: key, method: init?.method ?? 'GET' })
      if (key.startsWith('/api/session')) {
        return { ok: true, status: 200, json: async () => ({ id: nextSessionId() }) } as Response
      }
      if (key.startsWith('/api/sent-messages')) {
        const entries = ENTRIES[workspaceOf(key)] ?? []
        return { ok: true, status: 200, json: async () => ({ entries }) } as Response
      }
      if (key.startsWith('/api/chat')) return chatResponse(DONE)
      return { ok: false, status: 599, json: async () => ({ detail: 'stubbed' }) } as Response
    }),
  )
  return calls
}

function renderComposer({ batchActive = false }: { batchActive?: boolean } = {}) {
  return render(
    <Composer
      agents={agentsBody()}
      config={{ models: [{ id: 1, name: 'model-1', serverId: 1, serverName: 'lab' }] }}
      batch={{ active: batchActive }}
    />,
  )
}

function textarea(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function draft(): string {
  return useComposerStore.getState().draft
}

/** Dispatched by hand: `defaultPrevented` is part of what is asserted. */
function pressArrow({
  up = true,
  ctrl = false,
  meta = false,
  composing = false,
} = {}): KeyboardEvent {
  const event = new window.KeyboardEvent('keydown', {
    key: up ? 'ArrowUp' : 'ArrowDown',
    ctrlKey: ctrl,
    metaKey: meta,
    bubbles: true,
    cancelable: true,
  })
  if (composing) Object.defineProperty(event, 'isComposing', { value: true })
  textarea().dispatchEvent(event)
  return event
}

function pressUp(options: { ctrl?: boolean; composing?: boolean } = {}): KeyboardEvent {
  return pressArrow({ up: true, ctrl: options.ctrl ?? true, composing: options.composing })
}

function pressDown(options: { ctrl?: boolean } = {}): KeyboardEvent {
  return pressArrow({ up: false, ctrl: options.ctrl ?? true })
}

/** Lets the buffer read land, and the caret's frame run. */
async function settled(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

/** The composer mounted on a folder, with its buffer read landed. */
async function openComposer(folder = ONE): Promise<void> {
  useWorkspaceStore.setState({ workspace: folder })
  renderComposer()
  await settled()
}

beforeEach(() => {
  resetChat(ONE)
  immediateClock()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useComposerStore.getState().clear()
  resetChat()
})

describe('which key is the chord', () => {
  const MAC = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }
  const OTHER = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }

  it('is read off the user agent, and injectable', () => {
    expect(isMacintosh(MAC)).toBe(true)
    expect(isMacintosh(OTHER)).toBe(false)
    expect(isMacintosh(undefined)).toBe(false)
  })

  it('walks older with Ctrl+ArrowUp and newer with Ctrl+ArrowDown elsewhere', () => {
    expect(recallGesture({ key: 'ArrowUp', ctrlKey: true, metaKey: false }, false)).toBe('older')
    expect(recallGesture({ key: 'ArrowDown', ctrlKey: true, metaKey: false }, false)).toBe('newer')
  })

  it('walks with the command key alone on a Mac', () => {
    expect(recallGesture({ key: 'ArrowUp', ctrlKey: false, metaKey: true }, true)).toBe('older')
    expect(recallGesture({ key: 'ArrowDown', ctrlKey: false, metaKey: true }, true)).toBe('newer')
    // Ctrl+arrow is an OS-level chord there, so it is not the app's.
    expect(recallGesture({ key: 'ArrowUp', ctrlKey: true, metaKey: false }, true)).toBeNull()
  })

  it('is nothing with both modifiers, with the other one, or bare', () => {
    for (const mac of [false, true]) {
      expect(recallGesture({ key: 'ArrowUp', ctrlKey: true, metaKey: true }, mac)).toBeNull()
      expect(recallGesture({ key: 'ArrowDown', ctrlKey: true, metaKey: true }, mac)).toBeNull()
      expect(recallGesture({ key: 'ArrowUp', ctrlKey: false, metaKey: false }, mac)).toBeNull()
      expect(recallGesture({ key: 'ArrowDown', ctrlKey: false, metaKey: false }, mac)).toBeNull()
    }
    // The other platform's modifier is not the chord either.
    expect(recallGesture({ key: 'ArrowUp', ctrlKey: false, metaKey: true }, false)).toBeNull()
    expect(recallGesture({ key: 'ArrowDown', ctrlKey: true, metaKey: false }, true)).toBeNull()
  })

  it('is nothing for any other key, and for an IME composition', () => {
    expect(recallGesture({ key: 'Enter', ctrlKey: true, metaKey: false }, false)).toBeNull()
    expect(recallGesture({ key: 'ArrowLeft', ctrlKey: true, metaKey: false }, false)).toBeNull()
    expect(
      recallGesture({ key: 'ArrowUp', ctrlKey: true, metaKey: false, isComposing: true }, false),
    ).toBeNull()
    expect(
      recallGesture({ key: 'ArrowDown', ctrlKey: false, metaKey: true, isComposing: true }, true),
    ).toBeNull()
  })
})

describe('the chord in the field', () => {
  it('recalls nothing while an IME owns the keys', async () => {
    stubRoutes()
    await openComposer()

    const event = pressUp({ composing: true })
    await settled()

    expect(draft()).toBe('')
    expect(useComposerStore.getState().recall).toBeNull()
    expect(event.defaultPrevented).toBe(false)
  })

  it('recalls nothing while a reply streams, and the field stays put', async () => {
    stubRoutes()
    await openComposer()
    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })

    pressUp()
    await settled()

    expect(draft()).toBe('')
    expect(useComposerStore.getState().recall).toBeNull()
    expect(textarea()).toBeInTheDocument()
    expect(screen.queryByTestId('composer-error')).toBeNull()
  })

  it('replaces the whole draft and leaves the strip and the images alone', async () => {
    stubRoutes()
    await openComposer()
    act(() => {
      const composer = useComposerStore.getState()
      composer.setDraft('a half-written thought')
      composer.addStagedRow('staged one')
      composer.addImage({ dataUrl: 'data:image/png;base64,AAAA', name: 'a.png', size: 4 })
    })

    pressUp()
    await settled()

    expect(draft()).toBe('third')
    expect(useComposerStore.getState().staged.map((row) => row.raw)).toEqual(['staged one'])
    expect(useComposerStore.getState().pendingImages.map((image) => image.name)).toEqual(['a.png'])
  })

  it('puts the caret at the end of the recalled text', async () => {
    stubRoutes()
    await openComposer()

    pressUp()
    await settled()

    expect(textarea().value).toBe('third')
    expect(textarea().selectionEnd).toBe('third'.length)
    expect(textarea().selectionStart).toBe('third'.length)
  })

  it('walks older and newer through the buffer', async () => {
    stubRoutes()
    await openComposer()

    pressUp()
    await settled()
    expect(draft()).toBe('third')

    pressUp()
    await settled()
    expect(draft()).toBe('second')

    pressDown()
    await settled()
    expect(draft()).toBe('third')
  })

  it('returns to the draft the user was writing', async () => {
    stubRoutes()
    await openComposer()
    act(() => {
      useComposerStore.getState().setDraft('half written')
    })

    pressUp()
    await settled()
    expect(draft()).toBe('third')

    pressDown()
    await settled()
    expect(draft()).toBe('half written')
  })

  it('continues the walk from an edited recall', async () => {
    stubRoutes()
    await openComposer()

    pressUp()
    await settled()
    act(() => {
      useComposerStore.getState().setDraft('third, edited')
    })

    pressUp()
    await settled()
    expect(draft()).toBe('second')
  })
})

describe('a boundary', () => {
  it('leaves the draft exactly as it was, and the event is still prevented', async () => {
    stubRoutes()
    useWorkspaceStore.setState({ workspace: '/empty' })
    renderComposer()
    await settled()
    act(() => {
      useComposerStore.getState().setDraft('untouched')
    })

    const up = pressUp()
    const down = pressDown()
    await settled()

    expect(draft()).toBe('untouched')
    expect(useComposerStore.getState().recall).toBeNull()
    // The field's own caret meaning is spent here, boundary included.
    expect(up.defaultPrevented).toBe(true)
    expect(down.defaultPrevented).toBe(true)
  })

  it('is the same case before the read has landed', async () => {
    stubRoutes()
    useWorkspaceStore.setState({ workspace: ONE })
    renderComposer()
    // No `settled()`: the buffer read is still in flight.
    act(() => {
      useComposerStore.getState().setDraft('untouched')
    })

    pressUp()
    await settled()

    expect(draft()).toBe('untouched')
  })
})

describe('what ends the walk', () => {
  it('a send ends it, and re-reads the buffer', async () => {
    const calls = stubRoutes()
    await openComposer()

    pressUp()
    await settled()
    expect(useComposerStore.getState().recall).not.toBeNull()

    act(() => {
      useComposerStore.getState().setDraft('a new ask')
    })
    const enter = new window.KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    textarea().dispatchEvent(enter)
    await settled()

    expect(
      calls.filter((call) => call.method === 'POST' && call.url.startsWith('/api/chat')),
    ).toHaveLength(1)
    expect(useComposerStore.getState().recall).toBeNull()
  })

  it('a refused send ends nothing', async () => {
    stubRoutes()
    await openComposer()
    // An agent the install does not hold: the send is refused before it moves.
    useAgentsStore.setState({ current: 'nobody' })

    pressUp()
    await settled()
    expect(useComposerStore.getState().recall).not.toBeNull()

    const enter = new window.KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    textarea().dispatchEvent(enter)
    await settled()

    expect(useComposerStore.getState().recall).not.toBeNull()
    expect(draft()).toBe('third')
  })

  it('a folder change ends it, and the next chord walks the new folder', async () => {
    stubRoutes()
    await openComposer(ONE)

    pressUp()
    await settled()
    pressUp()
    await settled()
    expect(draft()).toBe('second')

    useWorkspaceStore.setState({ workspace: TWO })
    await settled()

    pressUp()
    await settled()

    // The newest of the new folder, not a step of the old walk.
    expect(draft()).toBe('beta')
  })
})
