// One file hands Monaco a marker set.
//
// The code pane is the app's only marker surface: `setMarkers` is the one way a
// problem reaches the screen, and the set it hands over *replaces* the model's whole
// set for that owner. A second caller is a second owner marking the same buffer, and
// the two then fight over one model — the stale squiggle that survives its fix, or a
// set that clears the other's.
//
// The old suite found this by grepping `src` for the string and comparing the file
// list. This reports the *call*, at the line that makes it, and follows a rename.
//
// The pane's own two calls (the app's set, and the built-in engine's owners being
// emptied) are the same owner and both belong to it.

import { projectPath } from './paths.mjs'

const METHOD = 'setModelMarkers'
const OWNER = 'features/editor/buffers/MonacoEditor.tsx'

export const oneMarkerOwner = {
  meta: {
    type: 'problem',
    docs: {
      description: `disallow calling ${METHOD} outside ${OWNER}`,
    },
    schema: [],
    messages: {
      owner:
        `Only {{owner}} calls Monaco's \`{{method}}\`: the marker set replaces a model's ` +
        'whole set for its owner, so a second caller is a second owner marking one buffer ' +
        'and the two fight over it. Hand the set to the pane instead.',
    },
  },
  create(context) {
    const path = projectPath(context.filename)
    if (path === OWNER) return {}

    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.property?.type !== 'Identifier') return
        if (callee.property.name !== METHOD) return
        context.report({
          node,
          messageId: 'owner',
          data: { owner: OWNER, method: METHOD },
        })
      },
    }
  },
}
