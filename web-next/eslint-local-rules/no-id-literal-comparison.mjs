// The app-owned agent is recognised by the `readonly` and `deletable` flags the
// server sends — both of them data — and never by its id. A comparison of an id
// against a string literal is the shape that would let a second source of truth
// grow back, and one that outlives a rename.
//
// This is the lint form of what the old suite asserted by reading its own source
// files as text: it fires while typing, names the line, and survives a rename of
// the file it guards.

export const noIdLiteralComparison = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow comparing an `.id` against a string literal',
    },
    schema: [],
    messages: {
      idLiteral:
        'An id compared with a string literal. The app-owned agent is recognised by the ' +
        '`readonly` and `deletable` flags the server sends, so no id belongs in the client: ' +
        'read the flag.',
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (!['==', '!=', '===', '!=='].includes(node.operator)) return
        const leftIsId = node.left.type === 'MemberExpression' && propertyName(node.left) === 'id'
        const rightIsId =
          node.right.type === 'MemberExpression' && propertyName(node.right) === 'id'
        const leftIsText = node.left.type === 'Literal' && typeof node.left.value === 'string'
        const rightIsText = node.right.type === 'Literal' && typeof node.right.value === 'string'
        if ((leftIsId && rightIsText) || (rightIsId && leftIsText)) {
          context.report({ node, messageId: 'idLiteral' })
        }
      },
    }
  },
}

function propertyName(member) {
  const key = member.property
  if (key.type === 'Identifier') return member.computed ? null : key.name
  // `row['id']` is the same read as `row.id`, so it is the same risk.
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value
  return null
}
