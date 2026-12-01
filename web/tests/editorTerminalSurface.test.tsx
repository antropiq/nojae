import { describe, expect, it } from 'vitest'

import { theme } from '../src/app/theme'
import { colorRoles } from '../src/app/theme/roles'
import {
  TERM_HOST_CLASS,
  terminalSurfaceStyles,
} from '../src/features/editor/terminal/terminal-surface'
import { emotionRules, ruleDeclarations } from './support/emotion-rules'

// ---------------------------------------------------------------------------
// The terminal's surface rules — why no black band sits between the pane and
// the status bar.
//
// xterm's own stylesheet paints `.xterm-viewport` `#000` and switches a native
// scrollbar on (`overflow-y: scroll`). The emulator fits **whole rows**, so the
// slice of the pane left under the last row is whatever the splitter drag left
// there — and it was showing that black through, full width, with a scrollbar
// handle in it. The reported symptom ("a black line at the bottom, bigger or
// smaller when the splitter moves") is exactly that slice.
//
// jsdom lays nothing out and loads no stylesheet, so the fix is pinned where it
// is written: the Emotion block the pane renders, read the way the Monaco widget
// block is read. Two halves must both hold — the viewport takes the app surface
// (so the leftover slice is invisible), and its native scrollbar is gone (so the
// handle goes with it). xterm's own slider in `.xterm-scrollable-element` is
// untouched, so nothing is lost by hiding the native one.
// ---------------------------------------------------------------------------

const VIEWPORT = `.${TERM_HOST_CLASS} .xterm .xterm-viewport`

function rules() {
  return emotionRules(terminalSurfaceStyles)
}

describe('the terminal’s xterm viewport', () => {
  it('takes the app surface instead of xterm’s black', () => {
    const body = ruleDeclarations(rules(), VIEWPORT)
    expect(body, `${VIEWPORT} has a rule of its own`).not.toBeNull()
    // The theme's own variable, not a hard-coded colour: the viewport must follow
    // the scheme the same way the panel around it does, in light and dark alike.
    expect(body?.['background-color']).toBe(theme.getCssVar(colorRoles.surface))
  })

  it('hides its native scrollbar, in Firefox and in Chromium/Safari', () => {
    // A leftover slice can never be scrolled anyway (the pane's own scroller is
    // xterm's themed slider), so the native track is only a stray handle.
    expect(ruleDeclarations(rules(), VIEWPORT)?.['scrollbar-width']).toBe('none')

    const pseudo = ruleDeclarations(rules(), `${VIEWPORT}::-webkit-scrollbar`)
    expect(pseudo, 'the WebKit half is what Chromium honours').not.toBeNull()
    expect(pseudo?.width).toBe('0')
    expect(pseudo?.height).toBe('0')
  })

  it('is scoped to the terminal host, not applied app-wide', () => {
    // `.xterm-viewport` exists only inside this pane, but an unscoped rule here
    // would also be the template for the next one: the fix names its host.
    const hiding = rules().filter((rule) => rule.declarations['scrollbar-width'] === 'none')
    expect(hiding.length).toBeGreaterThan(0)
    for (const rule of hiding) {
      expect(rule.selector).toContain(`.${TERM_HOST_CLASS}`)
    }
  })
})

// The font stack's own ordering is `terminalFontProbe.test.tsx`'s subject; this file
// is the pane's DOM, which is where the black band used to be.
