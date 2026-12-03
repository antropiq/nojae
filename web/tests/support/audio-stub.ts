import { vi } from 'vitest'

/**
 * jsdom implements no media playback: `HTMLMediaElement.play()` is a stub that
 * answers `undefined`, and the session-sound hook reads a promise off it (every
 * real browser hands one back, resolved or rejected by the autoplay gate). So a
 * suite that mounts the sound toggle replaces `Audio` with a recorder, and the
 * assertion stays about whether playback was reached — never about sound coming
 * out of a speaker.
 */
export function stubAudioPlayback(): void {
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
      return Promise.resolve()
    }

    pause() {}
  }

  vi.stubGlobal('Audio', FakeAudio)
}
