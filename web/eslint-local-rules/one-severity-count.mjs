// One function counts diagnostic severities, and one place calls it.
//
// The bar's numbers and the pane's underlines are two renderings of one rule: the
// counting lives in `features/editor/monaco-lsp.ts`, and the readout that feeds both
// is `features/editor/diagnostics/diagnostics-readout.ts`. A second caller counts with
// a rule of its own, which is how a number and the squiggles beside it start to
// disagree — the defect the "counts and markers come from one answer" rule forbids.
//
// The rule reports a *call* outside the owner. The definition itself is in the mapping
// module and is not reported.

import { projectPath } from './paths.mjs'

const FUNCTION = 'diagnosticCounts'
const OWNER = 'features/editor/monaco-lsp.ts'
const CALLER = 'features/editor/diagnostics/diagnostics-readout.ts'

export const oneSeverityCount = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow counting diagnostic severities outside the one readout',
    },
    schema: [],
    messages: {
      count:
        `Only {{caller}} counts diagnostic severities, through {{owner}}’s one function. ` +
        'A second count is a second rule, and the bar’s number and the pane’s underlines ' +
        'then disagree about one buffer.',
    },
  },
  create(context) {
    const path = projectPath(context.filename)
    if (path === OWNER || path === CALLER) return {}

    return {
      CallExpression(node) {
        const callee = node.callee
        const name =
          callee.type === 'Identifier'
            ? callee.name
            : callee.type === 'MemberExpression' && callee.property?.type === 'Identifier'
              ? callee.property.name
              : null
        if (name !== FUNCTION) return
        context.report({
          node,
          messageId: 'count',
          data: { caller: CALLER, owner: OWNER },
        })
      },
    }
  },
}
