import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import {
  inferenceRunning,
  PHASES_IN_FLIGHT,
  type ChatPhase,
} from '../src/shared/domain/inference-state'
import {
  playSessionEnded,
  resetSessionSoundEdge,
  useSessionSound,
} from '../src/shared/hooks/use-session-sound'

// Layer 1 (jsdom): when the end-of-session chime rings. The rule itself is the
// busy -> idle edge of `inferenceRunning()` — the same predicate the ⚡/✨ tab
// glyph uses — so both are asserted here instead of in a browser: the only
// browser-specific part (the autoplay gate) cannot be reproduced in jsdom.

// jsdom implements no media playback, so Audio is replaced with a recorder:
// the assertion is about *whether and how often* play() is reached, not about
// sound coming out of a speaker.
const played: { src: string; muted: boolean; volume: number }[] = []

class FakeAudio {
  src: string
  volume = 1
  preload = 'none'
  muted = false
  currentTime = 0

  constructor(src: string) {
    this.src = src
  }

  play() {
    played.push({ src: this.src, muted: this.muted, volume: this.volume })
    return Promise.resolve()
  }

  pause() {}
}

interface Verdict {
  phase: ChatPhase
  active: boolean
}

// The shape the hook reads, built from the two halves a store would hand it.
function soundState({ phase, active }: Verdict) {
  return { chat: { phase }, batch: { active } }
}

// The verdict the surfaces read, asked of the same two halves the hook is given.
function runningOf(verdict: Verdict): boolean {
  return inferenceRunning(soundState(verdict))
}

function renderSound(initial: Verdict) {
  return renderHook((verdict: Verdict) => useSessionSound(soundState(verdict)), {
    initialProps: initial,
  })
}

let idle = renderSound({ phase: 'idle', active: false })

function rerenderTo(verdict: Verdict) {
  act(() => {
    idle.rerender(verdict)
  })
}

beforeEach(() => {
  vi.stubGlobal('Audio', FakeAudio)
  played.length = 0
  resetSessionSoundEdge()
  idle.unmount()
  idle = renderSound({ phase: 'idle', active: false })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('inferenceRunning: one predicate, two indicators', () => {
  it('is idle only when no lot and no reply is in flight', () => {
    expect(runningOf({ phase: 'idle', active: false })).toBe(false)
  })

  it('stays busy across a batch turn gap', () => {
    expect(runningOf({ phase: 'idle', active: true })).toBe(true)
  })

  // The wait on a refused endpoint is a busy phase too: the turn is still in
  // flight, so the glyph keeps ⚡ and the chime stays silent. Derived from the
  // exported list, so the case cannot go stale when a phase is added.
  it('stays busy for every phase the list names', () => {
    for (const phase of PHASES_IN_FLIGHT) {
      expect(runningOf({ phase, active: false })).toBe(true)
    }
  })

  // The list is not "any phase at all": 'idle' stays outside it, so the chime
  // still has an edge to ring on.
  it('is idle for a phase the list does not name', () => {
    expect(PHASES_IN_FLIGHT).not.toContain('idle')
    expect(runningOf({ phase: 'idle', active: false })).toBe(false)
  })
})

describe('useSessionSound: rings on the busy -> idle edge only', () => {
  it('chimes when a streamed reply ends', () => {
    rerenderTo({ phase: 'answering', active: false })
    expect(played).toHaveLength(0)

    rerenderTo({ phase: 'idle', active: false })
    expect(played).toHaveLength(1)
    expect(played[0]?.muted).toBe(false)
    expect(played[0]?.src).toContain('session_ended')
  })

  it('does not chime between two batch task turns', () => {
    rerenderTo({ phase: 'answering', active: true })
    rerenderTo({ phase: 'idle', active: true }) // task N done, another owed
    expect(played).toHaveLength(0)

    rerenderTo({ phase: 'idle', active: false }) // the lot is over
    expect(played).toHaveLength(1)
  })

  // A wait on a refused endpoint must not read as the end of a reply: the phase
  // moves from `answering` to `reconnecting` mid-turn, and that step crosses no
  // busy -> idle edge. Getting this wrong is the feature's most likely bug — the
  // chime ringing, and the tab glyph going to ✨, while the composer is still
  // locked.
  it('does not chime while a reply waits on a refused endpoint', () => {
    rerenderTo({ phase: 'answering', active: false })
    rerenderTo({ phase: 'reconnecting', active: false })
    expect(played).toHaveLength(0)

    rerenderTo({ phase: 'answering', active: false }) // the replayed round answered
    expect(played).toHaveLength(0)
  })

  it('stays silent while muted', () => {
    const reader = renderSound({ phase: 'idle', active: false })
    act(() => {
      reader.result.current.toggle()
    })
    expect(reader.result.current.enabled).toBe(false)
    played.length = 0

    rerenderTo({ phase: 'answering', active: false })
    rerenderTo({ phase: 'idle', active: false })
    expect(played).toHaveLength(0)

    // Back to audible, so the next case starts where this app does.
    act(() => {
      reader.result.current.toggle()
    })
    expect(reader.result.current.enabled).toBe(true)
    reader.unmount()
  })

  it('is silent on boot: no chime without a preceding inference', () => {
    expect(played).toHaveLength(0)
    playSessionEnded()
    expect(played).toHaveLength(1)
  })

  // Several components read the switch; the clip is one, so one edge rings once.
  it('rings once when two readers share the edge', () => {
    const second = renderSound({ phase: 'idle', active: false })

    rerenderTo({ phase: 'answering', active: false })
    act(() => {
      second.rerender({ phase: 'answering', active: false })
    })

    rerenderTo({ phase: 'idle', active: false })
    act(() => {
      second.rerender({ phase: 'idle', active: false })
    })

    expect(played).toHaveLength(1)
    second.unmount()
  })
})
