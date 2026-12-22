import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Composer } from '../src/features/workbench/composer/Composer'
import { tr } from '../src/shared/i18n'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The magic stick beside the pencil, over a mounted composer.
//
// The question the model is asked, and the endpoint's refusal, are
// `tests/test_prompt_enhance*.py`'s. What is measured here is the composer's half:
// that the button sits in the agent's own row right after the pencil, that its three
// states are the wand and the spinner, that only an answer replaces the draft, and
// that a Shift on the click is the difference between the two asks.
//
// The composer is mounted for real because enablement is its own composition of the
// chat phase, the batch flag and the agent's own verdict — a rule no store function
// owns.
// ---------------------------------------------------------------------------

/** The draft the button rewrites, typo and all. */
const DRAFT = 'fix this mesage'
/** The message the model answers with. */
const REWRITTEN = 'Please fix this message.'

/** What one ask asked for, as it reached the wire. */
interface RecordedAsk {
  body: Record<string, unknown>
  answer: Record<string, unknown>
}

/** The recorder a stubbed `fetch` writes the asks into, and how one is read back. */
interface AskRecorder {
  seen: RecordedAsk[]
  /** The one ask on record, or a failure naming how many there were. */
  only: () => RecordedAsk
}

function askRecorder(): AskRecorder {
  const seen: RecordedAsk[] = []
  return {
    seen,
    only: () => {
      expect(seen).toHaveLength(1)
      // The length above is the guard; the assertion is what fails, not the type.
      return seen[0] as RecordedAsk
    },
  }
}

function askOf({
  answer = {
    outcome: 'ok',
    text: REWRITTEN,
    sentence: null,
    translated: false,
  },
  status = 200,
}: {
  answer?: Record<string, unknown>
  status?: number
} = {}): AskRecorder {
  const recorder = askRecorder()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      if (key.startsWith('/api/agents')) return jsonResponse(agentsBody())
      if (key.startsWith('/api/prompt-enhance')) {
        recorder.seen.push({
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          answer,
        })
        return jsonResponse(answer, status)
      }
      throw new Error(`unexpected fetch: ${key}`)
    }),
  )
  return recorder
}

function jsonResponse(payload: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => payload } as Response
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
      {
        id: 'chat',
        label: 'Chat',
        mcpEnable: false,
        lspEnable: false,
        readonly: false,
        deletable: true,
        maxToolIteration: 25,
        systemMessage: '',
        modelId: null,
        modelName: null,
      },
    ],
  }
}

function renderComposer({ batchActive = false } = {}): void {
  render(
    <Composer
      agents={agentsBody()}
      config={undefined}
      batch={{ active: batchActive }}
    />,
  )
}

function wand(): HTMLElement {
  return screen.getByTestId('composer-enhance')
}

function pencil(): HTMLElement {
  return screen.getByTestId('composer-agent-edit')
}

function draftField(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

function writeDraft(text: string): void {
  act(() => useComposerStore.getState().setDraft(text))
}

/** The ask's spinner, or null when the button is showing the wand. */
function spinner(): Element | null {
  return wand().querySelector('.MuiCircularProgress-root')
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: 'code', notice: null })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: null, notice: null })
  resetChat()
})

describe('the magic stick in the agent row', () => {
  it('sits immediately after the pencil', () => {
    renderComposer()
    const row = pencil().parentElement
    expect(row).not.toBeNull()
    expect(row?.children[1]).toBe(pencil())
    expect(row?.children[2]).toBe(wand())
  })

  it('is a wand, and says what Shift adds', () => {
    renderComposer()
    writeDraft(DRAFT)
    expect(wand()).toHaveAccessibleName(tr('workbench.composer.enhance'))
    expect(wand()).toHaveAttribute(
      'title',
      tr('workbench.composer.enhanceTitle'),
    )
    expect(spinner()).toBeNull()
  })
})

describe('the click', () => {
  it('hands the draft to the active agent and puts the answer back', async () => {
    const asked = askOf()
    renderComposer()
    writeDraft(DRAFT)

    await userEvent.click(wand())

    await waitFor(() => expect(draftField().value).toBe(REWRITTEN))
    expect(asked.only().body).toEqual({ agentMode: 'code', draft: DRAFT, translate: false })
  })

  it('is a spinner while the ask is in flight, and the wand again after', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/agents')) return jsonResponse(agentsBody())
        await gate
        return jsonResponse({ outcome: 'ok', text: REWRITTEN, sentence: null, translated: false })
      }),
    )
    renderComposer()
    writeDraft(DRAFT)

    await userEvent.click(wand())

    await waitFor(() => expect(spinner()).not.toBeNull())
    // Nothing has been rewritten yet: only an answer replaces the draft.
    expect(draftField().value).toBe(DRAFT)
    expect(wand()).toHaveAttribute('title', tr('workbench.composer.enhanceWorking'))

    act(() => release?.())
    await waitFor(() => expect(draftField().value).toBe(REWRITTEN))
    await waitFor(() => expect(spinner()).toBeNull())
  })

  it('asks in English when the click carries Shift', async () => {
    const asked = askOf()
    renderComposer()
    writeDraft('écris une petite fonction')

    // Shift is held on a keydown, so the chord is typed and then pressed — the way
    // a browser reaches it.
    const user = userEvent.setup()
    await user.keyboard('{Shift>}')
    await user.click(wand())
    await user.keyboard('{/Shift}')

    await waitFor(() => expect(asked.seen).toHaveLength(1))
    expect(asked.only().body).toEqual({
      agentMode: 'code',
      draft: 'écris une petite fonction',
      translate: true,
    })
  })
})

describe('what the button refuses', () => {
  it('nothing at all with an empty field, and asks nothing', async () => {
    const asked = askOf()
    renderComposer()
    writeDraft('   ')

    await waitFor(() => expect(wand()).toBeDisabled())
    expect(wand()).toHaveAttribute(
      'title',
      tr('workbench.composer.enhanceEmptyDraft'),
    )
    // An inert button takes no click, so the refusal is the disabled control itself.
    expect(asked.seen).toHaveLength(0)
  })

  it('an agent that cannot run, in the sentence the warning already carries', async () => {
    const asked = askOf()
    useAgentsStore.setState({ current: 'chat' })
    renderComposer()
    writeDraft(DRAFT)

    await waitFor(() => expect(wand()).toBeDisabled())
    expect(wand()).toHaveAttribute('title', tr('agents.noModelWarning'))
    expect(asked.seen).toHaveLength(0)
  })

  it('a reply streaming, and a batch, both of which own the composer', async () => {
    const asked = askOf()
    renderComposer({ batchActive: true })
    writeDraft(DRAFT)

    await waitFor(() => expect(wand()).toBeDisabled())
    expect(wand()).toHaveAttribute(
      'title',
      tr('workbench.composer.enhanceLocked'),
    )
    expect(asked.seen).toHaveLength(0)
  })
})

describe('an answer that is not an answer', () => {
  it('leaves the draft alone and says why on the error line', async () => {
    askOf({
      answer: {
        outcome: 'failed',
        text: '',
        sentence: 'the model endpoint answered HTTP 503',
        translated: false,
      },
    })
    renderComposer()
    writeDraft(DRAFT)

    await userEvent.click(wand())

    await waitFor(() =>
      expect(useChatStore.getState().error).toContain(
        'the model endpoint answered HTTP 503',
      ),
    )
    expect(draftField().value).toBe(DRAFT)
  })

  it('a refused post is reported, and the draft survives', async () => {
    askOf({ answer: { detail: 'no such agent' }, status: 422 })
    renderComposer()
    writeDraft(DRAFT)

    await userEvent.click(wand())

    await waitFor(() => expect(useChatStore.getState().error).toContain('no such agent'))
    expect(draftField().value).toBe(DRAFT)
  })
})
