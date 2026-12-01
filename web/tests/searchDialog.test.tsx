import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { SearchDialog } from '../src/features/editor/search/SearchDialog'
import { useNoticesStore } from '../src/store/notices'
import { useSearchStore } from '../src/store/search'
import { useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The search popup, mounted for real.
//
// Everything it shows is the search store's state plus the payload in the Query cache, so
// this suite never stubs either: it *drives* them (`openFor` / `run` / a payload placed on
// the key) and reads the DOM back. That is what makes these the tests for the rendering
// rules rather than for the state machine — the state machine has its own file
// (`workspaceSearch.test.ts`).
//
// The two rules worth jsdom are **a snippet is a string, never markup** and the highlight
// slice (a wrong offset shows the mark on the wrong text); both are only observable on
// real DOM nodes. The rest is the copy the user reads: the three scope labels, the footer
// sentence, and the inline error that is *not* a notice.
// ---------------------------------------------------------------------------

const FOLDER_TARGET = { path: 'docs/old', name: 'old', dir: true, parent: 'docs' }
const FILE_TARGET = { path: 'src/config.py', name: 'config.py', dir: false, parent: 'src' }
const ROOT_TARGET = { path: '', name: '', dir: true, parent: '' }

const state = () => useSearchStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** A contract payload; `matches` defaults to the one row most cases need. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    scope: 'docs/old',
    isFile: false,
    matches: [
      {
        path: 'docs/old/notes.md',
        line: 12,
        column: 8,
        snippet: 'search verb found',
        matchLength: 4,
      },
    ],
    matchCount: 1,
    filesScanned: 3,
    truncated: false,
    skipped: { oversized: 0, binary: 0 },
    footerNote: '',
    ...overrides,
  }
}

/** Put an answer in the cache the dialog reads, and name the request that produced it. */
function answered(body: unknown): void {
  const asked = { scope: 'docs/old', query: 'verb', caseSensitive: false, regex: false }
  queryClient.setQueryData(
    queryKeys.fsSearch(
      useWorkspaceStore.getState().workspace,
      asked.scope,
      asked.query,
      asked.caseSensitive,
      asked.regex,
    ),
    body,
  )
  useSearchStore.setState({ asked, status: 'done' })
}

/** The matches the cache entry the dialog is rendering carries. */
function shownMatches(): unknown[] {
  return (
    queryClient.getQueryData<{ matches: unknown[] }>(
      queryKeys.fsSearch(useWorkspaceStore.getState().workspace, 'docs/old', 'verb', false, false),
    )?.matches ?? []
  )
}

/** The layout's half of the dialog: whether the popup is up is *its* view state, so the
 * harness holds it exactly the way `EditorView` does and counts the closes. */
let closes = 0

function Harness({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen)
  setOpenFlag = setOpen
  return (
    <SearchDialog
      open={open}
      onClose={() => {
        closes += 1
        setOpen(false)
      }}
    />
  )
}

let setOpenFlag: (open: boolean) => void = () => {}

function mountDialog(initiallyOpen = false): void {
  render(
    <Providers>
      <Harness initiallyOpen={initiallyOpen} />
    </Providers>,
  )
}

/** Raise the popup the way the layout does: the store takes the row, the layout opens. */
function openOn(target: Record<string, unknown> | null): void {
  act(() => {
    if (!state().openFor(target as never, () => 'nojae')) return
    setOpenFlag(true)
  })
}

beforeEach(() => {
  useSearchStore.setState({
    query: '',
    caseSensitive: false,
    regex: false,
    scope: null,
    status: 'idle',
    error: null,
    asked: null,
    pendingReveal: null,
  })
  useWorkspaceStore.setState({ workspace: '/w/nojae', field: '/w/nojae', booted: true })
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
  useNoticesStore.getState().clear()
  closes = 0
  setOpenFlag = () => {}
  queryClient.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

function dialogCard(): Element | null {
  return document.querySelector('[data-testid="search-dialog"]')
}

function isOpen(): boolean {
  return dialogCard()?.hasAttribute('aria-hidden') === false
}

describe('the scope label names what is searched', () => {
  it('a folder row gives the folder path', () => {
    mountDialog()
    openOn(FOLDER_TARGET)

    expect(screen.getByTestId('search-scope').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Search in: docs/old (folder)',
    )
  })

  it('a file row gives the file path', () => {
    mountDialog()
    openOn(FILE_TARGET)

    expect(screen.getByTestId('search-scope').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Search in: src/config.py (file)',
    )
  })

  // The root case is the workspace's own name, and the empty string the root row's path
  // *is* must never reach the label.
  it('the root row gives the workspace basename, not an empty label', () => {
    mountDialog()
    openOn(ROOT_TARGET)

    expect(screen.getByTestId('search-scope').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Search in: nojae (whole workspace)',
    )
    expect(screen.getByTestId('search-scope-path').textContent).not.toBe('')
  })
})

describe('the controls', () => {
  it('the regex switch names the engine the pattern runs in', () => {
    mountDialog()
    openOn(FOLDER_TARGET)

    const labels = [...document.querySelectorAll('[data-testid="search-switches"] label')]
    expect(labels.map((node) => node.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Case sensitive',
      'Regex',
    ])
    // The honest thing is to say where the pattern ran.
    expect(
      document.querySelector('[data-testid="search-switches"] [title="regex — Python syntax"]'),
    ).not.toBeNull()
    // Both default off, whatever the state happened to hold before.
    expect(screen.getByTestId('search-switch-case')).not.toBeChecked()
    expect(screen.getByTestId('search-switch-regex')).not.toBeChecked()
  })

  // The element is mounted and hidden rather than unmounted, so the field's caret and the
  // results' scroll position survive a close — which is what the retention is worth.
  it('is in the document before anything raises it, and hidden', () => {
    mountDialog()

    expect(state().scope).toBeNull()
    expect(dialogCard()).not.toBeNull()
    expect(isOpen()).toBe(false)
  })

  it('follows the open flag', async () => {
    mountDialog()
    openOn(FOLDER_TARGET)
    expect(isOpen()).toBe(true)

    act(() => setOpenFlag(false))
    // The element stays mounted and only stops being shown: that is what `keepMounted`
    // buys, and the exit transition is why the answer arrives on the next tick.
    await waitFor(() => expect(isOpen()).toBe(false))
  })
})

describe('a refusal is said in the dialog, not in the notice stack', () => {
  // The difference that matters. A 400 for an invalid pattern is the server's own message
  // next to the caret that typed it; the bottom-centre stack is for writes, and routing
  // this there would put the answer far from the fix.
  it('renders the server’s message inline, keeps the old table, and adds no notice', async () => {
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ detail: 'unterminated character set at index 3' }, false, 400),
      ),
    )
    act(() => state().setQuery('['))
    act(() => state().setRegex(true))
    await act(async () => {
      await state().run()
    })

    const inline = screen.getByTestId('search-error')
    expect(inline.textContent).toBe('unterminated character set at index 3')
    // The notice stack: no entry in the store, and none on screen.
    expect(useNoticesStore.getState().notices).toHaveLength(0)
    expect(document.querySelector('[data-testid="notice-stack"]')).toBeNull()
    // The previous answer is what the failing query is compared against.
    expect(document.querySelectorAll('[data-testid="search-row"]')).toHaveLength(1)
  })
})

describe('a snippet is never injected as HTML', () => {
  it('renders the bytes as text, with no element in the cell', () => {
    answered(
      payload({
        matches: [
          {
            path: 'web/index.html',
            line: 4,
            column: 10,
            snippet: 'a <img src=x onerror=alert(1)> tag',
            matchLength: 4,
          },
        ],
      }),
    )
    mountDialog()
    openOn(FOLDER_TARGET)

    const cell = screen.getByTestId('search-snippet').parentElement as HTMLElement
    expect(cell.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(cell.innerHTML).not.toContain('<img')
    // Exactly two elements in the cell — the snippet wrapper and the highlight span — so
    // nothing in the line became a node of its own.
    expect([...cell.querySelectorAll('*')].map((el) => el.getAttribute('data-testid'))).toEqual([
      'search-snippet',
      'search-mark',
    ])
  })

  // The path column is the same kind of untrusted text, and it is bound through a button
  // rather than an attribute-only label.
  it('shows the workspace-relative path verbatim as the row button', () => {
    answered(
      payload({
        matches: [{ path: 'src/a <b>.py', line: 2, column: 1, snippet: 'x', matchLength: 1 }],
      }),
    )
    mountDialog()
    openOn(FOLDER_TARGET)

    const button = screen.getByTestId('search-hit')
    expect(button.textContent).toBe('src/a <b>.py')
    expect(button.innerHTML).not.toContain('<b')
  })

  // The full line travels in the cell's `title` — an attribute, not a subtree — so the
  // bytes are readable in full without any of them becoming a node.
  it('carries the whole line in the cell’s title, beside the sliced text', () => {
    answered(
      payload({
        matches: [
          { path: 'a.py', line: 1, column: 8, snippet: 'search verb found', matchLength: 4 },
        ],
      }),
    )
    mountDialog()
    openOn(FOLDER_TARGET)

    const cell = screen.getByTestId('search-snippet').parentElement as HTMLElement
    expect(cell.getAttribute('title')).toBe('search verb found')
    expect(cell.textContent).toBe('search verb found')
  })
})

describe('the highlight span', () => {
  function snippetNodes(): Record<string, string | null>[] {
    const code = screen.getByTestId('search-snippet')
    return [...code.childNodes].map((node) =>
      node.nodeType === 3
        ? { text: node.textContent }
        : { tag: (node as Element).tagName.toLowerCase(), text: node.textContent },
    )
  }

  it('wraps exactly the matched characters, in three nodes', () => {
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)

    // column 8 is the *start of the match*, 1-based: offset 7 in the snippet, so 'verb'
    // and not the character before or after it.
    expect(snippetNodes()).toEqual([
      { text: 'search ' },
      { tag: 'span', text: 'verb' },
      { text: ' found' },
    ])
  })

  it('a zero-width match highlights nothing', () => {
    answered(
      payload({
        matches: [{ path: 'a.py', line: 1, column: 4, snippet: 'search verb', matchLength: 0 }],
      }),
    )
    mountDialog()
    openOn(FOLDER_TARGET)

    expect(snippetNodes()).toEqual([
      { text: 'sea' },
      { tag: 'span', text: '' },
      { text: 'rch verb' },
    ])
    // Not the whole line: the mark is the empty span between the two texts.
    expect(screen.getByTestId('search-mark').textContent).toBe('')
  })

  // A line trimmed at the server's snippet cap can end *before* the match, and the row
  // still has to render: the mark belongs at the end, with no width.
  it('a snippet trimmed before the match position renders, and does not throw', () => {
    const trimmed = `${'a'.repeat(240)}…`
    answered(
      payload({
        matches: [{ path: 'long.txt', line: 7, column: 400, snippet: trimmed, matchLength: 9 }],
      }),
    )
    mountDialog()
    openOn(FOLDER_TARGET)

    // React writes no empty text node, so the row is the whole snippet and the mark with
    // no width — the line is not highlighted, and nothing threw.
    expect(snippetNodes()).toEqual([{ text: trimmed }, { tag: 'span', text: '' }])
  })
})

describe('the footer sentence', () => {
  // The server wrote this one sentence from its own caps. The dialog renders it and adds
  // nothing — no client-side count, no "N matches".
  it('renders footerNote verbatim when there is one', () => {
    answered({
      ...payload(),
      truncated: true,
      footerNote: 'showing the first 500 matches — refine the query',
    })
    mountDialog()
    openOn(FOLDER_TARGET)

    expect(screen.getByTestId('search-footer').textContent).toBe(
      'showing the first 500 matches — refine the query',
    )
  })

  it('is absent when the server had nothing to say', () => {
    answered(payload({ footerNote: '' }))
    mountDialog()
    openOn(FOLDER_TARGET)

    expect(document.querySelector('[data-testid="search-footer"]')).toBeNull()
  })
})

describe('the busy state keeps the answer it is being compared against', () => {
  it('shows the marker and the old table together', async () => {
    let release!: (value: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => gate),
    )
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)

    act(() => state().setQuery('verbs'))
    let inFlight!: Promise<void>
    act(() => {
      inFlight = state().run()
    })
    await waitFor(() => expect(screen.getByTestId('search-busy')).toBeInTheDocument())

    expect(screen.getByTestId('search-submit')).toBeDisabled()
    expect(document.querySelectorAll('[data-testid="search-row"]')).toHaveLength(1)

    release(jsonResponse(payload({ matches: [] })))
    await act(async () => {
      await inFlight
    })

    // The empty state is an answer, so it appears only once one has arrived.
    expect(screen.getByTestId('search-empty').textContent).toBe('no matches')
  })
})

describe('a row click', () => {
  // The close belongs to the click handler, and the queue belongs to the store: the dialog
  // hands the row over and asks to be closed, and nothing else closes it.
  it('queues the reveal, selects the file, and asks for the close', () => {
    const hit = payload().matches[0] as { path: string; line: number; column: number }
    answered(payload({ matches: [hit] }))
    mountDialog()
    openOn(FOLDER_TARGET)

    // The path is absent from the tree's listings, so this is the synthesised-row case the
    // store exists for.
    fireEvent.click(screen.getByTestId('search-hit'))

    expect(closes).toBe(1)
    expect(state().pendingReveal).toEqual({ path: hit.path, line: hit.line, column: hit.column })
    expect(useTreeStore.getState().selected?.path).toBe(hit.path)
  })
})

describe('Escape and the backdrop', () => {
  // Both mean the same answer: the popup goes, the state does not.
  it('Escape leaves the query, the scope and the table set', async () => {
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)
    act(() => state().setQuery('verb'))

    fireEvent.keyDown(document.querySelector('[data-testid="search-dialog"]') as Element, {
      key: 'Escape',
    })
    await waitFor(() => expect(closes).toBe(1))

    expect(state().query).toBe('verb')
    expect(state().scope?.path).toBe('docs/old')
    expect(shownMatches()).toHaveLength(1)
    expect(state().status).toBe('done')
  })

  it('a click on the backdrop closes it and keeps the answer', async () => {
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)
    act(() => state().setQuery('verb'))

    const container = document.querySelector('.MuiDialog-container')
    if (!container) throw new Error('no backdrop to click')
    fireEvent.mouseDown(container)
    fireEvent.click(container)
    await waitFor(() => expect(closes).toBe(1))

    expect(state().query).toBe('verb')
    expect(shownMatches()).toHaveLength(1)
  })

  // The same gesture one level in — on the card — is not a close.
  it('a click inside the card is not a close', () => {
    answered(payload())
    mountDialog()
    openOn(FOLDER_TARGET)

    const paper = document.querySelector('.MuiPaper-root')
    if (!paper) throw new Error('no card to click')
    fireEvent.mouseDown(paper)
    fireEvent.click(paper)

    expect(closes).toBe(0)
  })
})

describe('Enter in the query field', () => {
  // No `<form>` in this dialog, so Enter cannot navigate — and the point of the explicit
  // keydown is that it *does* search. One request, one answer.
  it('runs exactly one request and submits no form', async () => {
    const fetchMock = vi.fn(async (_url: unknown) => jsonResponse(payload()))
    vi.stubGlobal('fetch', fetchMock)
    mountDialog()
    openOn(FOLDER_TARGET)

    // A form that did exist would navigate; assert none is in the subtree.
    expect(dialogCard()?.querySelector('form')).toBeNull()
    const submitted = vi.fn()
    document.addEventListener('submit', submitted)

    fireEvent.change(screen.getByTestId('search-query'), { target: { value: 'verb' } })
    fireEvent.keyDown(screen.getByTestId('search-query'), { key: 'Enter' })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/api/fs/search?')
    expect(state().query).toBe('verb')
    expect(submitted).not.toHaveBeenCalled()
    // The table that answer produced is on screen, and the line column carries the
    // payload's own number — the row a click then reveals the caret to.
    expect(document.querySelectorAll('[data-testid="search-row"]')).toHaveLength(1)
    expect(screen.getByTestId('search-line').textContent).toBe('12')
  })
})
