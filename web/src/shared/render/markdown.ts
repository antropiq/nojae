// The one markdown renderer the app owns: marked + KaTeX + highlight.js, and
// the sanitizer on the way out. Every surface that paints model output — the
// chat answer, tool previews, a file preview — goes through `renderMarkdown`,
// which is what makes invariant 9 (no path from model output to the DOM
// bypasses DOMPurify) a property of one seam rather than of every caller.
// It rewrites no `src`: the file preview points its relative images at the
// workspace route afterwards, in `preview-images.ts`.

import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import { markedHighlight } from 'marked-highlight'

import { highlight } from './hljs'
import { katexBrackets } from './katex-brackets'
import { encodeSource } from './mermaid'
import { sanitize } from './sanitize'

marked.setOptions({ breaks: true, gfm: true })
marked.use(markedKatex({ throwOnError: false, output: 'html' }))
marked.use(katexBrackets({ throwOnError: false }))
marked.use(
  markedHighlight({
    langPrefix: 'hljs language-',
    emptyLangClass: 'hljs',
    highlight: (code, lang) => highlight(code, lang),
  }),
)

// Only *closed* ```mermaid fences become diagram placeholders: an unterminated
// one (still streaming) falls through as a code block and becomes a diagram on
// the next render.
const MERMAID_FENCE = /^[ \t]{0,3}```mermaid[ \t]*\r?\n([\s\S]*?)^[ \t]{0,3}```[ \t]*$/gm

function mermaidPlaceholders(raw: string): string {
  return raw.replace(
    MERMAID_FENCE,
    (_match, source: string) =>
      `<div class="mermaid-block" data-src="${encodeSource(source)}"></div>\n`,
  )
}

// Injected by the chat store right after an MCP tool_result: the next round's
// streamed answer opens with it, so each post-tool continuation starts on its
// own line and renders as a small inline tool icon. It is a character no model
// output or user text ever contains.
//
// The code point is the one the current app uses, spelled as a number rather
// than as a literal: a private-use code point may not appear in `src/` outside
// the terminal's font stack, and this is a data sentinel, never a glyph.
export const TOOL_LINE_MARKER = String.fromCharCode(0xe000)

// Inline SVG (lucide "wrench"), on one line so marked passes it through as raw
// inline HTML; every attribute is in DOMPurify's default allow-list.
const TOOL_LINE_ICON =
  '<span class="tool-line-icon" aria-hidden="true">' +
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>' +
  // The space is the gap between the icon and the text that follows it: an SVG is
  // inline-replaced, so without it the icon sits flush against the first word.
  '</svg></span> '

function toolLineIcons(raw: string): string {
  return raw.split(TOOL_LINE_MARKER).join(TOOL_LINE_ICON)
}

// Chat-template control tokens (a name wrapped in the two-pipe delimiters) are
// inert as data but lethal as markup: once a wrapped run reaches innerHTML the
// browser parses it as a bogus element and swallows the text that follows it, so
// the panel reads as if the reply stopped. Removal runs on the SOURCE, before
// marked or DOMPurify can see the text, so every surface rendered through this one
// seam (chat answer, tool previews, file preview) is covered; the loop mirrors
// src/core/llmkit/sanitize.py's, because deleting an inner run can splice an outer
// one. The delimiters are written escaped, so this file carries no complete pair
// either.
//
// Exported because the chat store strips the same runs from incoming text, so
// anything asking "would this message still have content when it arrives?" — the
// flush's validation, chiefly — must ask it with this rule, not a second copy.
const CONTROL_TOKEN_RUN = /<\|[^<>|]*\|>/g

export function neutralizeControlTokenRuns(text: string): string {
  let out = text
  for (;;) {
    const next = out.replace(CONTROL_TOKEN_RUN, '')
    if (next === out) return out
    out = next
  }
}

// A run of 2+ blank lines becomes a run of blank lines, one short of the original:
// standard markdown collapses every blank-line run into a single paragraph gap, so
// a user pressing Enter several times would see the gaps vanish in the preview.
// Each preserved gap becomes one extra line: a line holding nothing but a
// zero-width space, which is not blank markdown-wise -- so marked keeps the run
// inside one paragraph and its `breaks` option paints each line as a <br>. The
// glyph is invisible on screen and markup, never payload: the sent text is
// untouched. (The tool-line sentinel must NOT be reused here: its own line is a
// paragraph, so a gap that opens one would paint a stray tofu glyph.)
const BLANK_LINE_RUN = /\n{3,}/g
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b)

function preserveBlankLineRuns(raw: string): string {
  return raw.replace(
    BLANK_LINE_RUN,
    (run) => '\n' + `\n${ZERO_WIDTH_SPACE}`.repeat(run.length - 1),
  )
}

export function renderMarkdown(
  raw: string,
  { mermaid = false }: { mermaid?: boolean } = {},
): string {
  // Neutralize before the tool-line icon is expanded, so the guard never inspects
  // markup the app itself injects.
  const source = preserveBlankLineRuns(toolLineIcons(neutralizeControlTokenRuns(raw || '')))
  const text = mermaid ? mermaidPlaceholders(source) : source
  // `async: false` pins the synchronous overload: every extension registered above
  // renders strings, so `parse` returns a string, never the Promise
  // DOMPurify.sanitize cannot take.
  return sanitize(marked.parse(text, { async: false }))
}
