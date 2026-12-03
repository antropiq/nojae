import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import {
  playSessionEnded,
  resetSessionSoundEdge,
  resetSessionSoundUnlock,
  useSessionSound,
} from '../src/shared/hooks/use-session-sound'

// Layer 1 (jsdom): the autoplay probe — the muted play() the first gesture runs
// to lift the browser's gate. It is the same element the chime later rings, so
// the probe must never be heard and must never leave that element running.
//
// The gate itself cannot be reproduced in jsdom: what is asserted here is the
// bookkeeping around play(), which is where the bug was.

// A media element whose play() promise the test resolves by hand, so a second
// gesture can land while the first probe is still in flight.
class PendingAudio {
  src: string
  volume = 1
  preload = 'none'
  muted = false
  currentTime = 0
  paused = true
  /** Every play() call, with the element's muted flag at that moment. */
  static calls: { muted: boolean }[] = []
  /** Every element built, so a case can read the one at rest. */
  static instances: PendingAudio[] = []
  static resolve: (() => void)[] = []
  static reject: ((error: Error) => void)[] = []

  constructor(src: string) {
    this.src = src
    PendingAudio.instances.push(this)
  }

  play(): Promise<void> {
    PendingAudio.calls.push({ muted: this.muted })
    this.paused = false
    return new Promise<void>((resolve, reject) => {
      PendingAudio.resolve.push(() => {
        resolve()
      })
      PendingAudio.reject.push(reject)
    })
  }

  pause(): void {
    this.paused = true
  }
}

function gesture(): void {
  act(() => {
    window.dispatchEvent(new Event('pointerdown'))
  })
}

async function settlePending(): Promise<void> {
  await act(async () => {
    for (const resolve of PendingAudio.resolve.splice(0)) resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  PendingAudio.calls = []
  PendingAudio.instances = []
  PendingAudio.resolve = []
  PendingAudio.reject = []
  vi.stubGlobal('Audio', PendingAudio)
  resetSessionSoundEdge()
  resetSessionSoundUnlock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderSound() {
  return renderHook(() => useSessionSound({ chat: { phase: 'idle' }, batch: { active: false } }))
}

describe('useSessionSound: the autoplay probe', () => {
  it('probes the element muted, and leaves it paused for the real chime', async () => {
    const sound = renderSound()

    gesture()
    expect(PendingAudio.calls).toHaveLength(1)
    expect(PendingAudio.calls[0]?.muted).toBe(true)

    await settlePending()
    expect(sound.result.current.enabled).toBe(true)
    sound.unmount()
  })

  // The bug: a cold tab is still downloading the clip, so the probe's play() is
  // pending when the next click lands. A second probe would then unmute an
  // element the first one left playing, and the muted probe became audible.
  it('runs one probe at a time', async () => {
    const sound = renderSound()

    gesture()
    gesture()
    gesture()
    expect(PendingAudio.calls).toHaveLength(1)

    await settlePending()
    // Settled means nothing is left playing: no probe tail can leak out later.
    expect(PendingAudio.calls.every((call) => call.muted)).toBe(true)
    sound.unmount()
  })

  // A refused probe must arm again: the next gesture is the retry.
  it('re-arms when the browser refuses the probe', async () => {
    const sound = renderSound()

    gesture()
    await act(async () => {
      for (const reject of PendingAudio.reject.splice(0)) reject(new Error('blocked'))
      await Promise.resolve()
      await Promise.resolve()
    })

    gesture()
    expect(PendingAudio.calls).toHaveLength(2)
    sound.unmount()
  })

  // The bug on Safari: opening the Editor is the first click, so the probe runs
  // then. The element it leaves behind must stay muted — pause() is not instant
  // there, and an unmuted element still finishing its probe is audible.
  it('leaves the element muted after the probe settles', async () => {
    const sound = renderSound()

    gesture()
    await settlePending()
    expect(PendingAudio.instances).toHaveLength(1)
    expect(PendingAudio.instances[0]?.muted).toBe(true)
    expect(PendingAudio.instances[0]?.paused).toBe(true)

    sound.unmount()
  })

  // The chime is the one place playback must be audible: whatever the probe left
  // the element as, the real ring unmutes it.
  it('unmutes the element for the real chime', () => {
    playSessionEnded()
    expect(PendingAudio.instances[0]?.muted).toBe(false)
    expect(PendingAudio.calls).toHaveLength(1)
  })
})
