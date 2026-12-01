// Nerd Font is the exception, not a source: the terminal pane is the only place
// a private-use code point may appear, because a shell prompt emits glyphs no
// icon layer can intercept. Everywhere else a PUA character in a literal means a
// retired font face is coming back.

import { isUnder, projectPath } from './paths.mjs'

// The terminal's font stack — the one legitimate owner.
const ALLOWED = 'features/editor/terminal'

// The three Private Use Areas of Unicode.
const PRIVATE_USE_RANGES = [
  [0xe000, 0xf8ff],
  [0xf0000, 0x18fff],
  [0x1b0000, 0x1b0fff],
]

function privateUseAt(text) {
  for (const character of text) {
    const codePoint = character.codePointAt(0)
    for (const [start, end] of PRIVATE_USE_RANGES) {
      if (codePoint >= start && codePoint <= end) {
        return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`
      }
    }
  }
  return null
}

export const privateUseCodePoint = {
  meta: {
    type: 'problem',
    docs: {
      description: 'disallow a private-use code point outside the terminal font stack',
    },
    schema: [],
    messages: {
      privateUse:
        'Private-use code point {{hint}}. Nerd Font is the exception, not a source: the only ' +
        'place one may appear is the terminal font stack in features/editor/terminal/. ' +
        'Use a Material Icon or an SVG instead.',
    },
  },
  create(context) {
    if (isUnder(projectPath(context.filename), ALLOWED)) return {}

    function check(text, node) {
      const hint = privateUseAt(text)
      if (!hint) return
      context.report({ node, messageId: 'privateUse', data: { hint } })
    }

    return {
      // The literal's *value* is what matters: '\uE606' and the character itself
      // are the same code point, and only one of them is visible in review.
      Literal(node) {
        if (typeof node.value === 'string') check(node.value, node)
      },
      TemplateLiteral(node) {
        for (const quasi of node.quasis) {
          check(quasi.value.cooked ?? quasi.value.raw, quasi)
        }
      },
    }
  },
}
