import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

// Monaco is stubbed before either module loads: what is under test here is the
// preview pane's painted table, not the editor host.
vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({ MonacoEditor: () => null }))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({ MonacoDiffViewer: () => null }))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorArea } from '../src/features/editor/buffers/EditorArea'
import { MarkdownStream } from '../src/features/workbench/conversation/MarkdownStream'
import { wrapMarkdownTables } from '../src/shared/render/markdown-tables'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'
import { useEditorStore } from '../src/store/editor'
import { resetTree, stubTreeRoutes } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The table scroll container.
//
// Both markdown surfaces hand every painted table its own element, and the class
// is the contract the styling hangs on. What is asserted is the DOM contract
// only: the table is contained by exactly one wrapper, its cells survive the
// wrapping step with their content, the sanitiser still runs, and a streamed
// re-render never stacks a second wrapper on the same table.
// ---------------------------------------------------------------------------

const WRAP = 'markdown-table-scroll'

const TABLE = [
  '| key | note |',
  '| --- | --- |',
  '| `code` | *em* |',
  '| [link](https://a.test) | tail |',
].join('\n')

const HOSTILE_CELL = ['| a |', '| --- |', '| <img src=x onerror="boom()"> |'].join('\n')

const NO_TABLE = 'a **reply**\n\n```ts\nconst a = 1\n```\n'

function wrappers(root: ParentNode): NodeListOf<Element> {
  return root.querySelectorAll(`.${WRAP}`)
}

function previewSurface(): HTMLElement {
  const el = document.querySelector('[data-testid="editor-preview-surface"]')
  if (!el) throw new Error('no preview surface')
  return el as HTMLElement
}

async function openMarkdownPreview(text: string): Promise<void> {
  stubTreeRoutes({
    listings: () => [],
    file: () => ({ text, mtime: 1000, language: 'markdown' }),
  })
  await act(async () => {
    await useEditorStore.getState().openPreview('docs/a.md')
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the conversation surface', () => {
  it('paints a table inside exactly one scroll element, cells intact', () => {
    const { container } = render(<MarkdownStream raw={TABLE} />)

    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    expect(wrappers(container)).toHaveLength(1)
    expect(table?.parentElement?.classList.contains(WRAP)).toBe(true)
    // The wrapping step moved the element, it did not rebuild it.
    expect(table?.querySelector('code')?.textContent).toBe('code')
    expect(table?.querySelector('em')?.textContent).toBe('em')
    expect(table?.querySelector('a')?.getAttribute('href')).toBe('https://a.test')
    expect(table?.textContent).toContain('tail')
  })

  it('keeps the sanitiser in front of a handler written into a cell', () => {
    const { container } = render(<MarkdownStream raw={HOSTILE_CELL} />)

    expect(wrappers(container)).toHaveLength(1)
    const image = container.querySelector('img')
    expect(image).not.toBeNull()
    expect(image?.getAttribute('onerror')).toBeNull()
  })

  it('wraps a table once, however many rows a streamed reply adds', () => {
    const { container, rerender } = render(<MarkdownStream raw={TABLE} />)
    const first = container.querySelector('table')

    rerender(<MarkdownStream raw={`${TABLE}\n| extra | more |`} />)
    expect(wrappers(container)).toHaveLength(1)
    expect(container.querySelectorAll('table')).toHaveLength(1)

    // A re-render that repaints the same text leaves the painted table alone.
    const wrapped = container.querySelector('table')
    rerender(<MarkdownStream raw={`${TABLE}\n| extra | more |`} />)
    expect(wrappers(container)).toHaveLength(1)
    expect(container.querySelector('table')).toBe(wrapped)
    expect(wrapped).not.toBe(first)
  })

  it('gives a reply with no table no wrapper', () => {
    const { container } = render(<MarkdownStream raw={NO_TABLE} />)

    expect(container.querySelector('table')).toBeNull()
    expect(wrappers(container)).toHaveLength(0)
  })
})

describe('the editor preview surface', () => {
  beforeEach(() => {
    resetTree('/work/demo')
    useChatStore.setState({ phase: 'idle' })
    useBatchStore.setState({ active: false })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    render(
      <Providers>
        <EditorArea />
      </Providers>,
    )
  })

  it('paints the previewed table inside exactly one scroll element', async () => {
    await openMarkdownPreview(TABLE)

    const surface = previewSurface()
    const table = surface.querySelector('table')
    expect(table).not.toBeNull()
    expect(wrappers(surface)).toHaveLength(1)
    expect(table?.parentElement?.classList.contains(WRAP)).toBe(true)
    expect(table?.querySelector('code')?.textContent).toBe('code')
  })

  it('leaves a previewed document with no table alone', async () => {
    await openMarkdownPreview(NO_TABLE)

    expect(previewSurface().querySelector('table')).toBeNull()
    expect(wrappers(previewSurface())).toHaveLength(0)
  })
})

describe('the wrapping step itself', () => {
  it('wraps a table nested in a table once, at the outer level', () => {
    const root = document.createElement('div')
    root.innerHTML =
      '<table><tbody><tr><td><table><tbody><tr><td>in</td></tr></tbody></table></td></tr></tbody></table>'

    wrapMarkdownTables(root)
    wrapMarkdownTables(root)

    expect(wrappers(root)).toHaveLength(1)
    expect(root.querySelector('table')?.parentElement?.classList.contains(WRAP)).toBe(true)
    expect(root.querySelectorAll('table')).toHaveLength(2)
  })
})
