import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

import { Composer } from '../src/features/workbench/composer/Composer'
import { endpointWaitLine, useChatStore } from '../src/store/chat'
import { useAgentsStore } from '../src/store/agents'
import { resetChat } from './support/chat-harness'
import type { AgentsPayload } from '../src/shared/api/schema/agents'

// ---------------------------------------------------------------------------
// The component half of the wait: the composer strip carries **one** quiet line.
//
// The store suite (`chatEndpointWaitLine.test.ts`) proves the line is SSE-derived
// and that the transcript keeps no trace of it. What is asserted here is the
// surface: the line is a status and not an alert (a wait is not a failure), it
// quotes the endpoint's sentence as plain text, it renders nothing at all when no
// wait is in progress, and it adds no control — the composer stays shut through
// the wait and Stop is already in the row.
// ---------------------------------------------------------------------------

const WAIT = {
  attempt: 2,
  budget: 3,
  waitSeconds: 10,
  message: 'the model endpoint answered HTTP 502',
}

const LINE = 'Reconnecting 2/3 — the model endpoint answered HTTP 502 · retrying in 10s'

const agents: AgentsPayload = {
  agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'model-1' }],
}

function renderComposer() {
  return render(<Composer agents={agents} config={{ models: [] }} batch={{ active: false }} />)
}

function line(): HTMLElement | null {
  return screen.queryByTestId('composer-endpoint-wait')
}

beforeEach(() => {
  resetChat()
  useAgentsStore.setState({ current: 'code', notice: null })
})

afterEach(() => {
  cleanup()
  resetChat()
})

describe('the wait’s one line in the composer strip', () => {
  it('renders the frame’s sentence verbatim, as a status', () => {
    renderComposer()
    act(() => {
      useChatStore.setState({ endpointWait: WAIT, phase: 'reconnecting' })
    })

    const shown = line()
    expect(shown).not.toBeNull()
    expect(shown?.textContent).toBe(LINE)
    expect(shown).toHaveAttribute('role', 'status')
    expect(shown).toHaveAttribute('title', LINE)
  })

  // Markup in the endpoint's sentence stays words: the line is never markdown and
  // never HTML.
  it('quotes a sentence carrying markup as plain text', () => {
    renderComposer()
    act(() => {
      useChatStore.setState({
        endpointWait: { ...WAIT, message: 'upstream <b>502</b> [Bad *Gateway*]' },
      })
    })

    const shown = line()
    expect(shown?.textContent).toContain('<b>502</b> [Bad *Gateway*]')
    expect(shown?.querySelector('b')).toBeNull()
  })

  // Nothing to say → nothing rendered: no box, no reserved space.
  it('renders nothing at all when no wait is in progress', () => {
    renderComposer()
    expect(line()).toBeNull()
  })

  // The line is content and nothing else: it opens no message in the transcript and
  // adds no control. The composer is shut through the wait, and Stop — which ends
  // it — is already in the row.
  it('adds no message and no control, and leaves Stop live', () => {
    renderComposer()
    act(() => {
      useChatStore.setState({ endpointWait: WAIT, phase: 'reconnecting' })
    })

    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(screen.queryByTestId('composer-send')).toBeNull()
    expect(screen.getByTestId('composer-stop')).toBeEnabled()
    // The line itself answers nothing.
    expect(line()?.querySelectorAll('button')).toHaveLength(0)
  })

  // The wording rule, read where it is drawn: the label survives, and nothing else
  // about the line calls the app's own link a network or a reconnect.
  it('names no network and no reconnect of its own', () => {
    const text = endpointWaitLine(WAIT)
    expect(text.startsWith('Reconnecting 2/3')).toBe(true)
    expect(text).not.toMatch(/network/i)
    expect(text.replace('Reconnecting', '')).not.toMatch(/reconnect/i)
  })
})
