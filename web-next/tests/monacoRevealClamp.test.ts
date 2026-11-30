import { describe, expect, it, vi } from 'vitest'

import { clampReveal } from '../src/features/editor/monaco-surface'
import { monacoWidgetRules } from './support/monaco-styles'

// The clamp is the half of the search reveal that is testable without Monaco: the
// surface cannot be driven in jsdom (it needs a canvas — see `probe-monaco.test.ts`),
// so the queue's *decision* — which position, if any, gets handed to
// `revealLineInCenter`/`setPosition` — lives here as a pure function over the two facts
// a model can answer: the line count and a line's max column.
//
// A stale hit (the file changed since the scan) must clamp rather than throw: Monaco's
// own behaviour for an out-of-range position is not part of the contract, and a silent
// clamp beats an exception inside a click handler.

// A 3-line model; every line is 10 chars wide, so `getLineMaxColumn` is 11.
const LINE_COUNT = 3
const maxColumnFor = () => 11

function clamp(position: unknown) {
  return clampReveal(position, LINE_COUNT, maxColumnFor)
}

describe('clampReveal', () => {
  it('passes a position inside the file through unchanged', () => {
    expect(clamp({ line: 2, column: 4 })).toEqual({ line: 2, column: 4 })
    expect(clamp({ line: 1, column: 1 })).toEqual({ line: 1, column: 1 })
    expect(clamp({ line: 3, column: 11 })).toEqual({ line: 3, column: 11 })
  })

  it('clamps a line past the end to the last line', () => {
    expect(clamp({ line: 999, column: 1 })).toEqual({ line: 3, column: 1 })
  })

  it('clamps a column past the line end to that line max column', () => {
    expect(clamp({ line: 1, column: 400 })).toEqual({ line: 1, column: 11 })
    // …and it asks about the *clamped* line, not the one the hit named.
    const spy = vi.fn((line: number) => (line === 3 ? 5 : 11))
    expect(clampReveal({ line: 9, column: 400 }, LINE_COUNT, spy)).toEqual({
      line: 3,
      column: 5,
    })
    expect(spy).toHaveBeenCalledWith(3)
  })

  it('keeps an empty single-line model addressable', () => {
    // A buffer Monaco reports as 1 line with max column 1: a hit from a scan of a file
    // that has since been emptied still lands, at (1, 1).
    expect(clampReveal({ line: 4, column: 7 }, 1, () => 1)).toEqual({ line: 1, column: 1 })
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', '12:4'],
    ['a missing column', { line: 2 }],
    ['a zero line', { line: 0, column: 1 }],
    ['a negative line', { line: -3, column: 1 }],
    ['a zero column', { line: 2, column: 0 }],
    ['a negative column', { line: 2, column: -1 }],
    ['a fractional line', { line: 2.5, column: 1 }],
    ['a fractional column', { line: 2, column: 1.5 }],
    ['a NaN line', { line: NaN, column: 1 }],
    ['a string line', { line: '2', column: 1 }],
  ])('rejects %s as null', (_label, position) => {
    expect(clamp(position)).toBeNull()
  })
})

// The find widget's buttons are Monaco's own icon marks, and the app's style block is
// what puts them back on the codicon face: the widget's own rule carries a `font`
// shorthand, which resets the family Monaco's theme service set, and the buttons draw a
// box instead of an arrow. Both halves of that fix are easy to undo by accident — a
// weaker selector silently stops applying the moment the widget's markup shifts, and a
// rule that names the wrong family restates nothing — so the shape of the emitted CSS is
// asserted here. On the **rendered** rules rather than on a stylesheet file: the block is
// Emotion's, and what a test can read is what it emits.

/** The one rule that puts the widget's marks back on the icon face. */
function codiconRule() {
  return monacoWidgetRules().find((rule) => rule.declarations['font-family'] === 'codicon')
}

describe('the find widget icon rule', () => {
  it('names the codicon family on the find widget buttons', () => {
    const rule = codiconRule()
    expect(rule, 'the widget buttons carry a rule of their own').toBeTruthy()
    // Both kinds of mark the widget builds: the action buttons and the in-widget toggle
    // whose class is the icon's own name.
    const selectors = (rule?.selector ?? '').split(',').map((item) => item.trim())
    expect(selectors).toContain('.monaco-editor .find-widget .button')
    expect(selectors).toContain('.monaco-editor .find-widget .codicon-find-selection')
  })

  it('restates only the family, leaving the widget its own size and colours', () => {
    // A `font` shorthand here would reset the size Monaco authored for the widget's
    // buttons — the family is the only property this fix owns.
    expect(Object.keys(codiconRule()?.declarations ?? {})).toEqual(['font-family'])
  })
})
