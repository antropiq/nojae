// Mermaid diagrams. The library is loaded lazily — it is heavy and only the
// chat's fenced ```mermaid blocks need it — and its SVG is cached per source.
//
// The placeholders this module hydrates are emitted by `renderMarkdown` in
// mermaid mode, which encodes the fence's source into `data-src` so it can ride
// through the sanitizer as an attribute.

import type { Mermaid } from 'mermaid'

const CACHE_LIMIT = 50

const cache = new Map<string, string>()

let mermaidPromise: Promise<Mermaid> | null = null
let idSeq = 0

function loadMermaid(): Promise<Mermaid> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'default',
      })
      return mermaid
    })
  }
  return mermaidPromise
}

export function encodeSource(src: string): string {
  const bytes = new TextEncoder().encode(src)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function decodeSource(encoded: string): string {
  const binary = atob(encoded)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

// A cached failure, so a broken fence does not re-parse every frame. No fence
// source can equal this, so the sentinel needs no second map.
const FAILED = '\u0000mermaid failed'

// Cached per source: completed fences are immutable while streaming, so each
// rAF re-render reuses the rendered SVG instead of re-parsing the diagram.
async function renderDiagram(src: string): Promise<string> {
  const hit = cache.get(src)
  if (hit === FAILED) throw new Error('mermaid render failed')
  if (hit !== undefined) return hit
  const mermaid = await loadMermaid()
  try {
    const ok = await mermaid.parse(src, { suppressErrors: true })
    if (!ok) throw new Error('mermaid parse failed')
    const { svg } = await mermaid.render(`nojae-mermaid-${++idSeq}`, src)
    // No re-sanitization on purpose: DOMPurify's SVG profile drops
    // foreignObject, where mermaid renders every label, and 'strict' already
    // sanitizes user-controlled label text inside mermaid.
    if (cache.size > CACHE_LIMIT) cache.clear()
    cache.set(src, svg)
    return svg
  } catch (error) {
    cache.set(src, FAILED)
    throw error
  }
}

function fallbackToCode(block: HTMLElement, src: string): void {
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.className = 'hljs language-mermaid'
  code.textContent = src
  pre.appendChild(code)
  block.replaceChildren(pre)
}

// Replaces `.mermaid-block[data-src]` placeholders (emitted by renderMarkdown
// when mermaid mode is on) with rendered SVGs. `isValid` is checked after
// every await so a render superseded by a newer stream is dropped instead of
// touching replaced DOM nodes.
export async function hydrateMermaid(
  rootEl: Element,
  { isValid = () => true }: { isValid?: () => boolean } = {},
): Promise<void> {
  const blocks = rootEl.querySelectorAll<HTMLElement>('.mermaid-block[data-src]')
  for (const block of blocks) {
    if (block.dataset.hydrated) continue
    block.dataset.hydrated = '1'
    const src = decodeSource(block.dataset.src ?? '')
    let svg: string | null = null
    try {
      svg = await renderDiagram(src)
    } catch {
      /* fall back to the code block below */
    }
    if (!isValid() || !block.isConnected) return
    if (svg === null) {
      fallbackToCode(block, src)
    } else {
      block.innerHTML = svg
    }
  }
}
