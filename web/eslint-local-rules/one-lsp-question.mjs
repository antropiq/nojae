// One module asks the query route one question.
//
// The status bar's server field asks `status`; the diagnostics read asks
// `diagnostics`; the code pane's gestures ask `definition`, `hover` and
// `references`. A second file spelling either action is a second owner of one
// answer — the drift the "one server-answer source" rule names, and the reason two
// surfaces can start disagreeing about the same buffer.
//
// The rule reads the *literal* the `action` property is given, so a call that passes
// the action through a variable (the gesture path, which asks three questions with
// one spelling) is not a second owner and is not reported.

import { projectPath } from './paths.mjs'

// Which file spells which question. The path is the layout-relative one, so the rule
// survives a rename of the folder it sits under only as far as this table does — and
// moving an owner means editing this table on purpose.
const OWNERS = [
  { action: 'status', owner: 'store/editor-status.ts' },
  { action: 'diagnostics', owner: 'store/diagnostics.ts' },
  { action: 'definition', owner: 'features/editor/lsp/providers.ts' },
  { action: 'hover', owner: 'features/editor/lsp/providers.ts' },
  { action: 'references', owner: 'features/editor/lsp/providers.ts' },
]

function describe(action, owner) {
  return {
    meta: {
      type: 'problem',
      docs: {
        description: `disallow spelling the \`${action}\` query action outside ${owner}`,
      },
      schema: [],
      messages: {
        question:
          `Only {{owner}} spells the \`${action}\` query action: one question has one owner, ` +
          'and a second spelling is a second answer to it. Read that module instead.',
      },
    },
    create(context) {
      const path = projectPath(context.filename)
      const entry = OWNERS.find((item) => item.action === action)
      if (!entry) return {}
      if (path === entry.owner) return {}

      return {
        Property(node) {
          if (node.key?.type !== 'Identifier' || node.key.name !== 'action') return
          const value = node.value
          if (value.type !== 'Literal' || value.value !== entry.action) return
          context.report({
            node,
            messageId: 'question',
            data: { owner: entry.owner },
          })
        },
      }
    },
  }
}

export const oneLspStatusQuestion = describe('status', 'store/editor-status.ts')
export const oneLspDiagnosticsQuestion = describe('diagnostics', 'store/diagnostics.ts')
export const oneLspDefinitionQuestion = describe('definition', 'features/editor/lsp/providers.ts')
export const oneLspHoverQuestion = describe('hover', 'features/editor/lsp/providers.ts')
export const oneLspReferencesQuestion = describe('references', 'features/editor/lsp/providers.ts')
