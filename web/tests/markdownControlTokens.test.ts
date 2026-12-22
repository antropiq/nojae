import { describe, expect, it } from 'vitest'

import { renderMarkdown, TOOL_LINE_MARKER } from '../src/shared/render/markdown'

// The renderer is the one seam every markdown surface paints through,
// and the one place the browser can be saved from a chat-template
// control token: fed to innerHTML, a wrapped run becomes a bogus element
// that swallows the text after it, and the panel reads as if the reply
// stopped. The delimiters here are built from characters so this file
// never spells a complete run either (the mirror on the Python side is
// tests/test_llmkit_sanitize.py; the guard itself is
// neutralizeControlTokenRuns in shared/render/markdown.ts).

const PIPE = '|'
const run = (name: string) => `<${PIPE}${name}${PIPE}>`

describe('renderMarkdown control-token neutralisation', () => {
  it('removes a wrapped run from the rendered output', () => {
    const html = renderMarkdown(`it is written ${run('evil')} in ChatML`)
    expect(html).not.toContain(run('evil'))
    expect(html).toContain('it is written')
    expect(html).toContain('in ChatML')
  })

  it('removes a run that only forms after an inner one is gone', () => {
    const spliced = `<${PIPE}im_${run('x')}start${PIPE}>`
    const html = renderMarkdown(`before ${spliced} after`)
    expect(html).not.toContain(run('im_start'))
    expect(html).not.toContain(run('x'))
    expect(html).toContain('before')
    expect(html).toContain('after')
  })

  it('removes runs from fenced code as well', () => {
    const html = renderMarkdown('```\n' + run('evil') + ' ok\n```')
    expect(html).not.toContain(run('evil'))
    expect(html).toContain('ok')
  })

  it('leaves benign angle brackets and pipes alone', () => {
    const html = renderMarkdown('2 < 3 and a|b and x<y|z>')
    expect(html).toContain('2 &lt; 3')
    expect(html).toContain('a|b')
    expect(html).toContain('x&lt;y|z&gt;')
  })
})

// Markdown collapses blank-line runs, so carriage returns typed in the composer
// vanished from the preview. The renderer keeps them: each extra blank line
// becomes a line break inside the paragraph the run already sits in.
describe('renderMarkdown blank-line preservation', () => {
  it('turns a run of blank lines into line breaks, one gap less than typed', () => {
    const html = renderMarkdown('one\n\n\n\ntwo')
    expect(html.match(/<br\s*\/?>/g) ?? []).toHaveLength(2)
    expect(html).toContain('one')
    expect(html).toContain('two')
  })

  it('leaves a real tool marker intact after a run of blank lines', () => {
    // The chat store injects the marker after every tool result; a gap right
    // before it must keep its line break without eating the marker.
    const html = renderMarkdown(`tool output\n\n\n\n${TOOL_LINE_MARKER}the next round`)
    expect(html).toContain('tool-line-icon')
    expect(html.match(/<br\s*\/?>/g) ?? []).toHaveLength(2)
  })

  it('leaves a single paragraph gap as a paragraph gap', () => {
    const html = renderMarkdown('one\n\ntwo')
    expect(html).toContain('</p>')
    expect(html).toContain('<p>')
    expect(html).not.toContain('<br')
  })

  it('leaves the text sent to the agent untouched', () => {
    const raw = 'one\n\n\n\ntwo'
    renderMarkdown(raw)
    expect(raw).toBe('one\n\n\n\ntwo')
  })
})
