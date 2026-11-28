import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { TerminalFontProbe } from '../src/dev/terminal-font-probe'
import { TERMINAL_FONT_STACK } from '../src/dev/terminal-font-samples'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

// The four blocks of the face's `unicode-range`, restated here on purpose: the
// probe is only worth opening if it draws a character from every one of them.
const FACE_RANGES: Array<[number, number]> = [
  [0x2b80, 0x2b83],
  [0xe0a0, 0xe0ff],
  [0xe700, 0xe7c0],
  [0xf000, 0xf2ff],
]

describe('the terminal font probe', () => {
  it('puts the plain family before the Nerd one', () => {
    expect(TERMINAL_FONT_STACK.indexOf('JetBrains Mono')).toBeLessThan(
      TERMINAL_FONT_STACK.indexOf('JetBrains Mono Nerd'),
    )
  })

  it('draws a Latin line and a character from each range of the face', () => {
    render(<TerminalFontProbe />)
    expect(screen.getByTestId('font-probe-latin')).toHaveTextContent('quick brown fox')

    const drawn = screen
      .getAllByTestId(/^font-probe-glyphs-/)
      .flatMap((node) => Array.from(node.textContent ?? ''))
      .map((char) => char.codePointAt(0) ?? 0)

    for (const [lo, hi] of FACE_RANGES) {
      const name = `U+${lo.toString(16)}-${hi.toString(16)}`
      expect(drawn.some((cp) => cp >= lo && cp <= hi), `${name} is not drawn`).toBe(true)
    }
  })
})
