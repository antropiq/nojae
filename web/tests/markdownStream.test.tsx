import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

import { MarkdownStream } from '../src/features/workbench/conversation/MarkdownStream'

// The Mermaid hydration is spied on, not replaced: what is under test is *when*
// the surface asks for it and which hydration is still allowed to write.
const hydrateMermaid = vi.hoisted(() => vi.fn())

vi.mock('../src/shared/render/mermaid', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/render/mermaid')>()
  return { ...actual, hydrateMermaid }
})

// ---------------------------------------------------------------------------
// The markdown surface.
//
// Two promises: every byte of model markup reaches the DOM through the render
// layer's sanitizer (invariant 9), and a diagram hydrates against the node it
// was rendered into — a render that a newer stream superseded is discarded
// rather than written into replaced DOM.
//
// A third promise this surface guards on behalf of the whole chat: a relative
// image reference in a reply or in tool-output text is painted as it is, with
// no workspace image request — the file preview's rewrite must never reach
// here.
// ---------------------------------------------------------------------------

const FENCE = '```mermaid\ngraph TD\n  A-->B\n```'

function calls(): { isValid: () => boolean }[] {
  return hydrateMermaid.mock.calls.map((call) => call[1] as { isValid: () => boolean })
}

beforeEach(() => {
  hydrateMermaid.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  hydrateMermaid.mockReset()
  vi.restoreAllMocks()
})

describe('the markdown surface', () => {
  it('paints model markup only through the sanitizer', () => {
    const { container } = render(<MarkdownStream raw={'<img src=x onerror="boom()">text'} />)

    // The element survives as markup; the handler does not survive at all.
    const image = container.querySelector('img')
    expect(image).not.toBeNull()
    expect(image?.getAttribute('onerror')).toBeNull()
    expect(container.textContent).toContain('text')
  })

  it('renders a closed mermaid fence as a placeholder, and hydrates it once', () => {
    const { container } = render(<MarkdownStream raw={FENCE} mermaid />)

    // The placeholder rode the sanitizer as a data attribute, which is what the
    // hydrator then reads.
    const block = container.querySelector('.mermaid-block[data-src]')
    expect(block).not.toBeNull()
    expect(hydrateMermaid).toHaveBeenCalledTimes(1)
    expect(calls()[0]?.isValid()).toBe(true)
  })

  it('leaves a streaming surface alone when it draws no diagrams', () => {
    render(<MarkdownStream raw="a **reply**" />)
    expect(hydrateMermaid).not.toHaveBeenCalled()
  })

  // The guard the current component carries: a token compared on hydrate. A
  // streaming reply re-renders while a diagram is being drawn, and the older
  // hydration must not touch nodes that have since been replaced.
  it('discards a hydration a newer render superseded', () => {
    const { rerender } = render(<MarkdownStream raw={`${FENCE}\n\nfirst`} mermaid />)
    const first = calls()[0]
    expect(first?.isValid()).toBe(true)

    rerender(<MarkdownStream raw={`${FENCE}\n\nsecond`} mermaid />)

    expect(hydrateMermaid).toHaveBeenCalledTimes(2)
    expect(calls()[1]?.isValid()).toBe(true)
    expect(first?.isValid()).toBe(false)
  })

  it('paints a reply image reference as-is — no workspace rewrite, no image request', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { container } = render(<MarkdownStream raw={'![alt](diagram.png)'} mermaid />)

    const image = container.querySelector('img')
    expect(image?.getAttribute('src')).toBe('diagram.png')
    // No trace of the file preview's rewrite: no route, no placeholder hook.
    expect(image?.hasAttribute('data-src')).toBe(false)
    expect(image?.hasAttribute('data-image-unavailable')).toBe(false)
    expect(container.innerHTML).not.toContain('/api/fs/raw')
    const imageRequests = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes('/api/fs/raw'),
    )
    expect(imageRequests).toHaveLength(0)
  })

  it('paints tool-output text with a relative image as-is, too', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    // Tool previews go through the same surface as a chat reply.
    const { container } = render(
      <MarkdownStream raw={'tool result\n\n![chart](imgs/chart.png)'} mermaid />,
    )

    const image = container.querySelector('img')
    expect(image?.getAttribute('src')).toBe('imgs/chart.png')
    expect(container.innerHTML).not.toContain('/api/fs/raw')
    const imageRequests = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes('/api/fs/raw'),
    )
    expect(imageRequests).toHaveLength(0)
  })
})
