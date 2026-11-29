// marked-katex-extension only understands $ and $$. Models often emit LaTeX
// with \[ ... \] (display) and \( ... \) (inline) instead, which markdown
// renders as escaped brackets eating the backslashes; teach marked those too.
// Unclosed delimiters (mid-stream) never match and stay raw text.

import katex from 'katex'
import type { KatexOptions } from 'katex'
import type { MarkedExtension, Tokens } from 'marked'

const blockRule = /^ {0,3}\\\[(((?:[^\n]|\n(?!\s*\n))+?))\\\][ \t]*(?:\n|$)/
const inlineParenRule = /^\\\(((?:\\.|[^\\])+?)\\\)/
const inlineBracketRule = /^\\\[(((?:\\.|[^\]])+?))\\\]/

/** What a caller may tune; `displayMode` is the extension's to set. */
export type KatexBracketsOptions = Omit<KatexOptions, 'displayMode'>

// marked types an extension's token as `Tokens.Generic`; this is the shape the
// two tokenizers below actually produce, and the renderers narrow to it.
type MathToken = Tokens.Generic & { text: string; displayMode: boolean }

function katexHtml(text: string, displayMode: boolean, options: KatexBracketsOptions): string {
  return katex.renderToString(text, {
    throwOnError: false,
    output: 'html',
    displayMode,
    ...options,
  })
}

export function katexBrackets(options: KatexBracketsOptions = {}): MarkedExtension {
  return {
    extensions: [
      {
        name: 'katexBracketBlock',
        level: 'block',
        tokenizer(src) {
          const match = src.match(blockRule)
          if (!match) return undefined
          const token: MathToken = {
            type: 'katexBracketBlock',
            raw: match[0],
            text: (match[1] ?? '').trim(),
            displayMode: true,
          }
          return token
        },
        renderer(token) {
          const math = token as MathToken
          return katexHtml(math.text, true, options) + '\n'
        },
      },
      {
        name: 'katexBracketInline',
        level: 'inline',
        start(src) {
          const parens = src.indexOf('\\(')
          const brackets = src.indexOf('\\[')
          const found = [parens, brackets].filter((index) => index !== -1)
          return found.length ? Math.min(...found) : -1
        },
        tokenizer(src) {
          const paren = src.match(inlineParenRule)
          if (paren) {
            const token: MathToken = {
              type: 'katexBracketInline',
              raw: paren[0],
              text: (paren[1] ?? '').trim(),
              displayMode: false,
            }
            return token
          }
          const bracket = src.match(inlineBracketRule)
          if (bracket) {
            const token: MathToken = {
              type: 'katexBracketInline',
              raw: bracket[0],
              text: (bracket[1] ?? '').trim(),
              displayMode: false,
            }
            return token
          }
          return undefined
        },
        renderer(token) {
          const math = token as MathToken
          return katexHtml(math.text, false, options)
        },
      },
    ],
  }
}
