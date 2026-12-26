import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

// The table grid stylesheet. What is asserted is the contract the grid lives
// by: every colour answers from the palette variables (so both schemes are
// carried), no rule reaches a table outside the markdown wrapper class (the
// app's own chrome tables must not move), and a declared column alignment is
// never overridden by a blanket text-align. Sizes and scroll properties are
// deliberately not asserted — the grid's look is judged in the app.

const STYLESHEET = resolve(import.meta.dirname, '../src/app/theme/markdown-tables.css')
const ENTRY = resolve(import.meta.dirname, '../src/main.tsx')

/** The stylesheet's rules as `[selector, declarations]` pairs, comments gone. */
function rules(): [string, string][] {
  const css = readFileSync(STYLESHEET, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    (m) => [(m[1] ?? '').trim(), m[2] ?? ''] as [string, string],
  )
}

/** Selector parts that style a `table`, `th` or `td` element. */
function cellSelectors(): string[] {
  const found: string[] = []
  for (const [selector] of rules()) {
    for (const part of selector.split(',')) {
      if (/(^|[\s>+~])(table|th|td)(?![\w-])/.test(part.trim())) found.push(part.trim())
    }
  }
  return found
}

describe('the markdown table grid', () => {
  it('is imported once at startup, beside the code theme', () => {
    const entry = readFileSync(ENTRY, 'utf8')
    const imports = entry.match(/import '\.\/app\/theme\/markdown-tables\.css'/g) ?? []
    expect(imports).toHaveLength(1)
  })

  it('answers from the palette variables, with no literal colour', () => {
    const css = readFileSync(STYLESHEET, 'utf8')
    expect(css).toContain('var(--mui-palette-')
    // A literal colour would be right in one scheme and wrong in the other.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\(/)
  })

  it('roots every table rule at the markdown wrapper class', () => {
    const rooted = cellSelectors()
    expect(rooted.length).toBeGreaterThan(0)
    for (const selector of rooted) {
      expect(selector).toContain('.markdown-table-scroll')
    }
  })

  it('never overrides a declared column alignment', () => {
    for (const [selector, body] of rules()) {
      if (!/text-align/.test(body)) continue
      // A text-align may only apply where nothing was declared, or restate
      // the attribute marked wrote.
      expect(selector).toMatch(/\[align/)
    }
  })
})
