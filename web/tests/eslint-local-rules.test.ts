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
      {
        code: 'monaco.editor.defineTheme(id, theme)',
        filename: 'src/features/editor/monaco-surface.ts',
      },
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

describe('local/one-diagnostics-timer', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('one-diagnostics-timer', localRules.rules['one-diagnostics-timer'], {
    valid: [
      // The one timer the feature is allowed: the settling period after an edit.
      {
        code: 'setTimeout(() => ask(path), DIAGNOSTICS_SETTLE_MS)',
        filename: 'src/store/diagnostics.ts',
      },
      {
        code: 'const t = setTimeout(run, 400); clearTimeout(t)',
        filename: 'src/store/diagnostics.ts',
      },
      // Outside the feature, the rule has nothing to say about a scheduler.
      {
        code: 'setInterval(() => probe(), 5000)',
        filename: 'src/store/editor.ts',
      },
      // The owner's one timer.
      {
        code: 'setTimeout(() => ask(path), 400)',
        filename: 'src/store/diagnostics.ts',
      },
      // A name that is not the global scheduler.
      {
        code: 'frameHandle(() => paint())',
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
      },
    ],
    invalid: [
      {
        // The failure mode the old source-grep sweep caught: a poll beside the
        // debounce, which every behavioural trigger test would still pass.
        code: 'setInterval(() => ask(path), 2000)',
        filename: 'src/store/diagnostics.ts',
        errors: [{ messageId: 'poll', data: { name: 'setInterval' } }],
      },
      {
        code: 'window.setInterval(() => ask(path), 2000)',
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
        errors: [{ messageId: 'poll', data: { name: 'setInterval' } }],
      },
      {
        code: 'requestAnimationFrame(() => ask(path))',
        filename: 'src/store/diagnostics.ts',
        errors: [{ messageId: 'poll', data: { name: 'requestAnimationFrame' } }],
      },
      {
        // A second timer is a second timing constant in a feature that has one.
        code: 'setTimeout(askNow, 400); setTimeout(askAgain, 900)',
        filename: 'src/store/diagnostics.ts',
        errors: [{ messageId: 'secondTimer', data: { owner: 'store/diagnostics.ts' } }],
      },
      {
        // A timer outside the owner is a second mechanism beside the debounce, even
        // when the owner itself schedules nothing.
        code: 'setTimeout(() => ask(path), 400)',
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
        errors: [{ messageId: 'secondTimer', data: { owner: 'store/diagnostics.ts' } }],
      },
    ],
  })
})

describe('local/one-marker-owner', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('one-marker-owner', localRules.rules['one-marker-owner'], {
    valid: [
      // The one owner, twice: the app's set, and the built-in engine's owners being
      // emptied. Both belong to the pane.
      {
        code: "monaco.editor.setModelMarkers(model, 'nojae-editor', markers)",
        filename: 'src/features/editor/buffers/MonacoEditor.tsx',
      },
      {
        code: 'monaco.editor.setModelMarkers(model, owner, [])',
        filename: 'src/features/editor/buffers/MonacoEditor.tsx',
      },
      // Not the marker API.
      {
        code: 'model.markers = []',
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
      },
    ],
    invalid: [
      {
        // A second caller is a second owner marking one model, and each replaces the
        // other's whole set.
        code: "monaco.editor.setModelMarkers(model, 'other', markers)",
        filename: 'src/features/editor/diagnostics/diagnostics-readout.ts',
        errors: [
          {
            messageId: 'owner',
            data: {
              owner: 'features/editor/buffers/MonacoEditor.tsx',
              method: 'setModelMarkers',
            },
          },
        ],
      },
      {
        code: 'editor.setModelMarkers(model, owner, [])',
        filename: 'src/features/editor/buffers/MonacoDiffViewer.tsx',
        errors: [{ messageId: 'owner' }],
      },
    ],
  })
})

describe('local/one-lsp-status-question, local/one-lsp-diagnostics-question and the three gesture questions', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('one-lsp-status-question', localRules.rules['one-lsp-status-question'], {
    valid: [
      // The owner spells its own question.
      {
        code: "post('/api/lsp/query', { action: 'status', path })",
        filename: 'src/store/editor-status.ts',
      },
      // The other question, spelled by its own owner, is nobody else's business.
      {
        code: "post('/api/lsp/query', { action: 'diagnostics', path })",
        filename: 'src/store/diagnostics.ts',
      },
      // A gesture path that passes the action through a variable asks three questions
      // with one spelling, and owns none of them.
      {
        code: 'postLspQuery(root, { action, path })',
        filename: 'src/features/editor/use-monaco-models.ts',
      },
      // Not the query action at all.
      {
        code: "const step = { action: 'save' }",
        filename: 'src/store/editor-writes.ts',
      },
    ],
    invalid: [
      {
        code: "postLspQuery(root, { action: 'status', path })",
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
        errors: [{ messageId: 'question', data: { owner: 'store/editor-status.ts' } }],
      },
      {
        code: "const body = { action: 'status', path }",
        filename: 'src/store/diagnostics.ts',
        errors: [{ messageId: 'question', data: { owner: 'store/editor-status.ts' } }],
      },
    ],
  })

  ruleTester.run('one-lsp-diagnostics-question', localRules.rules['one-lsp-diagnostics-question'], {
    valid: [
      {
        code: "post('/api/lsp/query', { action: 'diagnostics', path })",
        filename: 'src/store/diagnostics.ts',
      },
      {
        code: "post('/api/lsp/query', { action: 'status', path })",
        filename: 'src/store/editor-status.ts',
      },
      {
        code: 'const body = { action: otherAction, path }',
        filename: 'src/features/editor/use-monaco-models.ts',
      },
    ],
    invalid: [
      {
        code: "const body = { action: 'diagnostics', path }",
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
        errors: [{ messageId: 'question', data: { owner: 'store/diagnostics.ts' } }],
      },
      {
        code: "postLspQuery(root, { action: 'diagnostics', path })",
        filename: 'src/store/editor-status.ts',
        errors: [{ messageId: 'question', data: { owner: 'store/diagnostics.ts' } }],
      },
    ],
  })

  // The code pane's three gesture questions, owned by the module that registers the
  // providers. The pane's own `F12` command asks through that module rather than
  // spelling the action a second time.
  for (const action of ['definition', 'hover', 'references'] as const) {
    ruleTester.run(`one-lsp-${action}-question`, localRules.rules[`one-lsp-${action}-question`], {
      valid: [
        {
          code: `askLspQuery(root, { action: '${action}', path })`,
          filename: 'src/features/editor/lsp/providers.ts',
        },
        // The slot builds its body from a variable, so it owns no question.
        {
          code: 'const body = { action, path }',
          filename: 'src/features/editor/lsp/gesture-slot.ts',
        },
      ],
      invalid: [
        {
          code: `const body = { action: '${action}', path }`,
          filename: 'src/features/editor/buffers/MonacoEditor.tsx',
          errors: [
            {
              messageId: 'question',
              data: { owner: 'features/editor/lsp/providers.ts' },
            },
          ],
        },
      ],
    })
  }
})

describe('local/one-severity-count', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('one-severity-count', localRules.rules['one-severity-count'], {
    valid: [
      // The definition's own module, and the one readout that feeds the bar and the
      // marker set from it.
      { code: 'diagnosticCounts(items)', filename: 'src/features/editor/monaco-lsp.ts' },
      {
        code: 'diagnosticCounts(items)',
        filename: 'src/features/editor/diagnostics/diagnostics-readout.ts',
      },
      // A different function with a count-shaped name.
      { code: 'countDirty(open)', filename: 'src/features/editor/buffers/TabStrip.tsx' },
    ],
    invalid: [
      {
        // A second count is a second rule, and the bar's number and the pane's
        // underlines then disagree about one buffer.
        code: 'diagnosticCounts(state.items)',
        filename: 'src/features/editor/diagnostics/DiagnosticsStrip.tsx',
        errors: [
          {
            messageId: 'count',
            data: {
              caller: 'features/editor/diagnostics/diagnostics-readout.ts',
              owner: 'features/editor/monaco-lsp.ts',
            },
          },
        ],
      },
      {
        code: 'monacoLsp.diagnosticCounts(items)',
        filename: 'src/store/diagnostics.ts',
        errors: [{ messageId: 'count' }],
      },
    ],
  })
})

// The structural half of the old `agentModesDialog.test.js`: it grepped the
// component's own text for `id === '…'`. The rule is the same verdict, and it
// fires while typing instead of at test time.
describe('local/no-id-literal-comparison', () => {
  const ruleTester = new RuleTester({ languageOptions })

  ruleTester.run('no-id-literal-comparison', localRules.rules['no-id-literal-comparison'], {
    valid: [
      // The whole vocabulary the client is allowed to use for an app-owned row.
      { code: 'if (row.readonly === true) disable(fields)', filename: 'src/store/agents.ts' },
      { code: 'if (row.deletable !== false) offerDelete()', filename: 'src/store/agents.ts' },
      // A literal compared with something that is not an id.
      { code: "if (row.label === 'Code') rename()", filename: 'src/store/agents.ts' },
      // Two ids compared to each other is data on both sides, not a spelled id.
      { code: 'if (row.id === chosen.id) select(row)', filename: 'src/store/agents.ts' },
      // A key that is not an id: the dialog's own section key is not an agent's.
      { code: "if (sectionKey === '#new') showCreation()", filename: 'src/store/agents.ts' },
      // Reading a flag off a computed name is not naming an id.
      { code: 'if (row[key] === true) disable(fields)', filename: 'src/store/agents.ts' },
    ],
    invalid: [
      {
        // The shape that grows a second source of truth, and outlives a rename.
        code: "if (row.id === 'todo-builder') disable(fields)",
        filename: 'src/features/settings/AgentsDialog/AgentFormSection.tsx',
        errors: [{ messageId: 'idLiteral' }],
      },
      {
        code: "if ('todo-builder' === entry.id) hide(persona)",
        filename: 'src/features/settings/AgentsDialog/AgentsToolbar.tsx',
        errors: [{ messageId: 'idLiteral' }],
      },
      {
        // Loose equality is the same comparison.
        code: "if (agent.id == 'chat') gate(hub)",
        filename: 'src/shared/domain/agent-rules.ts',
        errors: [{ messageId: 'idLiteral' }],
      },
      {
        // A spelled id in the store is as much a second source as one in a card.
        code: "const owned = rows.filter((row) => row.id !== 'todo-builder')",
        filename: 'src/store/agents.ts',
        errors: [{ messageId: 'idLiteral' }],
      },
      {
        // The quoted-property form of the same test.
        code: 'if (row["id"] === "chat") gate(hub)',
        filename: 'src/features/workbench/composer/AgentSelect.tsx',
        errors: [{ messageId: 'idLiteral' }],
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
