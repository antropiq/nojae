// Which Enter sends, which writes a newline, and which stages.
//
// By default Enter sends and Shift+Enter writes a newline; the composer's toggle
// inverts that pair, so a multi-line draft can be written and reread before it is
// handed to the model. The staging chord is read **before** this flag, so
// Ctrl/Cmd+Enter means the same thing in both settings — a gesture whose meaning
// flipped with a keyboard habit would be unusable.
//
// The preference is **per browser** (`localStorage`), and deliberately never sent
// anywhere: which key sends is a habit of this browser, not a property of the
// conversation. It is read from storage at mount and written by one function, so
// the stored value can never disagree with the live one.

import { useCallback, useState } from 'react'

// Exported so a test can assert the write-through without repeating the name.
export const ENTER_SENDS_KEY = 'nojae:composerEnterSends'

// Only an explicit "0" flips the behaviour: a first run (and a storage-less
// private mode) keeps the Enter-sends default.
export function storedEnterSends(): boolean {
  try {
    return window.localStorage.getItem(ENTER_SENDS_KEY) !== '0'
  } catch {
    return true
  }
}

/** The one writer of the stored flag. */
export function writeEnterSends(value: boolean): void {
  try {
    window.localStorage.setItem(ENTER_SENDS_KEY, value ? '1' : '0')
  } catch {
    // Storage disabled: the toggle still works for this session.
  }
}

/** What one Enter keypress means, read off the event and the preference. */
export interface EnterGesture {
  sends: boolean
  stages: boolean
}

/**
 * An Enter from an IME candidate window belongs to the IME and does neither: the
 * browser flags that on the event itself. Shift is not consulted for the chord,
 * so Ctrl+Shift+Enter is still staging, and Alt is not part of it either.
 */
export function enterGesture(
  event: {
    key: string
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    isComposing?: boolean
  },
  enterSends: boolean,
): EnterGesture {
  if (event.key !== 'Enter' || event.isComposing === true) {
    return { sends: false, stages: false }
  }
  if (event.ctrlKey || event.metaKey) return { sends: false, stages: true }
  return { sends: enterSends ? !event.shiftKey : event.shiftKey, stages: false }
}

export function useComposerKeys() {
  const [enterSends, setEnterSends] = useState(storedEnterSends)

  const toggleEnterSends = useCallback(() => {
    setEnterSends((current) => {
      const next = !current
      writeEnterSends(next)
      return next
    })
  }, [])

  return { enterSends, toggleEnterSends }
}
