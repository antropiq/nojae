import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement, useState } from 'react'

// The code surface is replaced before the pane loads: this file is about the finder, and
// a real Monaco cannot mount in jsdom. The stub is what lets the *pane* be mounted for the
// chord case at the end.
vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: () => createElement('div', { 'data-testid': 'stub-monaco' }),
}))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({
  MonacoDiffViewer: () => createElement('div', { 'data-testid': 'stub-diff' }),
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorArea } from '../src/features/editor/buffers/EditorArea'
import { QuickOpenDialog } from '../src/features/editor/search/QuickOpenDialog'
import { queryKeys } from '../src/shared/api/keys'
import { useQuickOpenStore } from '../src/store/quick-open'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import { demoListings, resetTree, stubTreeRoutes, type Disk } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The quick-open popup, mounted for real.
//
// Everything it shows is the quick-open store's state plus the candidate list in the
// Query cache, so this suite never stubs either: it *drives* them (`load` / a payload
// placed on the key) and reads the DOM back. That is what makes these the tests for the
// rendering rules rather than for the state machine — the state machine has its own file
// (`quickOpen.test.ts`).
//
// The three rules worth jsdom are: an empty query shows the fetched list in the server's
// order, typing filters **without a second request**, and a path is never markup — the
// highlight is span slices, and a path that looks like a tag stays text. The rest is the
// copy the user reads: the placeholder, the footer sentence.
// ---------------------------------------------------------------------------

const state = () => useQuickOpenStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function payload(paths: string[], overrides: Record<string, unknown> = {}) {
  return { files: paths, fileCount: paths.length, truncated: false, ...overrides }
}

/** The fetch stub answers the quick-open listing by URL and anything else with an empty
 * directory — the tree's own behaviour is asserted in its own suite. */
function stubFetch(body: unknown) {
  const spy = vi.fn(async (url: unknown) =>
    String(url).split('?')[0] === '/api/fs/files'
      ? jsonResponse(body)
      : jsonResponse({ path: '', workspace: '/w/demo', entries: [], truncated: false }),
  )
  vi.stubGlobal('fetch', spy)
  return spy
}

/** jsdom has no layout, so `scrollIntoView` does not exist on an element; the dialog calls
 * it on every selection move, and the call must be a no-op here rather than a throw. */
function stubScroll(): void {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

let picks = 0

/** The pane's half of the dialog: whether the popup is up is *its* view state, and the
 * caret return is its own surface's. */
function Harness() {
  const [open, setOpen] = useState(false)
  setOpenFlag = setOpen
  return (
    <QuickOpenDialog
      open={open}
      onClose={() => setOpen(false)}
      onPicked={() => {
        picks += 1
      }}
    />
  )
}

let setOpenFlag: (open: boolean) => void = () => {}

function mountDialog(): void {
  render(
    <Providers>
      <Harness />
    </Providers>,
  )
}

/** Raise the popup through the store, as the Ctrl+P chord does. */
async function openOn(paths: string[], overrides: Record<string, unknown> = {}): Promise<void> {
  stubFetch(payload(paths, overrides))
  act(() => setOpenFlag(true))
  await act(async () => {
    await state().load()
  })
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll('[data-testid="quick-open-row"]')] as HTMLElement[]
}

function isSelected(row: HTMLElement | undefined): boolean {
  return row?.getAttribute('data-selected') === 'true'
}

function dialogRoot(): Element {
  const el = document.querySelector('[data-testid="quick-open"]')
  if (!el) throw new Error('no quick-open dialog')
  return el
}

beforeEach(() => {
  stubScroll()
  useQuickOpenStore.setState({ query: '', status: 'idle', error: null, selected: 0 })
  useTreeStore.setState({
    expanded: { '': true },
    limits: {},
    focused: '',
    selected: null,
    marked: [],
    markAnchor: null,
    editing: null,
    movePrompt: null,
  })
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  picks = 0
  setOpenFlag = () => {}
  queryClient.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the dialog follows the open flag', () => {
  it('is in the document before anything raises it, and hidden', () => {
    mountDialog()

    expect(state().status).toBe('idle')
    expect(dialogRoot()).toBeTruthy()
    expect(dialogRoot().hasAttribute('aria-hidden')).toBe(true)
  })

  it('load shows it, and the close flag hides it', async () => {
    mountDialog()
    await openOn(['src/a.py'])

    expect(dialogRoot().hasAttribute('aria-hidden')).toBe(false)

    act(() => setOpenFlag(false))
    await waitFor(() => expect(dialogRoot().hasAttribute('aria-hidden')).toBe(true))
  })
})

describe('an empty query shows the fetched list', () => {
  it('the fetched list, in the server’s order, with no second request', async () => {
    const fetchMock = stubFetch(payload(['docs', 'README.md', 'src', 'web']))
    mountDialog()
    act(() => setOpenFlag(true))
    await act(async () => {
      await state().load()
    })

    expect(rows().map((row) => row.textContent)).toEqual(['docs', 'README.md', 'src', 'web'])
    // The empty query is score 0 for everything, so nothing is highlighted yet — except
    // the first row, which is where the selection has to be.
    expect(isSelected(rows()[0])).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('typing filters without a second request', () => {
  it('the list is re-filtered client-side, and fetch is called once', async () => {
    const fetchMock = stubFetch(payload(['src/core/redact.py', 'README.md']))
    mountDialog()
    act(() => setOpenFlag(true))
    await act(async () => {
      await state().load()
    })

    act(() => state().setQuery('redact'))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(rows().map((row) => row.textContent)).toEqual(['src/core/redact.py'])
  })

  it('a query nothing matches says so', async () => {
    mountDialog()
    await openOn(['src/a.py'])

    act(() => state().setQuery('zzz'))

    expect(rows()).toHaveLength(0)
    expect(screen.getByTestId('quick-open-empty').textContent).toBe('no matching files')
  })
})

describe('the keyboard', () => {
  it('Enter picks the highlighted row: selection, close, focus', async () => {
    mountDialog()
    await openOn(['README.md', 'src/a.py'])

    // ↓ once, then Enter: the second row is the one that opens.
    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowDown' })
    expect(isSelected(rows()[1])).toBe(true)

    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'Enter' })

    expect(useTreeStore.getState().selected?.path).toBe('src/a.py')
    await waitFor(() => expect(dialogRoot().hasAttribute('aria-hidden')).toBe(true))
    expect(picks).toBe(1)
  })

  it('↑ stops at the top and ↓ stops at the bottom', async () => {
    mountDialog()
    await openOn(['a.py', 'b.py'])

    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowUp' })
    expect(isSelected(rows()[0])).toBe(true)

    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowDown' })
    expect(isSelected(rows()[1])).toBe(true)
  })

  // The matcher tolerates one unmatched query character, so the shrinking query has to
  // name two: that is what makes the list actually lose a row under the selection.
  it('typing past the selected row keeps the highlight on a row that is there', async () => {
    mountDialog()
    await openOn(['a.py', 'b.py', 'zzz.py'])
    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'ArrowDown' })
    expect(state().selected).toBe(2)

    act(() => state().setQuery('ax'))

    // One row left: the selection clamps to it rather than pointing at nothing.
    await waitFor(() => expect(isSelected(rows()[0])).toBe(true))
    fireEvent.keyDown(screen.getByTestId('quick-open-query'), { key: 'Enter' })
    expect(useTreeStore.getState().selected?.path).toBe('a.py')
  })

  it('Escape closes the dialog and keeps the query', async () => {
    mountDialog()
    await openOn(['src/a.py'])
    act(() => state().setQuery('redact'))

    fireEvent.keyDown(dialogRoot(), { key: 'Escape' })
    await waitFor(() => expect(dialogRoot().hasAttribute('aria-hidden')).toBe(true))

    expect(state().query).toBe('redact')
  })
})

describe('a row click does the same as Enter', () => {
  it('picks the clicked path and closes', async () => {
    mountDialog()
    await openOn(['README.md', 'src/a.py'])

    fireEvent.click(rows()[1] as HTMLElement)

    expect(useTreeStore.getState().selected?.path).toBe('src/a.py')
    await waitFor(() => expect(dialogRoot().hasAttribute('aria-hidden')).toBe(true))
    expect(picks).toBe(1)
  })

  it('a pointer moving over a row makes it the highlighted one', async () => {
    mountDialog()
    await openOn(['README.md', 'src/a.py'])

    fireEvent.mouseMove(rows()[1] as HTMLElement)

    expect(isSelected(rows()[1])).toBe(true)
    expect(isSelected(rows()[0])).toBe(false)
  })
})

describe('a path is never injected as HTML', () => {
  it('renders a tag-looking path as text, with no element of its own', async () => {
    mountDialog()
    await openOn(['src/a <img src=x onerror=alert(1)>.py'])

    const row = rows()[0] as HTMLElement
    expect(row.textContent).toBe('src/a <img src=x onerror=alert(1)>.py')
    expect(row.innerHTML).not.toContain('<img')
  })

  it('the highlight is span slices, and the path stays whole', async () => {
    mountDialog()
    await openOn(['src/core/redact.py'])
    act(() => state().setQuery('redact'))

    const row = rows()[0] as HTMLElement
    const nodes = [...row.childNodes].map((node) =>
      node.nodeType === 3
        ? { text: node.textContent }
        : { tag: (node as Element).tagName.toLowerCase(), text: node.textContent },
    )
    // The matched characters, and only they, are inside spans.
    expect(nodes.some((node) => node.tag === 'span' && node.text === 'redact')).toBe(true)
    expect(row.textContent).toBe('src/core/redact.py')
  })
})

describe('the truncation footer', () => {
  it('renders the one sentence only when the payload said truncated', async () => {
    mountDialog()
    await openOn(['a.py'], { truncated: true, fileCount: 9000 })

    expect(screen.getByTestId('quick-open-footer').textContent).toBe(
      'showing the first 5000 files — narrow with the policy or type to filter',
    )
  })

  it('is absent when the payload was complete', async () => {
    mountDialog()
    await openOn(['a.py'])

    expect(document.querySelector('[data-testid="quick-open-footer"]')).toBeNull()
  })
})

describe('a failed listing is said beside the field', () => {
  it('shows the server sentence, and no notice reaches the stack', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ detail: 'no' }, false, 500)),
    )
    mountDialog()
    act(() => setOpenFlag(true))
    await act(async () => {
      await state().load()
    })

    expect(screen.getByTestId('quick-open-error').textContent).toBe('no')
    expect(document.querySelector('[data-testid="notice-stack"]')).toBeNull()
  })
})

// The dialog answers for **the same file set the tree can reach**: it asks the one route
// the finder has, names the tab's folder on it, and filters what that route returned with
// no client-side deny-list of its own.
describe('the candidate set is the server’s', () => {
  it('asks /api/fs/files for this tab’s folder, once per open', async () => {
    const fetchMock = stubFetch(payload(['src/a.py']))
    mountDialog()
    act(() => setOpenFlag(true))
    await act(async () => {
      await state().load()
    })

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/fs/files?workspace=%2Fw%2Fdemo')
    expect(
      queryClient.getQueryData<{ files: string[] }>(queryKeys.fsFiles('/w/demo'))?.files,
    ).toEqual(['src/a.py'])
  })
})

// The chord the finder is named for: `Ctrl`+P on the window raises it and asks for the
// candidates in the same gesture. The rule that decides *which key means what* is
// `shared/domain/editor-keys`'s (asserted in `editorKeys.test.ts`); what is asserted here
// is that the pane hooked the action to something.
describe('the Ctrl+P chord', () => {
  const disk: Disk = { extra: false }

  beforeEach(() => {
    resetTree('/work/demo')
    stubTreeRoutes({ listings: (path) => demoListings(disk)(path) })
    useSessionStore.getState().setActiveView('editor')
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

  it('raises the dialog and re-walks the candidates', async () => {
    const files = stubFetch(payload(['src/a.py', 'notes.md']))

    fireEvent.keyDown(window, { key: 'p', ctrlKey: true })

    await waitFor(() =>
      expect(document.querySelector('[data-testid="quick-open-row"]')).not.toBeNull(),
    )
    // No query yet, so the rows are the walk's own list in the tree's order.
    expect(rows().map((row) => row.textContent)).toEqual(['notes.md', 'src/a.py'])
    expect(
      files.mock.calls.filter(([url]) => String(url).split('?')[0] === '/api/fs/files'),
    ).toHaveLength(1)
  })

  it('is the Editor tab’s chord only', async () => {
    const files = stubFetch(payload(['src/a.py']))
    act(() => useSessionStore.getState().setActiveView('workbench'))

    fireEvent.keyDown(window, { key: 'p', ctrlKey: true })
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Elsewhere the browser keeps Print, and no walk is asked for.
    expect(
      files.mock.calls.filter(([url]) => String(url).split('?')[0] === '/api/fs/files'),
    ).toHaveLength(0)
  })
})
