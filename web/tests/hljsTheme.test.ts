import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { renderMarkdown } from '../src/shared/render/markdown'

// The token colours the stylesheet paints fenced code with. The rule under test
// is the pairing: every token class a registered language actually emits must
// be one the theme names, or that token renders in the base text colour — the
// unhighlighted look the theme exists to remove. Asserting the contract this
// way (classes taken from hljs output, names taken from the stylesheet) keeps it
// true when a language is added, without pinning a colour or a selector order.

const STYLESHEET = resolve(import.meta.dirname, '../src/app/theme/hljs.css')

/** Every `hljs` class name the stylesheet colours, modifiers included. */
function themedClasses(): string[] {
  const css = readFileSync(STYLESHEET, 'utf8')
  const found = new Set<string>()
  for (const selector of css.match(/^\.[^\s{,][^{,]*/gm) ?? []) {
    for (const part of selector.split(/[\s.>+~]+/)) {
      if (part.startsWith('hljs')) found.add(part)
    }
  }
  return [...found]
}

/** The `hljs-*` classes hljs itself put on a snippet's tokens. */
function emittedClasses(html: string): string[] {
  const found = new Set<string>()
  for (const [, classes] of html.matchAll(/class="([^"]+)"/g)) {
    for (const name of (classes ?? '').split(/\s+/)) {
      if (name.startsWith('hljs-')) found.add(name)
    }
  }
  return [...found]
}

const SNIPPETS: [language: string, code: string][] = [
  ['json', '{\n  "property": "value",\n  "n": 1,\n  "ok": true\n}'],
  ['javascript', "const v = 'foo';\n// a comment\nfunction f(a) { return a; }"],
  ['typescript', 'interface T { a: string }\nconst x: number = 1;'],
  ['python', 'def f(x):\n    # comment\n    return x + 1'],
  ['bash', '# run it\nfor f in *; do echo "$f"; done'],
  ['yaml', 'key: value\nlist:\n  - item'],
  ['sql', 'SELECT a, b FROM t WHERE a = 1;'],
  ['diff', '+added\n-removed\n context'],
  ['ini', '[section]\nkey = value'],
]

describe('the code theme', () => {
  it('colours every token class the registered languages emit', () => {
    const themed = new Set(themedClasses())
    expect(themed.size).toBeGreaterThan(0)

    const uncovered = new Map<string, string[]>()
    for (const [language, code] of SNIPPETS) {
      const missing = emittedClasses(
        renderMarkdown('```' + language + '\n' + code + '\n```'),
      ).filter((name) => !themed.has(name))
      if (missing.length) uncovered.set(language, missing)
    }
    expect([...uncovered].map(([lang, missing]) => `${lang}: ${missing.join(' ')}`)).toEqual([])
  })

  it('reads the palette variables, so both colour schemes are carried', () => {
    const css = readFileSync(STYLESHEET, 'utf8')
    expect(css).toContain('var(--mui-palette-')
    // A literal colour would be right in one scheme and wrong in the other.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})
