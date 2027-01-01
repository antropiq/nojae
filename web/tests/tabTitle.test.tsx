import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import type { ChatPhase } from '../src/shared/domain/inference-state'

// The browser tab is the only thing on screen while the app's tab is in the
// background, so it carries one bit: ⚡ while an inference runs, ✨ when none
// does. The glyph and the chime must never disagree about which turn just
// ended, and both read `inferenceRunning` — so the verdicts asserted here are
// the ones the sound suite asserts, seen instead of heard.
//
// The hook reads the base text once, at import time, so the title is stated
// before the module is loaded — the same order index.html and the bundle have.
document.title = 'Nojaé'

const { useTabTitle } = await import('../src/shared/hooks/use-tab-title')

afterEach(() => {
  document.title = 'Nojaé'
})

const FOLDER = '/Users/someone/dev/nojae'

function titleFor(phase: ChatPhase, active: boolean, workspace = FOLDER): string {
  const { unmount } = renderHook(
    ({ phase, active, workspace }) =>
      useTabTitle({ chat: { phase }, batch: { active }, workspace }),
    { initialProps: { phase, active, workspace } },
  )
  const title = document.title
  unmount()
  return title
}

describe('the tab title', () => {
  it('carries the running mark while a reply is in flight', () => {
    expect(titleFor('answering', false)).toBe('⚡ nojae')
  })

  it('carries the running mark while a lot runs, phase or no phase', () => {
    expect(titleFor('idle', true)).toBe('⚡ nojae')
  })

  it('carries the resting mark when neither runs', () => {
    expect(titleFor('idle', false)).toBe('✨ nojae')
  })

  it('names the folder the tab works on, not the app', () => {
    expect(titleFor('idle', false, '/home/dev/other-project')).toBe('✨ other-project')
  })

  it('falls back to the app name while the tab has no folder yet', () => {
    expect(titleFor('idle', false, '')).toBe('✨ Nojaé')
  })

  it('follows the verdict across a re-render, and never stacks a prefix', () => {
    const { rerender, unmount } = renderHook(
      ({ phase, active, workspace }) =>
        useTabTitle({ chat: { phase }, batch: { active }, workspace }),
      {
        initialProps: { phase: 'reasoning', active: false, workspace: FOLDER } as {
          phase: ChatPhase
          active: boolean
          workspace: string
        },
      },
    )

    act(() => {
      rerender({ phase: 'idle', active: false, workspace: FOLDER })
    })
    expect(document.title).toBe('✨ nojae')

    act(() => {
      rerender({ phase: 'idle', active: false, workspace: '/home/dev/elsewhere' })
    })
    expect(document.title).toBe('✨ elsewhere')

    unmount()
  })
})
