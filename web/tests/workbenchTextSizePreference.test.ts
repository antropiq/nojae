import { beforeEach, describe, expect, it } from 'vitest'

import {
  TEXT_SIZE_DEFAULT_STEP,
  TEXT_SIZE_STEP_COUNT,
} from '../src/shared/domain/text-size-ladder'
import { loadTextSizeStep, useSessionStore } from '../src/store/session'
import { useChatStore } from '../src/store/chat'
import { resetChat } from './support/chat-harness'

// The conversation's text size is one number, one writer and one key. Nothing
// here paints anything: what is pinned is that a step survives the reload the
// store is hydrated by, that it never leaves the ladder, and that clearing the
// conversation does not touch it — the marks are the gutter's business.

const STEP_KEY = 'nojae:chatTextSizeStep'
const LAST = TEXT_SIZE_STEP_COUNT - 1

/** The step as it sits on disk, or null when the key is gone. */
function storedStep(): string | null {
  return window.localStorage.getItem(STEP_KEY)
}

function currentStep(): number {
  return useSessionStore.getState().textSizeStep
}

/** The field as it stood when the store was built, i.e. what a reload would restore. */
const stepAtBuild = useSessionStore.getState().textSizeStep

beforeEach(() => {
  window.localStorage.clear()
})

describe('the stored text-size step', () => {
  it('sits on the default step when nothing was stored', () => {
    expect(stepAtBuild).toBe(TEXT_SIZE_DEFAULT_STEP)
    expect(loadTextSizeStep()).toBe(TEXT_SIZE_DEFAULT_STEP)
  })

  it('moves the field and writes the key together', () => {
    const step = TEXT_SIZE_DEFAULT_STEP + 2
    useSessionStore.getState().setTextSizeStep(step)
    expect(currentStep()).toBe(step)
    expect(storedStep()).toBe(String(step))
    expect(loadTextSizeStep()).toBe(step)
  })

  it('reads back a garbage stored value as the default step', () => {
    for (const raw of ['', '   ', 'abc', '3.5', '-1', String(LAST + 1)]) {
      window.localStorage.setItem(STEP_KEY, raw)
      expect(loadTextSizeStep()).toBe(TEXT_SIZE_DEFAULT_STEP)
    }
  })

  it('lands inside today\'s ladder on a stored step from a wider one', () => {
    window.localStorage.setItem(STEP_KEY, '40')
    const step = loadTextSizeStep()
    expect(step).toBeGreaterThanOrEqual(0)
    expect(step).toBeLessThanOrEqual(LAST)
  })

  it('holds a nonsense step inside the ladder before writing it', () => {
    useSessionStore.getState().setTextSizeStep(LAST + 5)
    expect(currentStep()).toBe(LAST)
    expect(storedStep()).toBe(String(LAST))

    useSessionStore.getState().setTextSizeStep(-5)
    expect(currentStep()).toBe(0)
    expect(storedStep()).toBe('0')

    useSessionStore.getState().setTextSizeStep(Number.NaN)
    expect(currentStep()).toBe(TEXT_SIZE_DEFAULT_STEP)
    expect(storedStep()).toBe(String(TEXT_SIZE_DEFAULT_STEP))
  })

  it('writes the default step rather than dropping the key', () => {
    useSessionStore.getState().setTextSizeStep(0)
    useSessionStore.getState().setTextSizeStep(TEXT_SIZE_DEFAULT_STEP)
    expect(storedStep()).toBe(String(TEXT_SIZE_DEFAULT_STEP))
    expect(loadTextSizeStep()).toBe(TEXT_SIZE_DEFAULT_STEP)
  })

  it('survives a cleared conversation and a screen switch', () => {
    resetChat()
    const step = LAST
    useSessionStore.getState().setTextSizeStep(step)

    useChatStore.getState().reset({ refetchHubs: false })
    useSessionStore.getState().setActiveView('editor')
    useSessionStore.getState().setActiveView('workbench')

    expect(storedStep()).toBe(String(step))
    expect(currentStep()).toBe(step)
    expect(loadTextSizeStep()).toBe(step)
  })
})
