// No wiring layer: the app must not define a `register*` function.
//
// The previous frontend reached this shape because two singletons needed each
// other and a direct import would be circular — four `register*Chord` slots, a
// `registerReRootHandler` list, a `registerBatchGuard`. Each one is a wire that
// can be left unconnected, and an unconnected one is a key that does nothing.
// In the target, a store reads the other slice through a selector, so the wiring
// layer has no reason to exist.
//
// The rule reads *declarations*, not calls: `hljs.registerLanguage(...)` is a
// vendor API and is nobody's registry, while `function registerCreateChord(h)` is
// the shape this forbids.

const REGISTRAR = /^register[A-Z]/

export const noAppRegistry = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow defining a register* wiring function in the app',
    },
    schema: [],
    messages: {
      registry:
        'No register* function: a slot that nobody fills is a command that silently does ' +
        'nothing. Read the other slice through a store selector, or dispatch through the ' +
        'command slice.',
    },
  },
  create(context) {
    const report = (node, name) => {
      if (typeof name !== 'string' || !REGISTRAR.test(name)) return
      context.report({ node, messageId: 'registry' })
    }

    return {
      FunctionDeclaration: (node) => report(node, node.id?.name),
      FunctionExpression: (node) => {
        // `const registerX = function …` / `export default function registerX …`.
        const parent = node.parent
        if (parent?.type === 'VariableDeclarator') return report(node, parent.id?.name)
        report(node, node.id?.name)
      },
      ArrowFunctionExpression: (node) => {
        const parent = node.parent
        if (parent?.type === 'VariableDeclarator') report(node, parent.id?.name)
      },
      Property: (node) => {
        if (
          node.value?.type !== 'FunctionExpression' &&
          node.value?.type !== 'ArrowFunctionExpression'
        ) {
          return
        }
        const key = node.key
        if (key?.type === 'Identifier') report(node.value, key.name)
      },
      ClassMethod: (node) => {
        if (node.key?.type === 'Identifier') report(node, node.key.name)
      },
    }
  },
}
