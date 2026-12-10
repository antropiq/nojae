import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { StatusBar } from '../src/features/workbench/status/StatusBar'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import {
  IDLE_BATCH,
  IDLE_CHAT,
  type BarBatchState,
  type BarChatState,
} from '../src/shared/domain/bar-state'
import { PHASES_IN_FLIGHT } from '../src/shared/domain/inference-state'

// ---------------------------------------------------------------------------
// The status strip's running light.
//
// What is pinned here is the contract, not the look: that the light is drawn
// exactly when a session runs and never otherwise, and that it agrees with the
// state readout beside it about which turns count as running. The tone, the
// gradient and the breathing are styling — an e2e concern, never asserted here.
//
// The light is decoration, so it is not announced: the readout next to it is the
// one surface that says what the session is doing, and a second reading of the
// same fact would say it twice.
// ---------------------------------------------------------------------------

/** Every route answered empty: this file is about the light, not about a read. */
function stubbedBackend() {
  return vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response)
}

beforeEach(() => {
  vi.stubGlobal('fetch', stubbedBackend())
  useChatStore.setState({ phase: 'idle', lotActive: false })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  useChatStore.setState({ phase: 'idle', lotActive: false })
})

function renderBar({
  chat = IDLE_CHAT,
  batch = IDLE_BATCH,
}: { chat?: BarChatState; batch?: BarBatchState } = {}) {
  return render(
    <Providers>
      <StatusBar chat={chat} batch={batch} />
    </Providers>,
  )
}

function light(): HTMLElement | null {
  return screen.queryByTestId('workbench-session-glow')
}

describe('the status strip running light', () => {
  it('is not drawn while the session is idle', () => {
    renderBar()

    expect(light()).toBeNull()
  })

  // Every in-flight phase lights it, read off the app's one list rather than a
  // second copy of it: a phase added to the union cannot leave the light dark.
  it('is lit for every in-flight phase', () => {
    for (const phase of PHASES_IN_FLIGHT) {
      const { unmount } = renderBar({ chat: { phase } })
      expect(light(), `phase ${phase}`).not.toBeNull()
      unmount()
    }
  })

  it('is lit while a lot runs, with the phase back to idle', () => {
    // The lot owns the conversation across the gap between two task turns, which
    // is exactly when the phase is idle and a task is still owed.
    renderBar({ batch: { active: true, status: 'running' } })

    expect(light()).not.toBeNull()
  })

  it('goes dark again once the lot ends', () => {
    const { rerender } = renderBar({ batch: { active: true, status: 'running' } })
    expect(light()).not.toBeNull()

    rerender(
      <Providers>
        <StatusBar chat={IDLE_CHAT} batch={{ active: false, status: 'finished' }} />
      </Providers>,
    )
    expect(light()).toBeNull()
  })

  // The light and the readout answer the same question from the same two halves,
  // so a turn that is plainly running cannot leave one lit and the other idle.
  it('is lit exactly when the state readout is not idle', () => {
    for (const phase of PHASES_IN_FLIGHT) {
      const { unmount } = renderBar({ chat: { phase } })
      expect(light(), `phase ${phase}`).not.toBeNull()
      expect(screen.getByTestId('workbench-state-readout')).not.toHaveAccessibleName('idle')
      unmount()
    }

    const { unmount } = renderBar()
    expect(light()).toBeNull()
    expect(screen.getByTestId('workbench-state-readout')).toHaveAccessibleName('idle')
    unmount()
  })

  it('is decoration, so the readout stays the one surface that announces the state', () => {
    renderBar({ chat: { phase: 'answering' } })

    expect(light()).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('workbench-state-readout')).toHaveAccessibleName('answering')
  })
})
