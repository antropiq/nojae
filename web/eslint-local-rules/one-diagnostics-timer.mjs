// One timer, and no poll: the diagnostics feature's only clock is the settling
// period after an edit, and it belongs to one module.
//
// The old suite proved this by grepping the shipped source for `setInterval` and
// counting `setTimeout(` calls. That is invariant 3 — one poll owner — and it is the
// failure mode a behavioural test cannot see: an added interval passes every test
// that drives the four triggers, and turns a read that costs one request per buffer
// switch into a request storm.
//
// So the rule reports:
//
//   * any `setInterval` or `requestAnimationFrame` in the feature — neither is allowed
//     at all, and the terminal's own tick lives elsewhere;
//   * a `setTimeout` outside the module that owns the settling period;
//   * a *second* `setTimeout` inside it — a second timing constant in a feature that
//     has exactly one.

import { isUnder, projectPath } from './paths.mjs'

// The files the rule covers: the store that owns the triggers, and the strip that
// renders their answer.
const AREAS = ['store/diagnostics.ts', 'features/editor/diagnostics']

// The one module allowed to schedule anything.
const OWNER = 'store/diagnostics.ts'

const SCHEDULERS = new Set(['setInterval', 'requestAnimationFrame'])

export const oneDiagnosticsTimer = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow a poll or a second timer in the diagnostics feature',
    },
    schema: [],
    messages: {
      poll:
        'No {{name}} here: the diagnostics are asked for by four triggers, and the settling ' +
        'period is the feature’s only clock. A poll is a second owner of the same answer.',
      secondTimer:
        'The settling period in {{owner}} is the one timer in this feature. A second ' +
        'setTimeout is a second timing constant, and the ask it schedules is a second ' +
        'owner of the same read.',
    },
  },
  create(context) {
    const path = projectPath(context.filename)
    if (!AREAS.some((area) => isUnder(path, area))) return {}

    let timeouts = 0

    return {
      CallExpression(node) {
        const name = calleeName(node.callee)
        if (name && SCHEDULERS.has(name)) {
          context.report({ node, messageId: 'poll', data: { name } })
          return
        }
        if (name !== 'setTimeout') return
        if (path !== OWNER) {
          context.report({ node, messageId: 'secondTimer', data: { owner: OWNER } })
          return
        }
        timeouts += 1
        if (timeouts > 1) context.report({ node, messageId: 'secondTimer', data: { owner: OWNER } })
      },
    }
  },
}

function calleeName(callee) {
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && callee.property?.type === 'Identifier') {
    return callee.property.name
  }
  return null
}
