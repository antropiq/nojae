// One module reads a response body: `shared/stream/`. A second `getReader()`
// is a second owner of one stream, each with its own idea of where the last
// byte was and its own reconnect story.

import { isUnder, projectPath } from './paths.mjs'

const OWNER = 'shared/stream'

export const noForeignStreamReader = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow reading a response body outside shared/stream/',
    },
    schema: [],
    messages: {
      reader:
        'Only {{owner}} reads a response body: the chat is one stream with one owner. ' +
        'Call the reader it exports instead of opening a second one.',
    },
  },
  create(context) {
    if (isUnder(projectPath(context.filename), OWNER)) return {}

    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed) return
        if (callee.property.name !== 'getReader') return
        context.report({ node, messageId: 'reader', data: { owner: OWNER } })
      },
    }
  },
}
