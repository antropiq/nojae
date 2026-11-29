// Every path from model output to the DOM goes through the sanitiser. The rule
// does not forbid `innerHTML` — it requires the value handed to a DOM sink to
// come from one of the render layer's sanitising entry points.

import { isUnder, projectPath } from './paths.mjs'

// The render layer owns the sanitiser, and it is where the raw calls live.
const OWNER = 'shared/render'

// The exports that sanitise: `shared/render/sanitize.ts` and the markdown
// renderer that calls it. Only names the render layer actually exports belong
// here — a name nothing writes would let a look-alike local function pass.
const DEFAULT_SANITIZERS = ['sanitize', 'renderMarkdown']

// `element.innerHTML = x`, `element.outerHTML = x`.
function assignmentSink(node) {
  if (node.type !== 'AssignmentExpression' || node.operator !== '=') return null
  const left = node.left
  if (left.type !== 'MemberExpression' || left.computed) return null
  if (left.property.name !== 'innerHTML' && left.property.name !== 'outerHTML') return null
  return [node.right]
}

// `element.insertAdjacentHTML('beforeend', x)`, `document.write(x, …)`.
function callSink(node) {
  if (node.type !== 'CallExpression') return null
  const callee = node.callee
  if (callee.type === 'MemberExpression' && !callee.computed) {
    if (callee.property.name === 'insertAdjacentHTML') return [node.arguments[1]]
    if (callee.property.name === 'write' || callee.property.name === 'writeln') {
      if (callee.object.type === 'Identifier' && callee.object.name === 'document') {
        return node.arguments
      }
    }
  }
  return null
}

// `<div dangerouslySetInnerHTML={{ __html: x }} />`.
function jsxSink(node) {
  if (node.type !== 'JSXAttribute' || node.name.name !== 'dangerouslySetInnerHTML') return null
  const container = node.value
  if (!container || container.type !== 'JSXExpressionContainer') return []
  const object = container.expression
  if (object.type !== 'ObjectExpression') return [object]
  return object.properties
    .filter((property) => property.type === 'Property')
    .filter((property) => !property.computed && property.key.name === '__html')
    .map((property) => property.value)
}

// A value is safe when the outermost thing that produced it is a sanitiser.
function isSanitized(expression, sanitizers) {
  if (!expression) return false
  if (expression.type !== 'CallExpression') return false
  const callee = expression.callee
  if (callee.type === 'Identifier') return sanitizers.includes(callee.name)
  if (callee.type === 'MemberExpression' && !callee.computed) {
    return sanitizers.includes(callee.property.name)
  }
  return false
}

export const requireSanitizer = {
  meta: {
    type: 'problem',
    docs: {
      description: 'require a sanitiser between model output and the DOM',
    },
    schema: [
      {
        type: 'object',
        properties: {
          sanitizers: { type: 'array', items: { type: 'string' }, minItems: 1 },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unsanitized:
        'Unsanitised markup reaches the DOM. Model output goes through ' +
        '{{owner}} (DOMPurify) before it is rendered: wrap this value in one of {{allowed}}.',
    },
  },
  create(context) {
    if (isUnder(projectPath(context.filename), OWNER)) return {}

    const [options] = context.options
    const sanitizers = options?.sanitizers ?? DEFAULT_SANITIZERS

    function check(values, node) {
      for (const value of values) {
        if (isSanitized(value, sanitizers)) continue
        context.report({
          node: value ?? node,
          messageId: 'unsanitized',
          data: { owner: OWNER, allowed: sanitizers.join(', ') },
        })
      }
    }

    return {
      AssignmentExpression(node) {
        const sink = assignmentSink(node)
        if (sink) check(sink, node)
      },
      CallExpression(node) {
        const sink = callSink(node)
        if (sink) check(sink, node)
      },
      JSXAttribute(node) {
        const sink = jsxSink(node)
        if (sink) check(sink, node)
      },
    }
  },
}
