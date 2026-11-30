import { describe, expect, it } from 'vitest'

// The premise every other Monaco suite rests on, and the reason none of them mounts a
// real editor: the bundled ESM build loads in jsdom and *tokenizes*, but `editor.create`
// needs a measured layout and a canvas. So a grammar can be checked for real here —
// `monacoLanguageMap.test.ts` colourises with it — while the surface's decisions are
// asserted against the recorded fake (`support/monaco-fake.ts`) and what Monaco actually
// draws is the e2e layer's.
window.matchMedia =
  window.matchMedia ??
  (((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)

// Imported after the shim: the standalone build reads `matchMedia` at module scope.
const monaco = await import('monaco-editor')

describe('probe', () => {
  it('tokenizes a registered monarch grammar', () => {
    monaco.languages.register({ id: 'tomlprobe' })
    monaco.languages.setMonarchTokensProvider('tomlprobe', {
      tokenizer: { root: [[/foo/, 'keyword']] },
    })
    const tokens = monaco.editor.tokenize('foo bar', 'tomlprobe')
    // The grammar answered: the first word carries the rule's own scope, and the rest of
    // the line falls through to the language's default.
    expect(tokens[0]?.[0]?.type).toBe('keyword.tomlprobe')
    expect(tokens[0]?.[1]?.type).toBe('source.tomlprobe')
  })
})
