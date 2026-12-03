import { afterEach, describe, expect, it } from 'vitest'

import { terminalPalette } from '../src/features/editor/terminal/terminal-surface'
import { THEME_ATTRIBUTE } from '../src/app/pre-paint'
import { solarizedDarkAnsi } from '../src/app/theme/solarized'

// ---------------------------------------------------------------------------
// The emulator's palette follows the scheme the document is on.
//
// The three role-backed colours are the pane's own surface, text and caret, and
// they are whatever the published variables carry — jsdom publishes none, so they
// are not what this pins. What is pinned is the one set no role answers with: the
// 16 ANSI colours a shell paints its output with. Naming them is the dark
// scheme's business (Solarized, so ANSI black is not `#000000` on a Solarized
// background); the light scheme leaves them to xterm's own defaults.
// ---------------------------------------------------------------------------

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

describe('the terminal palette', () => {
  it('names the ANSI block on the dark scheme', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const palette = terminalPalette()
    expect(palette.black).toBe(solarizedDarkAnsi.black)
    expect(palette.brightYellow).toBe(solarizedDarkAnsi.brightYellow)
    // The pane's own three are always there, whatever the scheme.
    expect(palette).toHaveProperty('background')
    expect(palette).toHaveProperty('foreground')
    expect(palette).toHaveProperty('cursor')
  })

  it('leaves xterm its own ANSI defaults on the light scheme', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    const palette = terminalPalette()
    expect(Object.keys(palette)).toEqual(['background', 'foreground', 'cursor'])
  })
})
