import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Composer } from '../src/features/workbench/composer/Composer'
import {
  ENTER_SENDS_KEY,
  enterGesture,
  storedEnterSends,
  writeEnterSends,
} from '../src/features/workbench/composer/use-composer-keys'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { immediateClock, nextSessionId, resetChat } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'

// ---------------------------------------------------------------------------
// The composer's Enter-key toggle, and the three Enter shapes it must not blur.
//
// Default (off): Enter sends, Shift+Enter writes a newline — the behaviour the
// composer has always had. On: the send/newline pair is inverted, so a draft can
// be written and reread before it is handed to the model.
//
// The third shape is Ctrl/Cmd+Enter, which stages the draft: it reads *before* the
// toggle, so it means the same thing in both settings. The staging cases below run
// twice, once under each setting, and assert the two runs left the same state
// behind. What staging *does* — the strip, the flush — is the staged strip's own
// suite; here the chord is asserted as the verb it reaches and the newline it
// swallows.
//
// Two things are asserted for every case: whether a send was *attempted* (the
// `/api/chat` request), and whether the keydown's default was prevented — because
// "acts as a normal Enter key" means exactly that: the textarea's own newline
// insertion is left to the browser.
// ---------------------------------------------------------------------------

// What `GET /api/agents` answers: one runnable agent is enough for a send gate
// whose "can it run" answer is true.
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

// Records every request the composer touches. `/api/chat` answers a plain
// refusal: the store then drops the empty assistant turn and returns the app to
// idle, so one test's send cannot leak into the next.
function stubRoutes(): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' })
      // The turn waits for the tab's session before it posts: the mint answers, so
      // a send that was going to be attempted reaches the chat route.
      if (String(url).startsWith('/api/session')) {
        return { ok: true, status: 200, json: async () => ({ id: nextSessionId() }) } as Response
      }
      return { ok: false, status: 599, json: async () => ({ detail: 'stubbed' }) } as Response
    }),
  )
  return calls
}

function chatPosts(calls: RecordedCall[]): number {
  return calls.filter((call) => call.method === 'POST' && call.url.startsWith('/api/chat')).length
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

function typeDraft(text: string): void {
  useComposerStore.getState().setDraft(text)
}

/** What the chord moved: the strip's rows, which is the verb's only visible answer. */
function stagedTexts(): string[] {
  return useComposerStore.getState().staged.map((row) => row.raw)
}

function textarea(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function toggle(): HTMLElement {
  return screen.getByTestId('composer-enter-toggle')
}

function sendButton(): HTMLElement {
  return screen.getByTestId('composer-send')
}

// Dispatched by hand rather than through `fireEvent`, because what is being
// asserted here is the event itself: `defaultPrevented` is the difference between
// "Enter was swallowed and sent" and "Enter was left to the textarea".
// `composing` is the IME candidate-window Enter, which the browser flags on the
// event itself.
function pressEnter({
  shift = false,
  ctrl = false,
  meta = false,
  alt = false,
  composing = false,
} = {}): KeyboardEvent {
  const event = new window.KeyboardEvent('keydown', {
    key: 'Enter',
    shiftKey: shift,
    ctrlKey: ctrl,
    metaKey: meta,
    altKey: alt,
    bubbles: true,
    cancelable: true,
  })
  if (composing) Object.defineProperty(event, 'isComposing', { value: true })
  textarea().dispatchEvent(event)
  return event
}

async function toggleOff(): Promise<void> {
  await userEvent.click(toggle())
}

/**
 * Lets the send's promise chain reach the stubbed route. The chain is a handful
 * of awaits deep (the store's gate, the turn, the stream), so a macrotask is what
 * bounds it: past that, a send that was going to be attempted has been.
 */
async function settled(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  resetChat()
  immediateClock()
  useComposerStore.getState().clear()
  // The gate reads the tab's selection, so a case starts on a runnable agent.
  useAgentsStore.setState({ current: 'code', notice: null })
  // The toggle is a persisted preference, so a test must not inherit the previous
  // one through the storage behind it.
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useComposerStore.getState().clear()
  resetChat()
  window.localStorage.clear()
})

describe('the Enter-key toggle: default (off) keeps today’s behaviour', () => {
  it('is off by default, and not pressed', () => {
    stubRoutes()
    renderComposer()

    expect(storedEnterSends()).toBe(true)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
  })

  it('Enter sends', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('first line')

    const event = pressEnter()
    await settled()

    expect(chatPosts(calls)).toBe(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('Shift+Enter writes a newline', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('first line')

    const event = pressEnter({ shift: true })
    await settled()

    expect(chatPosts(calls)).toBe(0)
    expect(event.defaultPrevented).toBe(false)
    expect(useChatStore.getState().messages).toHaveLength(0)
  })
})

describe('the Enter-key toggle: on', () => {
  it('Enter writes a newline and sends nothing', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('first line')
    await toggleOff()
    expect(storedEnterSends()).toBe(false)

    const event = pressEnter()
    await settled()

    expect(chatPosts(calls)).toBe(0)
    expect(event.defaultPrevented).toBe(false)
    expect(useChatStore.getState().messages).toHaveLength(0)
    // The draft is untouched: the point of the toggle is to keep composing.
    expect(useComposerStore.getState().draft).toBe('first line')
  })

  it('Shift+Enter sends', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('first line')
    await toggleOff()

    const event = pressEnter({ shift: true })
    await settled()

    expect(chatPosts(calls)).toBe(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('a second click restores the default', async () => {
    stubRoutes()
    renderComposer()
    await toggleOff()
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    await toggleOff()
    expect(storedEnterSends()).toBe(true)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
  })

  it('an empty draft is not sent by either key', async () => {
    const calls = stubRoutes()
    renderComposer()
    await toggleOff()

    pressEnter({ shift: true })
    await settled()
    expect(chatPosts(calls)).toBe(0)
  })
})

describe('the row’s verbs, in the order the keys reach them', () => {
  it('puts the toggle in the same action group as Send, ahead of it', () => {
    stubRoutes()
    renderComposer()

    const button = toggle()
    const send = sendButton()
    // The three verbs of the row are the keys in the order they reach them:
    // Enter/Shift+Enter first, then the staging chord, then the sending key.
    expect(button.parentElement).toBe(send.parentElement)
    expect(send.parentElement).toBe(screen.getByTestId('composer-actions-right'))
    const group = send.parentElement
    expect(group?.children[group.children.length - 1]).toBe(send)
    expect(Array.from(group?.children ?? []).indexOf(button)).toBeLessThan(
      Array.from(group?.children ?? []).indexOf(send),
    )
    // Stage sits between the two, so the row reads in key order.
    const stage = screen.getByTestId('composer-stage')
    expect(stage.parentElement).toBe(group)
    expect(Array.from(group?.children ?? []).indexOf(button)).toBeLessThan(
      Array.from(group?.children ?? []).indexOf(stage),
    )
    expect(Array.from(group?.children ?? []).indexOf(stage)).toBeLessThan(
      Array.from(group?.children ?? []).indexOf(send),
    )
  })

  it('keeps that order while a reply streams, ending at Stop', () => {
    stubRoutes()
    renderComposer()
    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })

    const stop = screen.getByTestId('composer-stop')
    // Stop takes Send's place, and nothing else about the row moves.
    const group = stop.parentElement
    expect(group).toBe(toggle().parentElement)
    expect(group?.children[group.children.length - 1]).toBe(stop)
  })

  it('is named after what Enter does, never after Send', async () => {
    // One phrase names one control: "Send message" is the Send button's, so the
    // control beside it may not carry it, in any of its states. A query or a screen
    // reader asking for "Send message" therefore answers Send and nothing else —
    // which is what the e2e suite's own locators assume.
    stubRoutes()
    renderComposer()
    // The phrase has exactly one owner to begin with: without that, "the other
    // control does not carry it" would be true of a composer with nobody carrying
    // it.
    expect(sendButton()).toHaveAccessibleName('Send message')
    const off = [toggle().getAttribute('aria-label') ?? '', toggle().getAttribute('title') ?? '']
    for (const name of off) {
      expect(name).not.toContain('Send message')
    }
    expect(off[0]).toContain('Enter sends')

    await toggleOff()
    const on = [toggle().getAttribute('aria-label') ?? '', toggle().getAttribute('title') ?? '']
    for (const name of on) {
      expect(name).not.toContain('Send message')
    }
    expect(on[0]).toContain('new line')
  })

  it('changes its glyph with its state', async () => {
    stubRoutes()
    renderComposer()
    const atRest = toggle().innerHTML
    await toggleOff()
    expect(toggle().innerHTML).not.toBe(atRest)
    expect(toggle().querySelectorAll('svg')).toHaveLength(1)
  })

  it('is live whatever the app is doing', async () => {
    // Flipping it cannot touch a reply already in flight, and the textarea being
    // disabled for a lot is no reason to hide a preference.
    stubRoutes()
    renderComposer()

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    expect(toggle()).toBeEnabled()
    act(() => {
      useChatStore.setState({ phase: 'idle' })
    })

    cleanup()
    renderComposer({ batchActive: true })
    expect(toggle()).toBeEnabled()
    expect(textarea()).toBeDisabled()
    await toggleOff()
    expect(storedEnterSends()).toBe(false)
  })

  it('says the same thing in the placeholder it does in the key handler', async () => {
    stubRoutes()
    renderComposer()
    expect(textarea().placeholder).toContain('Enter to send')
    expect(textarea().placeholder).toContain('Shift+Enter for a new line')
    // The staging chord is named too, and it is the same name in both settings:
    // it is the one shape the toggle never moves.
    expect(textarea().placeholder).toContain('Ctrl+Enter to stage')

    await toggleOff()
    expect(textarea().placeholder).toContain('Shift+Enter to send')
    expect(textarea().placeholder).toContain('Enter for a new line')
    expect(textarea().placeholder).toContain('Ctrl+Enter to stage')
  })
})

describe('Ctrl/Cmd+Enter stages, under both settings of the toggle', () => {
  // The staging chord is read *before* the toggle, so its meaning cannot depend on
  // a keyboard habit. Each case runs twice — toggle off and toggle on — and
  // compares what the two runs left behind.
  const SETTINGS = [
    ['default (Enter sends)', false],
    ['inverted (Shift+Enter sends)', true],
  ] as const

  for (const [label, inverted] of SETTINGS) {
    it(`stages the draft and sends nothing under ${label}`, async () => {
      const calls = stubRoutes()
      renderComposer()
      if (inverted) await toggleOff()
      typeDraft('a first thought')

      const event = pressEnter({ ctrl: true })
      await settled()

      // The chord reached the stage verb, and the textarea's own newline was
      // prevented, so nothing landed in its place.
      expect(stagedTexts()).toEqual(['a first thought'])
      expect(useComposerStore.getState().draft).toBe('')
      expect(event.defaultPrevented).toBe(true)
      // A stage is not a turn: no request, no phase change, no bubble.
      expect(useChatStore.getState().phase).toBe('idle')
      expect(useChatStore.getState().messages).toHaveLength(0)
      expect(chatPosts(calls)).toBe(0)
    })

    it(`stages on Cmd+Enter under ${label}`, async () => {
      const calls = stubRoutes()
      renderComposer()
      if (inverted) await toggleOff()
      typeDraft('a first thought')

      const event = pressEnter({ meta: true })
      await settled()

      expect(stagedTexts()).toEqual(['a first thought'])
      expect(event.defaultPrevented).toBe(true)
      expect(chatPosts(calls)).toBe(0)
    })
  }

  it('does the same thing in both settings, byte for byte', async () => {
    async function stageWith(inverted: boolean) {
      const calls = stubRoutes()
      renderComposer()
      if (inverted) await toggleOff()
      typeDraft('a first thought')

      const event = pressEnter({ ctrl: true })
      await settled()

      const result = {
        staged: stagedTexts(),
        draft: useComposerStore.getState().draft,
        prevented: event.defaultPrevented,
        requests: chatPosts(calls),
        phase: useChatStore.getState().phase,
        messages: useChatStore.getState().messages.length,
      }
      cleanup()
      useComposerStore.getState().clear()
      return result
    }

    const off = await stageWith(false)
    const on = await stageWith(true)

    expect(on).toEqual(off)
    // Spelled out as well, so a change to `equal` cannot soften the pin.
    expect(off).toEqual({
      staged: ['a first thought'],
      draft: '',
      prevented: true,
      requests: 0,
      phase: 'idle',
      messages: 0,
    })
  })

  it('keeps Ctrl+Shift+Enter on the staging chord', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('a first thought')

    // Shift does not join the chord, so the combination still stages.
    const chord = pressEnter({ ctrl: true, shift: true })
    await settled()
    expect(stagedTexts()).toEqual(['a first thought'])
    expect(chord.defaultPrevented).toBe(true)
    expect(chatPosts(calls)).toBe(0)
  })

  it('leaves Alt+Enter out of the chord, so it still sends', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('a first thought')

    // Alt is not part of the chord: the key keeps the meaning the toggle gives it —
    // a send, under the default setting — and it stages nothing.
    const alt = pressEnter({ alt: true })
    await settled()

    expect(stagedTexts()).toHaveLength(0)
    expect(alt.defaultPrevented).toBe(true)
    expect(chatPosts(calls)).toBe(1)
  })

  it('stages nothing for an empty draft, with no error line', async () => {
    const calls = stubRoutes()
    renderComposer()

    const event = pressEnter({ ctrl: true })
    await settled()

    expect(useComposerStore.getState().staged).toHaveLength(0)
    expect(useChatStore.getState().error).toBeNull()
    // Swallowed rather than sent: the key is the chord's either way.
    expect(event.defaultPrevented).toBe(true)
    expect(chatPosts(calls)).toBe(0)
  })

  it('neither sends nor stages an Enter that came from an IME', async () => {
    const calls = stubRoutes()
    renderComposer()
    typeDraft('a first thought')

    // The candidate window's Enter belongs to the IME, whatever modifier is held.
    const plain = pressEnter({ composing: true })
    const chord = pressEnter({ composing: true, ctrl: true })
    await settled()

    expect(plain.defaultPrevented).toBe(false)
    expect(chord.defaultPrevented).toBe(false)
    expect(stagedTexts()).toHaveLength(0)
    expect(useComposerStore.getState().draft).toBe('a first thought')
    expect(chatPosts(calls)).toBe(0)
  })

  it('leaves the draft intact while a reply streams or a batch owns the conversation', async () => {
    stubRoutes()
    typeDraft('typed mid-reply')

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    renderComposer()
    pressEnter({ ctrl: true })
    await settled()
    expect(useComposerStore.getState().staged).toHaveLength(0)

    cleanup()
    useChatStore.setState({ phase: 'idle' })
    renderComposer({ batchActive: true })
    pressEnter({ ctrl: true })
    await settled()
    expect(useComposerStore.getState().staged).toHaveLength(0)
    // The draft survives both refusals intact.
    expect(useComposerStore.getState().draft).toBe('typed mid-reply')
  })
})

describe('useComposerKeys', () => {
  it('writes the flag through to storage on every flip', () => {
    // A fresh browser holds the default, so the first flip is the one that stores
    // "0" and the second stores "1" back.
    expect(storedEnterSends()).toBe(true)
    writeEnterSends(false)
    expect(window.localStorage.getItem(ENTER_SENDS_KEY)).toBe('0')
    writeEnterSends(true)
    expect(window.localStorage.getItem(ENTER_SENDS_KEY)).toBe('1')
  })

  it('is the same preference the composer reads', async () => {
    stubRoutes()
    renderComposer()
    await toggleOff()

    expect(storedEnterSends()).toBe(false)
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
  })

  it('survives a reload, because it is a per-browser preference', async () => {
    stubRoutes()
    const first = renderComposer()
    await toggleOff()
    first.unmount()

    // The same browser, a new mount: the stored value answers, not the default.
    renderComposer()
    expect(storedEnterSends()).toBe(false)
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the gesture itself', () => {
  // The rule as a plain function, so the toggle's two settings and the chord can be
  // held to it without a DOM.
  it('inverts only the send/newline pair', () => {
    const base = { key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false }
    expect(enterGesture(base, true)).toEqual({ sends: true, stages: false })
    expect(enterGesture({ ...base, shiftKey: true }, true)).toEqual({
      sends: false,
      stages: false,
    })
    expect(enterGesture(base, false)).toEqual({ sends: false, stages: false })
    expect(enterGesture({ ...base, shiftKey: true }, false)).toEqual({
      sends: true,
      stages: false,
    })
    // The chord, in both settings.
    expect(enterGesture({ ...base, ctrlKey: true }, true)).toEqual({
      sends: false,
      stages: true,
    })
    expect(enterGesture({ ...base, metaKey: true }, false)).toEqual({
      sends: false,
      stages: true,
    })
    // Not an Enter at all.
    expect(enterGesture({ ...base, key: 'a' }, true)).toEqual({ sends: false, stages: false })
  })
})
