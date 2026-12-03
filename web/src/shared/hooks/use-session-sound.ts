import { useEffect, useState } from 'react'

import {
  inferenceRunning,
  type BatchActivityState,
  type ChatPhaseState,
} from '../domain/inference-state'

// Audible twin of the tab-title glyph: the same edge, heard instead of seen.
// When the app goes back to "no inference in flight" — the moment the tab
// switches from ⚡ to ✨ — the browser tab is usually the only thing still on
// screen, so a short chime is what actually tells the user their conversation
// is over.
//
// Deliberately one edge on `inferenceRunning()` rather than a watch on the chat
// phase: the shared predicate keeps ⚡/✨ and the chime telling the same story,
// and it means a batch lot chimes once when the lot is done, not once per task
// turn (the phase is 'idle' between turns while a task is still owed). The flip
// back to idle caused by Stop/Pause chimes too.

// The clip is a build asset, not a server route: Vite hashes it into
// `web-next/dist/assets/` (like the fonts in `src/fonts/`), so nothing on the
// backend plays or serves audio.
import sessionEndedUrl from '../../assets/sounds/session_ended.mp3'

const STORAGE_KEY = 'nojae:sound'

// The clip is mastered loud enough to cut through, so it is turned down here
// rather than re-encoded — a notification has to be audible, not startling.
const PLAYBACK_VOLUME = 0.6

// One module owns the switch and the clip, so N components reading the toggle
// cannot ring N clips on one edge.
function storedEnabled(): boolean {
  try {
    // Only an explicit "0" mutes: a first run (and a storage-less private
    // mode) plays.
    return window.localStorage.getItem(STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

let enabled = storedEnabled()
const listeners = new Set<(value: boolean) => void>()

function writeEnabled(value: boolean): void {
  enabled = value
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // Storage disabled: the toggle still works for this session.
  }
  for (const listener of listeners) listener(value)
}

// Built on first use, so a session that never reaches an idle edge and a muted
// session never fetch the clip.
let audio: HTMLAudioElement | null = null

function element(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio(sessionEndedUrl)
    audio.volume = PLAYBACK_VOLUME
    audio.preload = 'auto'
  }
  return audio
}

// Browsers gate audio playback on "this page has been interacted with", and the
// chime is fired by a state change, not by a click handler — so Safari (and a
// strict Chrome) can refuse it. The gate lifts for an element whose play() was
// once called from inside a real gesture, so the first click or keypress does
// exactly that, muted and for zero duration.
//
// One probe at a time, and the listeners come off *before* play() is called: the
// clip is still downloading on a cold load, so its promise is pending while the
// user's next click lands. A second probe would then resolve on an element the
// first one left playing, and unmuting it makes the muted probe audible — the
// chime heard without a turn having ended.
let unlocking = false

function listen(on: boolean): void {
  const method = on ? 'addEventListener' : 'removeEventListener'
  window[method]('pointerdown', unlock)
  window[method]('keydown', unlock)
}

// Stop the probe, and leave the element **muted**: Safari's pause() is not
// immediate, so unmuting here would let the probe's already-buffered tail out of
// the speakers — the chime heard on the first click (opening the Editor, say),
// with no turn ended. The element rests muted and the real chime unmutes itself.
function settle(media: HTMLAudioElement): void {
  media.pause()
  media.currentTime = 0
}

function unlock(): void {
  if (unlocking) return
  unlocking = true
  listen(false)
  const media = element()
  media.muted = true
  media
    .play()
    .then(() => settle(media))
    // Still gated (an automated browser, a blocked autoplay setting): settle it
    // anyway — a refused play() can still leave the element running — and listen
    // again so the next gesture retries.
    .catch(() => {
      settle(media)
      listen(true)
    })
    .finally(() => {
      unlocking = false
    })
}

let unlockArmed = false

function armUnlock(): void {
  if (unlockArmed) return
  unlockArmed = true
  listen(true)
}

export function playSessionEnded(): void {
  if (!enabled) return
  const media = element()
  // The element rests muted (the probe left it that way, and so does the mute
  // switch): the chime is the one place playback must be audible.
  media.muted = false
  // Rewind first: two ends close together each get the whole clip instead of
  // its fading tail.
  media.currentTime = 0
  // A rejected promise is only the autoplay gate refusing us; there is nothing
  // to recover from here, and an unhandled rejection would bury real errors.
  media.play().catch(() => {})
}

// The verdict as last seen, shared app-wide: the edge belongs to whoever
// observes it first, so several hook instances still ring one clip.
let lastRunning = false

function observeEdge(running: boolean): void {
  const wasRunning = lastRunning
  lastRunning = running
  if (wasRunning && !running) playSessionEnded()
}

/** For a suite that walks the edge case by case: forget the last verdict. */
export function resetSessionSoundEdge(): void {
  lastRunning = false
}

/** For a suite that probes the autoplay unlock: forget the armed/pending state and
 * the element it left at rest. */
export function resetSessionSoundUnlock(): void {
  listen(false)
  unlockArmed = false
  unlocking = false
  audio = null
}

/**
 * Rings the chime on the busy→idle edge, and answers the mute switch.
 *
 * The caller hands over the two state halves the verdict reads — the chat phase
 * and the batch lot — so the predicate stays the single copy in
 * `shared/domain/inference-state.ts` and this hook owns no phase list.
 */
export function useSessionSound({
  chat,
  batch,
}: {
  chat: ChatPhaseState
  batch: BatchActivityState
}): { enabled: boolean; toggle: () => void } {
  const running = inferenceRunning({ chat, batch })
  const [switched, setSwitched] = useState(enabled)

  useEffect(() => {
    armUnlock()
    observeEdge(running)
  }, [running])

  useEffect(() => {
    const listener = (value: boolean) => setSwitched(value)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  function toggle(): void {
    // The switch only arms or disarms the chime: the clip is heard at a session
    // end, never as a preview of the click that changed the setting.
    writeEnabled(!enabled)
  }

  return { enabled: switched, toggle }
}
