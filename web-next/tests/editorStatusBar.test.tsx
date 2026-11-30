import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { Box } from '@mui/material'

// The three regions the shell lays out above the bar are other tasks' subjects, and a
// real code pane or terminal cannot mount in jsdom. Mocking them keeps this file about
// the bar's place in the shell rather than about what fills the rows above it.
vi.mock('../src/features/editor/tree/WorkspaceNavigator', () => ({
  WorkspaceNavigator: () => createElement('div', { 'data-testid': 'stub-nav' }),
  TREE_MIN_WIDTH: 160,
}))
vi.mock('../src/features/editor/buffers/EditorArea', () => ({
  EditorArea: () => createElement('div', { 'data-testid': 'stub-area' }),
  PANE_ID: 'editor-pane',
}))
vi.mock('../src/features/editor/terminal/EditorTerminal', () => ({
  EditorTerminal: () => createElement('div', { 'data-testid': 'stub-term' }),
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorView } from '../src/features/editor/EditorView'
import {
  DiagnosticsStrip,
  STATUS_BAR_HEIGHT,
} from '../src/features/editor/diagnostics/DiagnosticsStrip'
import { density } from '../src/app/theme/density'
import {
  startDiagnosticsRefresh,
  stopDiagnosticsRefresh,
  useDiagnosticsStore,
} from '../src/store/diagnostics'
import { useEditorFactsStore } from '../src/store/editor-facts'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useEditorStatusStore } from '../src/store/editor-status'
import { useHubStore } from '../src/store/hubs'
import { useNoticesStore } from '../src/store/notices'
import { useWorkspaceStore } from '../src/store/workspace'
import { NO_BUFFER_TEXT } from '../src/store/editor-status'

// ---------------------------------------------------------------------------
// The status bar.
//
// The old file read `src/styles/theme.css` for its first half — the strip's box, the
// row it sits in, which field gives way at a narrow window, and where the severity
// colours come from. There is no stylesheet to read in the target: the geometry is the
// component's own, so the same rules are asserted on the elements the theme is written
// onto, the habit `editorTabStripShape.test.tsx` set. What the browser finally resolves
// is the e2e layer's to measure.
//
// The behavioural half is §4's three-state table: a verdict is never an empty space, an
// unknown is never a verdict, and no field may describe a buffer that is not on screen.
// Every case below is a state put in place through the stores and read back off the
// rendered strip.
// ---------------------------------------------------------------------------

// The shell's splitters observe their box, and jsdom has no observers.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function fileRecord(path: string, kind: 'file' | 'diff' | 'preview' = 'file'): FileRecord {
  return {
    kind,
    key: kind === 'file' ? path : `${kind}:${path}`,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text: '',
    baseline: '',
    dirty: false,
    mtime: 1,
    language: 'python',
    savedAt: 0,
    editedAt: 0,
  } as unknown as FileRecord
}

// One wire item, 0-based, exactly as the hub's editor module sends it.
function item(severity = 'error', line = 0) {
  return {
    range: { start: { line, character: 0 }, end: { line, character: 3 } },
    severity,
    message: `${severity} here`,
  }
}

function analysed(items: unknown[], version = 1) {
  return {
    status: 'ok',
    server: 'pyright',
    reason: null,
    action: 'diagnostics',
    result: { analysed: true, version, items, suppressed: 0 },
  }
}

// Every answer the one route gives, per action: `diagnostics` is what the fields are
// about, and `status` fills the Server field beside them.
function stubAnswer(
  diagnosticsAnswer: unknown,
  statusAnswer: { status?: string; server?: string | null; reason?: string | null } = {
    status: 'ok',
    server: 'pyright',
  },
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    if (String(url).split('?')[0] !== '/api/lsp/query') {
      return Promise.resolve(
        jsonResponse({ path: '', workspace: '/w', entries: [], truncated: false }),
      )
    }
    const action = (JSON.parse(String((init as RequestInit).body)) as { action: string }).action
    if (action === 'diagnostics') return Promise.resolve(jsonResponse(diagnosticsAnswer))
    return Promise.resolve(
      jsonResponse({
        status: statusAnswer.status ?? 'ok',
        server: statusAnswer.server ?? 'pyright',
        reason: statusAnswer.reason ?? null,
        action: 'status',
        result: null,
      }),
    )
  })
}

// An ask made while the fetch is held open: `analysing…` is a state of an in-flight
// request, so it can only be observed by opening one.
function gateAnswer() {
  let release!: (res: Response) => void
  const gate = new Promise<Response>((resolve) => {
    release = resolve
  })
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    if (String(url).split('?')[0] !== '/api/lsp/query') {
      return Promise.resolve(
        jsonResponse({ path: '', workspace: '/w', entries: [], truncated: false }),
      )
    }
    const action = (JSON.parse(String((init as RequestInit).body)) as { action: string }).action
    if (action === 'diagnostics') return gate
    return Promise.resolve(
      jsonResponse({
        status: 'ok',
        server: 'pyright',
        reason: null,
        action: 'status',
        result: null,
      }),
    )
  })
  return { fetchMock, release }
}

async function settleBar(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 10; hop += 1) await Promise.resolve()
  })
}

function openActive(path: string): void {
  useEditorStore.setState((state) => ({
    open: [...state.open, fileRecord(path)],
    active: path,
  }))
}

function styles(testid: string): CSSStyleDeclaration {
  const el = document.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`no element for ${testid}`)
  return getComputedStyle(el)
}

function field(name: string): HTMLElement | null {
  return document.querySelector(`[data-testid="editor-status-bar"] [data-field="${name}"]`)
}

function mountBar() {
  return render(
    <Providers>
      <DiagnosticsStrip />
    </Providers>,
  )
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopObserver)
  useWorkspaceStore.setState({ workspace: '/w', field: '/w', booted: true })
  useEditorStore.setState({ open: [], active: null, message: null, conflict: null, viewStates: {} })
  useEditorStatusStore.getState().clear()
  useDiagnosticsStore.getState().clear()
  useEditorFactsStore.getState().clearEditorFacts()
  useHubStore.setState({
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useNoticesStore.getState().clear()
  queryClient.clear()
  vi.restoreAllMocks()
})

afterEach(() => {
  stopDiagnosticsRefresh()
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('the strip is the last row of the shell', () => {
  it('asks for a fixed height the panes absorb', () => {
    mountBar()
    // A `flex: 0 0 auto` row at the bottom of the shell's column: the code pane's
    // `1 1 auto` is what gives the room, which is why a growing bar would move the
    // caret under the user's hands.
    expect(styles('editor-status-bar').flex).toBe('0 0 auto')
    expect(STATUS_BAR_HEIGHT).toBe(density.rowHeight + 4)
    // One of the four dense surfaces, and its text is the 11–12 px the density rule
    // names — read from the element, not from a stylesheet.
    expect(styles('editor-status-bar').fontSize).toBe('11px')
  })

  it('is a footer, full width, with a single hairline on top', () => {
    mountBar()
    const bar = document.querySelector('[data-testid="editor-status-bar"]')
    if (!bar) throw new Error('no status bar')
    expect(bar.tagName).toBe('FOOTER')
    expect(bar.getAttribute('aria-label')).toBe('Editor status')
    expect(styles('editor-status-bar').borderTopWidth).toBe('1px')
    expect(styles('editor-status-bar').borderTopStyle).toBe('solid')
    // No side margin: the strip is flush with the screen's edges.
    expect(styles('editor-status-bar').marginLeft).toMatch(/^0/)
    expect(styles('editor-status-bar').marginRight).toMatch(/^0/)
  })

  it('is chrome, not a pane: no splitter and no field that takes a click', () => {
    mountBar()
    expect(document.querySelector('[role="separator"]')).toBeNull()
    expect(document.querySelector('[data-testid="editor-status-bar"] input')).toBeNull()
    // The strip's one control (everything else is text).
    expect(document.querySelectorAll('[data-testid="editor-status-bar"] button')).toHaveLength(1)
  })
})

describe('the strip’s own row', () => {
  it('is one non-wrapping flex row with fields separated by space', () => {
    mountBar()
    const bar = styles('editor-status-bar')
    expect(bar.display).toBe('flex')
    expect(bar.whiteSpace).toBe('nowrap')
    // Space, not boxes: the fields are the row's gap, not their own borders.
    expect(bar.gap).not.toBe('0px')
    expect(bar.overflow).toBe('hidden')
  })

  // The two short fields must not be the ones that give way at a narrow window, or the
  // re-check would be pushed off the strip and a count would vanish instead of a long
  // server sentence being ellipsised.
  it('keeps the short fields’ width and lets the server field give way', async () => {
    stubAnswer(analysed([item()]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()
    // The strip itself never wraps: a second line would grow the bar, which is the one
    // thing its row must not do.
    expect(styles('editor-status-bar').whiteSpace).toBe('nowrap')
    expect(styles('editor-status-bar').flexWrap).toBe('nowrap')

    // The counts, `analysing…` and the button are short by construction, so they keep
    // their width; the server field's long refusal sentence is what ellipsises.
    expect(styles('editor-status-problems').flex).toBe('0 0 auto')
    expect(styles('editor-status-recheck-slot').flex).toBe('0 0 auto')
    expect(styles('editor-status-server').textOverflow).toBe('ellipsis')
    expect(styles('editor-status-server').minWidth).toBe('0px')
    stopDiagnosticsRefresh()
  })

  // Severity colours are the app's roles, never a value written into the component.
  it('colours the counts from the theme’s roles, not from raw values', () => {
    stubAnswer(analysed([item('error'), item('warning', 1), item('hint', 2)]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    render(
      <Providers>
        <DiagnosticsStrip />
        <Box data-testid="role-error" sx={{ color: 'error.main' }} />
        <Box data-testid="role-warning" sx={{ color: 'warning.main' }} />
      </Providers>,
    )
    return waitFor(() => {
      expect(field('problems')).not.toBeNull()
      expect(getComputedStyle(field('errors') as Element).color).toBe(
        getComputedStyle(screen.getByTestId('role-error')).color,
      )
      expect(getComputedStyle(field('warnings') as Element).color).toBe(
        getComputedStyle(screen.getByTestId('role-warning')).color,
      )
      // …and the two severities are not the same colour.
      expect(getComputedStyle(field('errors') as Element).color).not.toBe(
        getComputedStyle(field('warnings') as Element).color,
      )
    }).finally(() => stopDiagnosticsRefresh())
  })
})

describe('the Server field', () => {
  // The empty pane is a *sentence*, not an absence: with no buffer open there is no
  // server to name, and the field says so rather than going blank.
  it('says there is no buffer when the pane is empty', () => {
    mountBar()
    const server = field('server')
    expect(server).not.toBeNull()
    expect(server?.textContent).toBe(NO_BUFFER_TEXT)
  })

  it('makes no request with no buffer on screen', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    mountBar()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('names the server the hub names, as text and never a control', async () => {
    stubAnswer(analysed([]), { status: 'ok', server: 'pyright' })
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await waitFor(() => expect(field('server')?.textContent).toBe('pyright'))
    expect(field('server')?.tagName).toBe('SPAN')
    stopDiagnosticsRefresh()
  })
})

// The strip's one control: disabled — never hidden — when there is nothing to
// re-check, with a title that says why; one ask per press.
describe('the re-check button', () => {
  it('is present but disabled with no buffer on screen, and says why', async () => {
    stubAnswer(analysed([]))
    mountBar()
    await settleBar()

    const button = screen.getByTestId('editor-status-recheck') as HTMLButtonElement
    expect(button).toBeInTheDocument()
    expect(button.disabled).toBe(true)
    expect(button.title).toContain('no buffer on screen')
    // One accessible name, the same string as the tooltip: two texts would be two
    // answers about what the button does.
    expect(button.getAttribute('aria-label')).toBe(button.title)
  })

  it('is enabled for a buffer a server answers, and asks once per click', async () => {
    const fetchMock = stubAnswer(analysed([]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    const button = screen.getByTestId('editor-status-recheck') as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.title).toContain('Re-check src/app.py')

    const askCount = () =>
      fetchMock.mock.calls.filter(([url, init]) => {
        if (String(url).split('?')[0] !== '/api/lsp/query') return false
        return (
          (JSON.parse(String((init as RequestInit).body)) as { action: string }).action ===
          'diagnostics'
        )
      }).length
    const before = askCount()

    fireEvent.click(button)
    await settleBar()
    expect(askCount()).toBe(before + 1)
    fireEvent.click(button)
    await settleBar()
    expect(askCount()).toBe(before + 2)

    stopDiagnosticsRefresh()
  })

  it('is disabled with an explaining title for a file no server claims', async () => {
    stubAnswer(
      {
        status: 'no_server',
        server: null,
        reason: 'no active language server handles .md',
        action: 'diagnostics',
        result: null,
      },
      { status: 'no_server', server: null, reason: 'no active language server handles .md' },
    )
    startDiagnosticsRefresh()
    openActive('README.md')
    mountBar()
    await settleBar()
    await settleBar()

    const button = screen.getByTestId('editor-status-recheck') as HTMLButtonElement
    expect(useDiagnosticsStore.getState().status).toBe('no_server')
    expect(button.disabled).toBe(true)
    expect(button.title).toContain('no language server answers')

    stopDiagnosticsRefresh()
  })
})

// The Problems and State fields: the bar presents what the stores produced and counts
// nothing of its own.
describe('the Problems and State fields', () => {
  // An analysis with items shows the counts, and both the number and the underlines
  // come from the one rule in the mapping module.
  it('shows the counts for two errors and a warning, and only those are underlined', async () => {
    stubAnswer(analysed([item('error'), item('error', 1), item('warning', 2)]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    const problems = field('problems')
    expect(problems).not.toBeNull()
    expect(problems?.textContent).toContain('2 errors')
    expect(problems?.textContent).toContain('1 warning')
    // Nothing was counted but not underlined here, so the third part is absent: the
    // same answer's marker set is the errors and the warning, nothing else.
    expect(field('other')).toBeNull()

    stopDiagnosticsRefresh()
  })

  // The zero case: a clean file is a verdict in words, never a blank.
  it('says "no problems" in words for a buffer analysed and clean', async () => {
    stubAnswer(analysed([]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    const problems = field('problems')
    expect(problems).not.toBeNull()
    expect(problems?.textContent).toBe('no problems')

    stopDiagnosticsRefresh()
  })

  // The three states in one run: `unknown` never renders as "no problems", `analysed`
  // with no items does, and `no_server` says so in the server field.
  it('drives all three states, and unknown is never clean', async () => {
    const { release } = gateAnswer()
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    // 1. `unknown`, with a request in flight: the state word, and no verdict.
    expect(field('state')?.textContent).toBe('analysing…')
    expect(field('problems')).toBeNull()
    expect(document.body.textContent).not.toContain('no problems')

    // 2. `analysed` with no items: now the verdict is allowed.
    release(jsonResponse(analysed([])))
    await waitFor(() => expect(useDiagnosticsStore.getState().analysing).toBe(false))
    await settleBar()
    expect(field('state')).toBeNull()
    expect(field('problems')?.textContent).toBe('no problems')

    // 3. `no_server`: no counts, and the bar still never reads as clean.
    stopDiagnosticsRefresh()
    useDiagnosticsStore.getState().clear()
    useEditorStore.setState({ open: [fileRecord('README.md')], active: 'README.md' })
    stubAnswer(
      {
        status: 'no_server',
        server: null,
        reason: 'no active language server handles .md',
        action: 'diagnostics',
        result: null,
      },
      { status: 'no_server', server: null, reason: 'no active language server handles .md' },
    )
    startDiagnosticsRefresh()
    await settleBar()
    expect(useDiagnosticsStore.getState().status).toBe('no_server')
    expect(field('problems')).toBeNull()
    expect(document.body.textContent).not.toContain('no problems')
    stopDiagnosticsRefresh()
  })

  // With a request in flight the State field reads `analysing…` and the Problems field
  // says nothing at all.
  it('reads `analysing…` and no counts while an answer is awaited', async () => {
    const { release } = gateAnswer()
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    expect(field('state')?.textContent).toBe('analysing…')
    expect(field('problems')).toBeNull()

    release(jsonResponse(analysed([])))
    // The answer's own `res.json()` is one more microtask than the helpers above
    // flush, so the verdict is awaited here rather than raced.
    await waitFor(() => expect(useDiagnosticsStore.getState().analysing).toBe(false))
    await settleBar()
    // And it disappears the moment there is a verdict.
    expect(field('state')).toBeNull()
    expect(field('problems')?.textContent).toBe('no problems')

    stopDiagnosticsRefresh()
  })

  // While an answer is awaited **or dropped** the bar reads `analysing…`. A dropped
  // answer leaves the held verdict on screen — the only answer that can be stale is
  // older than it — so the count stays and the state word appears beside it, which is
  // the honest reading of an analysis describing text that is no longer there.
  it('reads `analysing…` beside the held counts when an answer was dropped as stale', async () => {
    let version = 7
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      if (String(url).split('?')[0] !== '/api/lsp/query') {
        return Promise.resolve(
          jsonResponse({ path: '', workspace: '/w', entries: [], truncated: false }),
        )
      }
      const action = (JSON.parse(String((init as RequestInit).body)) as { action: string }).action
      if (action === 'status') {
        return Promise.resolve(
          jsonResponse({
            status: 'ok',
            server: 'pyright',
            reason: null,
            action: 'status',
            result: null,
          }),
        )
      }
      return Promise.resolve(jsonResponse(analysed([item('error')], version)))
    })
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()
    expect(field('problems')?.textContent).toContain('1 error')
    expect(field('state')).toBeNull()

    // A strictly older version lands: dropped, not painted, and the bar keeps saying it
    // does not know yet.
    version = 5
    await useDiagnosticsStore.getState().recheck()
    await settleBar()
    expect(useDiagnosticsStore.getState().items).toHaveLength(1)
    expect(field('state')?.textContent).toBe('analysing…')

    stopDiagnosticsRefresh()
  })

  // No server, so the Server field carries the reason, no counts appear, and the bar
  // never reads as clean.
  it('shows no counts for a file no server claims, and never reads as clean', async () => {
    stubAnswer(
      {
        status: 'no_server',
        server: null,
        reason: 'no active language server handles .md',
        action: 'diagnostics',
        result: null,
      },
      { status: 'no_server', server: null, reason: 'no active language server handles .md' },
    )
    startDiagnosticsRefresh()
    openActive('README.md')
    mountBar()
    await settleBar()

    expect(field('problems')).toBeNull()
    expect(field('state')).toBeNull()
    expect(document.body.textContent).not.toContain('no problems')
    expect(field('server')?.textContent).toContain('no active language server')

    stopDiagnosticsRefresh()
  })

  // A hint has a count and no squiggle, and both halves come from the same rule.
  it('counts a hint-only buffer and underlines none of it', async () => {
    stubAnswer(analysed([item('hint'), item('info', 1)]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    const problems = field('problems')
    expect(problems).not.toBeNull()
    expect(problems?.textContent).toContain('2 hints/info')
    expect(field('errors')).toBeNull()
    expect(field('warnings')).toBeNull()

    stopDiagnosticsRefresh()
  })

  // "It describes the buffer on screen": switching buffers changes every field in the
  // same frame, and no field ever shows the previous buffer's numbers.
  it('changes every field on a buffer switch and never leaves the old numbers', async () => {
    let answerFor = 'src/app.py'
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      if (String(url).split('?')[0] !== '/api/lsp/query') {
        return Promise.resolve(
          jsonResponse({ path: '', workspace: '/w', entries: [], truncated: false }),
        )
      }
      const action = (JSON.parse(String((init as RequestInit).body)) as { action: string }).action
      if (action === 'status') {
        return Promise.resolve(
          jsonResponse({
            status: 'ok',
            server: 'pyright',
            reason: null,
            action: 'status',
            result: null,
          }),
        )
      }
      return Promise.resolve(
        jsonResponse(
          answerFor === 'src/app.py'
            ? analysed([item('error'), item('warning', 1)])
            : analysed([], 2),
        ),
      )
    })
    startDiagnosticsRefresh()
    useEditorStore.setState({
      open: [fileRecord('src/app.py'), fileRecord('src/clean.py')],
      active: 'src/app.py',
    })
    mountBar()
    await settleBar()
    expect(field('problems')?.textContent).toContain('1 error')

    answerFor = 'src/clean.py'
    useEditorStore.setState({ active: 'src/clean.py' })
    await settleBar()

    const problems = field('problems')
    expect(problems).not.toBeNull()
    expect(problems?.textContent).toBe('no problems')
    expect(problems?.textContent).not.toContain('error')

    stopDiagnosticsRefresh()
  })

  // A diff tab, a preview tab and the empty pane have no buffer and no server: neither
  // field appears.
  it('shows neither field for a diff tab, a preview tab or an empty pane', async () => {
    stubAnswer(analysed([item('error')]))
    startDiagnosticsRefresh()
    mountBar()
    await settleBar()
    expect(field('problems')).toBeNull()
    expect(field('state')).toBeNull()

    useEditorStore.setState({
      open: [fileRecord('src/app.py', 'diff')],
      active: 'diff:src/app.py',
    })
    await settleBar()
    expect(field('problems')).toBeNull()

    useEditorStore.setState({
      open: [fileRecord('docs/a.md', 'preview')],
      active: 'preview:docs/a.md',
    })
    await settleBar()
    expect(field('problems')).toBeNull()
    expect(field('state')).toBeNull()

    stopDiagnosticsRefresh()
  })

  // Neither field is a control, and the count is text.
  it('renders both fields as text, never as a control', async () => {
    stubAnswer(analysed([item('error')]))
    startDiagnosticsRefresh()
    openActive('src/app.py')
    mountBar()
    await settleBar()

    expect(field('problems')?.tagName).toBe('SPAN')
    // Still exactly the one button — the re-check.
    expect(document.querySelectorAll('[data-testid="editor-status-bar"] button')).toHaveLength(1)

    stopDiagnosticsRefresh()
  })
})

// The context fields at the strip's right edge: what the buffer on screen *is* —
// caret, indentation, line ending, file kind. They come from the facts store (the
// surface that owns the Monaco instance is the only thing that can answer) so every
// case here is a state put in place by a report and read back off the rendered strip.
// Encoding is deliberately absent: the bundled editor has no text-encoding concept, so
// there is nothing honest to show.
describe('the context fields', () => {
  function reported(overrides: Record<string, string | null> = {}) {
    useEditorFactsStore.getState().reportFile({
      path: 'src/app.py',
      cursor: 'Ln 32, Col 23',
      indentation: 'Spaces: 2',
      eol: 'LF',
      language: 'JSON',
      ...overrides,
    })
  }

  beforeEach(() => {
    useEditorFactsStore.getState().clearEditorFacts()
  })

  it('shows the four facts in reading order, at the right edge', async () => {
    reported()
    mountBar()
    await settleBar()

    const group = document.querySelector('[data-testid="editor-status-facts"]')
    expect(group).not.toBeNull()
    const fields = [...(group?.querySelectorAll('[data-field]') ?? [])]
    expect(fields.map((entry) => entry.getAttribute('data-field'))).toEqual([
      'cursor',
      'indentation',
      'eol',
      'language',
    ])
    expect(fields.map((entry) => entry.textContent)).toEqual([
      'Ln 32, Col 23',
      'Spaces: 2',
      'LF',
      'JSON',
    ])
    // Text, never a control: the group adds no button and no input.
    expect(group?.querySelectorAll('button')).toHaveLength(0)
    expect(group?.querySelectorAll('input')).toHaveLength(0)
  })

  // The strip's one control stays the re-check: the facts are the spare slot made
  // real, not a second affordance.
  it('adds no control to the strip', async () => {
    reported()
    mountBar()
    await settleBar()
    expect(document.querySelectorAll('[data-testid="editor-status-bar"] button')).toHaveLength(1)
  })

  // No code surface on screen means no facts — never the previous buffer's numbers
  // under no buffer at all.
  it('is absent entirely while no code surface is on screen', async () => {
    mountBar()
    await settleBar()
    expect(document.querySelector('[data-testid="editor-status-facts"]')).toBeNull()
  })

  it('is absent once the surface goes away', async () => {
    reported()
    mountBar()
    await settleBar()
    expect(document.querySelector('[data-testid="editor-status-facts"]')).not.toBeNull()

    act(() => useEditorFactsStore.getState().clearEditorFacts())
    await settleBar()
    expect(document.querySelector('[data-testid="editor-status-facts"]')).toBeNull()
  })

  // A fact the surface could not answer is dropped from the group rather than rendered
  // as a gap or as a plausible lie.
  it('drops a fact that was not answered, and keeps the rest', async () => {
    reported({ cursor: null, indentation: null })
    mountBar()
    await settleBar()

    const keys = [
      ...(document.querySelectorAll('[data-testid="editor-status-facts"] [data-field]') ?? []),
    ].map((entry) => entry.getAttribute('data-field'))
    expect(keys).toEqual(['eol', 'language'])
  })

  // The caret moves per keystroke, so the group must not be announced: the strip is a
  // polite live region and "Ln 12, Col 3" after each character would bury the verdicts
  // it exists to speak.
  it('is not announced as a live region', async () => {
    reported()
    mountBar()
    await settleBar()
    expect(
      document.querySelector('[data-testid="editor-status-facts"]')?.getAttribute('aria-live'),
    ).toBe('off')
  })

  // The geometry is asserted on the element the theme is written onto: jsdom lays
  // nothing out, but the properties that decide it are easy to undo by accident.
  it('is pushed to the right edge by its own style, in its own namespace', async () => {
    reported()
    mountBar()
    await settleBar()

    const group = styles('editor-status-facts')
    expect(group.marginLeft).toBe('auto')
    expect(group.display).toBe('flex')
    expect(group.flex).toBe('0 0 auto')
    // Muted by role: context, quieter than the verdicts beside it.
    expect(styles('editor-status-fact-cursor').color).toBe(styles('editor-status-server').color)
  })
})

// The bar is the shell's last row, not one of its panes: it sits under the tree as
// well as under the code pane and the terminal, which is what makes it read as the
// screen's status rather than as another panel the user can resize away.
describe('the shell mounts it', () => {
  it('as its last child, below tree, pane and terminal', () => {
    render(
      <Providers>
        <EditorView />
      </Providers>,
    )

    const shell = document.querySelector('[data-testid="editor-view"]')
    expect(shell).not.toBeNull()
    const children = [...(shell?.children ?? [])]
    const last = children.at(-1)
    expect(last?.getAttribute('data-testid')).toBe('editor-status-bar')
    // And the bar is not one of the panes: the code row and the terminal's row come
    // before it.
    const codeRow = document.querySelector('[data-testid="editor-code-row"]')
    const terminalSlot = document.querySelector('[data-testid="editor-terminal-slot"]')
    expect(codeRow && terminalSlot).toBeTruthy()
    expect(children.indexOf(codeRow as Element)).toBeLessThan(children.indexOf(last as Element))
    expect(children.indexOf(terminalSlot as Element)).toBeLessThan(
      children.indexOf(last as Element),
    )
    // The row above takes the room the bar asks for: it is the `1 1 auto` flex, and the
    // bar is `0 0 auto`, so no pane is ever squeezed below its own floor by the strip.
    expect(getComputedStyle(codeRow as Element).flex).toBe('1 1 auto')
    expect(getComputedStyle(last as Element).flex).toBe('0 0 auto')
  })
})
