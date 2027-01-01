import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useWorkspaceStore } from '../src/store/workspace'
import { queryClient } from '../src/app/query-client'

// Layer 1 (jsdom), in the style of editorFilesPreview.test.ts: what the preview
// record carries about its images. The contract:
//
//   * a relative image reference is rewritten to the app's image route,
//     anchored on the **previewed file's** path (same folder, subfolder,
//     `./`-prefixed);
//   * an external or absolute reference is left untouched, with no request the
//     app could make;
//   * the rewritten url carries a token that moves when Preview re-reads, so
//     the browser cannot answer a changed image from its cache;
//   * the chat and the tool previews — the shared renderer — never see a
//     rewrite: their html stays exactly as the renderer produced it.

const store = () => useEditorStore.getState()

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function stubFile(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(jsonResponse(body)))
}

function mdDoc(text: string) {
  return {
    path: 'docs/a.md',
    text,
    language: 'markdown',
    size: text.length,
    mtime: 1000,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
  }
}

function requestedPath(url: string): string | null {
  return new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('path')
}

function imgSrcOf(html: string, index = 0): string {
  const match = [...html.matchAll(/<img\b[^>]*\ssrc="([^"]*)"/g)][index]
  return match?.[1] ?? ''
}

function reset() {
  useWorkspaceStore.setState({ workspace: '/w', booted: true })
  useEditorStore.setState({
    open: [],
    active: null,
    loading: false,
    message: null,
    probeError: null,
    closePrompt: null,
    deletePrompt: null,
    conflict: null,
    conflictDismissedAt: 0,
    viewStates: {},
  })
  useNoticesStore.getState().clear()
  queryClient.clear()
}

beforeEach(() => {
  reset()
  vi.restoreAllMocks()
})

describe('the preview rewrites relative image references', () => {
  it('anchors a reference next to the file, in a subfolder and `./`-prefixed', async () => {
    stubFile(mdDoc('![a](diagram.png)\n\n![b](imgs/plan.png)\n\n![c](./shots/x.webp)\n'))
    const record = await store().openPreview('docs/a.md')
    expect(record?.kind).toBe('preview')
    const html = record?.html ?? ''
    expect(html).toContain('<img')
    // The reference the document wrote survives the round trip.
    expect(html).toContain('data-src="diagram.png"')
    const srcs = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((match) => match[1] ?? '')
    const raw = srcs.filter((src) => src.includes('/api/fs/raw'))
    expect(raw.map((src) => requestedPath(src))).toEqual([
      'docs/diagram.png',
      'docs/imgs/plan.png',
      'docs/shots/x.webp',
    ])
  })

  it('resolves relative to a previewed file in a subfolder, not the workspace root', async () => {
    stubFile({ ...mdDoc('![a](imgs/plan.png)\n'), path: 'notes/page.md' })
    const record = await store().openPreview('notes/page.md')
    const src = imgSrcOf(record?.html ?? '')
    expect(src).not.toBe('')
    expect(requestedPath(src)).toBe('notes/imgs/plan.png')
  })

  it('leaves external and absolute references untouched', async () => {
    stubFile(
      mdDoc(
        '[ext](https://x.example/a.png)\n\n![e](https://x.example/a.png)\n\n![abs](/docs/p.png)\n',
      ),
    )
    const record = await store().openPreview('docs/a.md')
    const html = record?.html ?? ''
    expect(html).toContain('https://x.example/a.png')
    expect(html).toContain('/docs/p.png')
    expect(html).not.toContain('/api/fs/raw')
  })

  it('stamps a token on the url so Preview again cannot hit a cached image', async () => {
    stubFile(mdDoc('![a](diagram.png)\n'))
    const first = await store().openPreview('docs/a.md')
    const firstSrc = imgSrcOf(first?.html ?? '')

    stubFile(mdDoc('![a](diagram.png)\n'))
    const again = await store().openPreview('docs/a.md')
    const againSrc = imgSrcOf(again?.html ?? '')

    expect(firstSrc).not.toBe('')
    expect(againSrc).not.toBe('')
    // Same route, different query: the re-render is what refreshes the image.
    // (`&amp;` in the html is one `&` to the browser.)
    expect(requestedPath(firstSrc)).toBe(requestedPath(againSrc))
    expect(firstSrc).not.toBe(againSrc)
    expect(againSrc).toMatch(/v=\d+/)
  })

  it('an SVG reference becomes an image-route <img> — never injected document markup', async () => {
    // The SVG file's bytes are fetched by the browser as image content; no
    // `<svg>` element ever rides into the document from this reference.
    stubFile(mdDoc('![s](diagram.svg)\n'))
    const record = await store().openPreview('docs/a.md')
    const src = imgSrcOf(record?.html ?? '')
    expect(src).not.toBe('')
    expect(requestedPath(src)).toBe('docs/diagram.svg')
    expect(src).toContain('/api/fs/raw')
    const html = record?.html ?? ''
    expect(html).toContain('data-src="diagram.svg"')
    expect(html).not.toMatch(/<svg\b/)
  })
})

describe('the rewrite never reaches the other surfaces', () => {
  it('the shared renderer produces no workspace url — a chat reply is untouched', async () => {
    const { renderMarkdown } = await import('../src/shared/render/markdown')
    const html = renderMarkdown('![a](diagram.png)\n', { mermaid: true })
    expect(html).toContain('src="diagram.png"')
    expect(html).not.toContain('/api/fs/raw')
    expect(html).not.toContain('data-image-unavailable')
  })
})

describe('the rewritten record survives the panel sanitizer', () => {
  it('the marker attribute and the stamped url come out of DOMPurify intact', async () => {
    const { sanitize } = await import('../src/shared/render/sanitize')
    stubFile(mdDoc('![a](diagram.png)\n'))
    const record = await store().openPreview('docs/a.md')
    const painted = sanitize(record?.html ?? '')
    // What the panel paints keeps both the route and the placeholder hook: the
    // 404/413 refusal reaches the `error` handler only through that attribute.
    expect(painted).toContain('/api/fs/raw')
    expect(painted).toContain('data-image-unavailable="false"')
    expect(painted).toMatch(/v=\d+/)
    expect(painted).toContain('<img')
    expect(painted).not.toContain('&amp;amp;')
  })
})
