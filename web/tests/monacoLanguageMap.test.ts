import { describe, expect, it } from 'vitest'

import { monacoLanguageId } from '../src/features/editor/monaco-surface'
import { ensureTomlLanguage } from '../src/features/editor/monaco-toml'

// Layer 1: the server-id -> Monaco-grammar mapping.
//
// The pane can only colourise a file the server has *named*: `read_file()`
// computes the id from `LANGUAGE_BY_EXTENSION` and an unmapped extension is
// honestly `plaintext`, so a missing entry here is indistinguishable (from the
// browser) from a grammar Monaco does not ship. The two halves are therefore
// asserted together: the mapping, and — for the ids it claims to map — that a
// grammar really tokenizes them. For the bundled ids that grammar is Monaco's
// own; `toml` is the one this app registers itself (`monaco-toml.ts`), because
// the bundle ships none and `ini` would tokenize TOML wrongly.

window.matchMedia =
  window.matchMedia ??
  (((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)

// Imported after the shim: the standalone build reads `matchMedia` at module
// scope.
const monaco = await import('monaco-editor')

// The grammar is the app's, so it is registered here exactly as the pane does it
// — before any model (or `colorize`) can ask for it.
ensureTomlLanguage()

describe('monacoLanguageId', () => {
  it('passes the ids Monaco has a grammar for through unchanged', () => {
    // The ids are the ones `LANGUAGE_BY_EXTENSION` (src/core/editorfs/files.py)
    // can answer with, so a new extension there needs an entry here too — the
    // pane can only colourise a file whose id reaches a grammar.
    for (const id of [
      'python',
      'javascript',
      'typescript',
      'json',
      'markdown',
      'html',
      'css',
      'scss',
      'yaml',
      'shell',
      'rust',
      'toml',
    ]) {
      expect(monacoLanguageId(id)).toBe(id)
    }
  })

  it('maps a .vue file to the grammar its template is written in', () => {
    expect(monacoLanguageId('vue')).toBe('html')
  })

  it('falls back to plaintext for anything unknown', () => {
    expect(monacoLanguageId('plaintext')).toBe('plaintext')
    expect(monacoLanguageId('cobol')).toBe('plaintext')
    expect(monacoLanguageId(undefined)).toBe('plaintext')
  })
})

describe('the Rust grammar', () => {
  it('is registered by the bundled monaco-editor', () => {
    const ids = monaco.languages.getLanguages().map((language) => language.id)
    expect(ids).toContain('rust')
  })

  it('colorizes Rust source, not just the name', async () => {
    // The grammar is lazy: registering the language only installs a factory, so
    // the tokenizer has to be awaited. `colorize` is the API that does that
    // (`editor.tokenize` reads the registry synchronously and silently falls
    // back to null tokens, which would pass for a language with no grammar).
    const source = 'fn main() {\n    let x: u32 = 1;\n}\n'
    const [rust, plaintext] = await Promise.all([
      monaco.editor.colorize(source, 'rust', {}),
      monaco.editor.colorize(source, 'plaintext', {}),
    ])
    // Asserted as a difference rather than as named classes: which `mtkN` a
    // keyword lands on is the bundled theme's business, and hardcoding it would
    // break on a Monaco upgrade that changes nothing about Rust support. What
    // must hold is that the Rust grammar *splits* the source into differently
    // classed tokens (keyword / identifier / number) where plaintext gives every
    // character one class — which is exactly the state the pane is in when the
    // server's id never reaches a grammar.
    const classesOf = (html: string) => new Set(html.match(/\bmtk\d+\b/g) ?? [])
    expect(classesOf(plaintext).size).toBe(1)
    expect(classesOf(rust).size).toBeGreaterThan(1)
  })
})

describe('the TOML grammar the app registers', () => {
  it('is registered under the id the server answers with', () => {
    const ids = monaco.languages.getLanguages().map((language) => language.id)
    expect(ids).toContain('toml')
  })

  it('colorizes a pyproject-shaped buffer, not just the name', async () => {
    // The point of registering a grammar rather than aliasing `toml` to `ini`:
    // these lines carry everything `ini` would tokenize wrongly — an array of
    // tables header, a dotted key, a boolean, a bare version string.
    const source = [
      '[build-system]',
      'requires = ["setuptools>=68"]',
      'build-backend = "setuptools.build_meta"',
      '',
      '[[tool.mypy.overrides]]',
      'module = "nojae.*"',
      'ignore_missing_imports = true',
      '',
    ].join('\n')
    const [toml, plaintext] = await Promise.all([
      monaco.editor.colorize(source, 'toml', {}),
      monaco.editor.colorize(source, 'plaintext', {}),
    ])
    // Same assertion shape as the Rust case: the distinction that matters is
    // "the grammar makes several classes out of this text" against the single
    // class plaintext yields.
    const classesOf = (html: string) => new Set(html.match(/\bmtk\d+\b/g) ?? [])
    expect(classesOf(plaintext).size).toBe(1)
    expect(classesOf(toml).size).toBeGreaterThan(1)
  })

  it('treats a key as a key, not as the value that follows it', async () => {
    // `a.b = "x"` is a dotted key: the whole left-hand side must be one token.
    // A grammar that lexes values from the start of the line would colour `a`
    // but read `.b` as a value fragment.
    const [dotted] = await Promise.all([monaco.editor.colorize('a.b = "x"\n', 'toml', {})])
    // The key and the string must not share a class — that is what `ini`'s
    // single-word key rule would produce for a dotted key.
    const spans = [...dotted.matchAll(/<span class="(mtk\d+)">([^<]*)<\/span>/g)].map((match) => ({
      klass: match[1],
      text: match[2] ?? '',
    }))
    const key = spans.find((span) => span.text.includes('a.b'))
    const value = spans.find((span) => span.text.includes('"x"'))
    expect(key).toBeDefined()
    expect(value).toBeDefined()
    expect(key?.klass).not.toBe(value?.klass)
  })
})
