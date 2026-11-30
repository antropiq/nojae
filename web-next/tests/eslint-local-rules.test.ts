import { RuleTester } from 'eslint'
import { describe, it } from 'vitest'

import { localRules } from '../eslint-local-rules/index.mjs'

// The plugin is plain ESM JavaScript and the tree it guards does not exist yet,
// so each case names the layout path the rule reads in `filename`.

// Handed to RuleTester at module scope, before any `run` collects its cases:
// without them it uses its own handlers and a failing case throws out of `run`
// instead of being reported as a test failure.
RuleTester.describe = describe
RuleTester.it = it

const languageOptions = { ecmaVersion: 2022, sourceType: 'module' }
const jsxLanguageOptions = {
  ecmaVersion: 2022,
  sourceType: 'module',
  parserOptions: { ecmaFeatures: { jsx: true } },
}

describe('local/no-foreign-stream-reader', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('no-foreign-stream-reader', localRules.rules['no-foreign-stream-reader'], {
    valid: [
      // The one owner of a response body.
      { code: 'body.getReader()', filename: 'src/shared/stream/reader.ts' },
      { code: 'const reader = res.body?.getReader()', filename: 'src/shared/stream/reader.ts' },
      // Not a reader call.
      { code: 'stream.reader()', filename: 'src/features/workbench/Composer.tsx' },
      { code: 'const fn = thing.getReader', filename: 'src/features/workbench/Composer.tsx' },
      { code: 'body[key]()', filename: 'src/features/workbench/Composer.tsx' },
    ],
    invalid: [
      {
        code: 'body.getReader()',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
        errors: [{ messageId: 'reader' }],
      },
      {
        code: 'const reader = response.body.getReader()',
        filename: 'src/store/chat.ts',
        errors: [{ messageId: 'reader' }],
      },
      {
        // Optional chaining is the same call.
        code: 'const reader = response.body?.getReader()',
        filename: 'src/features/workbench/Composer.tsx',
        errors: [{ messageId: 'reader' }],
      },
      {
        // Next to the owner is not inside it.
        code: 'frames.getReader()',
        filename: 'src/shared/render/markdown.ts',
        errors: [{ messageId: 'reader' }],
      },
    ],
  })
})

describe('local/no-app-registry', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('no-app-registry', localRules.rules['no-app-registry'], {
    valid: [
      // A vendor API named `register*` is called, never defined here.
      { code: "hljs.registerLanguage('python', python)", filename: 'src/shared/render/hljs.ts' },
      { code: 'monaco.editor.defineTheme(id, theme)', filename: 'src/features/editor/monaco-surface.ts' },
      // A plain helper whose name happens to start with the lowercase word.
      { code: 'function registered(id) { return id }', filename: 'src/store/editor.ts' },
      // The dispatch the registries were replaced by.
      {
        code: 'export function dispatchTreeCommand(name, target) {}',
        filename: 'src/store/editor-commands.ts',
      },
    ],
    invalid: [
      {
        // The chord slot this rewrite forbids: a key that silently does nothing
        // when nobody fills the slot.
        code: 'export function registerCreateChord(handler) {}',
        filename: 'src/store/tree.ts',
        errors: [{ messageId: 'registry' }],
      },
      {
        code: 'const registerReRootHandler = (key, handler) => {}',
        filename: 'src/store/workspace.ts',
        errors: [{ messageId: 'registry' }],
      },
      {
        code: 'export const tree = { registerDeleteChord(h) {} }',
        filename: 'src/features/editor/tree/use-tree-reads.ts',
        errors: [{ messageId: 'registry' }],
      },
      {
        code: 'const registerBatchGuard = () => () => {}',
        filename: 'src/store/batch.ts',
        errors: [{ messageId: 'registry' }],
      },
    ],
  })
})

describe('local/require-sanitizer', () => {
  const ruleTester = new RuleTester({ languageOptions: jsxLanguageOptions })

  ruleTester.run('require-sanitizer', localRules.rules['require-sanitizer'], {
    valid: [
      // The render layer's wrapper is what makes a DOM sink legal.
      {
        code: 'el.innerHTML = sanitize(html)',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
      },
      {
        code: 'el.innerHTML = renderMarkdown(text)',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
      },
      {
        code: '<div dangerouslySetInnerHTML={{ __html: sanitize(html) }} />',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
      },
      {
        code: "el.insertAdjacentHTML('beforeend', sanitize(html))",
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
      },
      // Not a markup sink.
      { code: 'el.textContent = html', filename: 'src/features/workbench/Composer.tsx' },
      { code: 'const markup = html', filename: 'src/features/workbench/Composer.tsx' },
      // The render layer owns the sanitiser and calls DOMPurify itself; Mermaid
      // deliberately writes its own SVG into the block.
      { code: 'block.innerHTML = svg', filename: 'src/shared/render/mermaid.ts' },
    ],
    invalid: [
      {
        code: 'el.innerHTML = html',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
      {
        code: '<div dangerouslySetInnerHTML={{ __html: html }} />',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
      {
        // A sanitiser-shaped name that is not one of the render layer's exports.
        code: 'el.innerHTML = clean(html)',
        filename: 'src/features/editor/tree/TreeItem.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
      {
        // The allow-list names only what `shared/render/` actually exports, so a
        // renderer-shaped name that nothing writes is not a pass.
        code: 'el.innerHTML = sanitizeMarkdown(html)',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
      {
        code: "el.insertAdjacentHTML('beforeend', html)",
        filename: 'src/features/workbench/reasoning/ReasoningPanel.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
      {
        // The wrapper has to be the outermost call: a sanitiser buried inside a
        // larger expression does not sanitise what is finally assigned.
        code: 'el.innerHTML = prefix + sanitize(html)',
        filename: 'src/features/workbench/conversation/MessageCard.tsx',
        errors: [{ messageId: 'unsanitized' }],
      },
    ],
  })
})

describe('local/private-use-code-point', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('private-use-code-point', localRules.rules['private-use-code-point'], {
    valid: [
      // Ordinary text, and the non-PUA glyphs the app does use.
      { code: "const label = 'file preview'", filename: 'src/features/editor/tree/TreeItem.tsx' },
      {
        code: "const marks = '\\u2014 \\u2192 \\u00e9'",
        filename: 'src/shared/domain/reasoning-lines.ts',
      },
      // A number is not a code point in the DOM.
      { code: 'const codePoint = 0xe606', filename: 'src/features/workbench/Composer.tsx' },
      // The terminal's font stack is the one legitimate owner.
      {
        code: "const glyph = '\\uE606'",
        filename: 'src/features/editor/terminal/EditorTerminal.tsx',
      },
      {
        code: 'const prompt = `a\\uE0B0b`',
        filename: 'src/features/editor/terminal/StatusBar.tsx',
      },
    ],
    invalid: [
      {
        // The escape and the character are the same value: the rule reads the
        // value, so re-encoding a glyph does not hide it.
        code: "const marker = '\\uE606'",
        filename: 'src/shared/domain/file-icons.ts',
        errors: [{ messageId: 'privateUse', data: { hint: 'U+E606' } }],
      },
      {
        code: "const marker = '\\uF070'",
        filename: 'src/features/workbench/tools/FocusGutter.tsx',
        errors: [{ messageId: 'privateUse', data: { hint: 'U+F070' } }],
      },
      {
        code: "const marker = '\\uE000'",
        filename: 'src/shared/render/markdown.ts',
        errors: [{ messageId: 'privateUse', data: { hint: 'U+E000' } }],
      },
      {
        code: 'const marker = `round \\uE0B0 round`',
        filename: 'src/store/chat.ts',
        errors: [{ messageId: 'privateUse', data: { hint: 'U+E0B0' } }],
      },
      {
        // A raw private-use character in the source rather than an escape.
        code: "const marker = '\uE606'",
        filename: 'src/features/editor/tree/file-icons.ts',
        errors: [{ messageId: 'privateUse', data: { hint: 'U+E606' } }],
      },
    ],
  })
})
