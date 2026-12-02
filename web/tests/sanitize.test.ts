import { describe, expect, it } from 'vitest'

import { renderMarkdown, TOOL_LINE_MARKER } from '../src/shared/render/markdown'
import { decodeSource, encodeSource } from '../src/shared/render/mermaid'
import { sanitize } from '../src/shared/render/sanitize'

// Invariant 9: no path from model output to the DOM bypasses DOMPurify. What
// pins it here is that the *renderer* is the sanitising seam — every kind of
// markup the app itself injects (the tool-line icon, a Mermaid placeholder)
// passes through the same sanitizer as the model's own text, and hostile markup
// arriving in that text does not.

describe('sanitize', () => {
  it('removes a script element and keeps the text around it', () => {
    const out = sanitize('before<script>alert(1)</script>after')
    expect(out).not.toContain('<script')
    expect(out).toContain('before')
    expect(out).toContain('after')
  })

  it('removes an event-handler attribute', () => {
    expect(sanitize('<img src="x.png" onerror="alert(1)">')).not.toContain('onerror')
  })

  it('removes a javascript: URL', () => {
    expect(sanitize('<a href="javascript:alert(1)">go</a>')).not.toContain('javascript:')
  })
})

describe('renderMarkdown sanitises every path', () => {
  it('a raw script in the markdown source does not reach the output', () => {
    const html = renderMarkdown('text\n\n<script>alert(1)</script>\n\nmore')
    expect(html).not.toContain('<script')
    expect(html).toContain('text')
    expect(html).toContain('more')
  })

  it('a hostile attribute inside a fence or an inline tag is gone', () => {
    expect(renderMarkdown('<b onclick="alert(1)">bold</b>')).not.toContain('onclick')
    expect(renderMarkdown('<svg onload="alert(1)"></svg>')).not.toContain('onload')
  })

  it('the tool-line icon the renderer itself injects survives the sanitizer', () => {
    // The marker is expanded before sanitising, so the invariant covers the
    // app's own markup too — and the icon has to come out intact for the chat's
    // post-tool continuation line to render at all.
    const html = renderMarkdown(`first round${TOOL_LINE_MARKER}second round`)
    expect(html).toContain('<svg')
    expect(html).toContain('tool-line-icon')
    expect(html).toContain('first round')
    expect(html).toContain('second round')
    expect(html).not.toContain(TOOL_LINE_MARKER)
  })

  it('puts a space between the tool-line icon and the text after it', () => {
    // The icon is an inline SVG: with nothing between it and the following word,
    // the chat panel paints the two flush against each other.
    const html = renderMarkdown(`${TOOL_LINE_MARKER}Now let me implement`)
    expect(html).toMatch(/<\/span> Now let me implement/)
  })

  it('keeps the sentinel the chat store injects, spelled as a number', () => {
    // The same character the current app uses, so a stored transcript and a
    // rendered one agree. It is a private-use code point, which may not appear
    // as a literal outside the terminal's font stack — hence the number.
    expect(TOOL_LINE_MARKER).toBe(String.fromCharCode(0xe000))
  })

  it('a closed mermaid fence survives as a placeholder carrying its source', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\n  A-->B\n```', { mermaid: true })
    expect(html).toContain('class="mermaid-block"')
    const encoded = /data-src="([^"]*)"/.exec(html)?.[1]
    expect(encoded).toBeTruthy()
    expect(decodeSource(encoded ?? '')).toContain('A-->B')
  })

  it('an unterminated mermaid fence stays a code block, not a placeholder', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\n  A-->', { mermaid: true })
    expect(html).not.toContain('mermaid-block')
    expect(html).toContain('language-mermaid')
    expect(html).toContain('A--&gt;')
  })

  it('KaTeX and highlighted code still render through the sanitizer', () => {
    // KaTeX splits every atom into its own span, so the assertion names the
    // marks the renderer leaves, not a run of text it never emits.
    const math = renderMarkdown('\\( E = mc^2 \\)')
    expect(math).toContain('class="katex"')
    expect(math).toContain('mathnormal')

    const code = renderMarkdown('```python\nx = 1\n```')
    expect(code).toContain('hljs language-python')
    expect(code).toContain('hljs-number')
  })
})

describe('the placeholder source encoding', () => {
  it('round-trips a diagram source, unicode included', () => {
    const src = 'graph TD\n  A["héllo → monde"]-->B'
    expect(decodeSource(encodeSource(src))).toBe(src)
  })
})
