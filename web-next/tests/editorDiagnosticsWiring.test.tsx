import '@testing-library/jest-dom/vitest'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { createElement, forwardRef, useImperativeHandle } from 'react'

// The marker spy lives at module scope so the stub below can hand it over through the
// surface's imperative handle: the real Monaco cannot mount in jsdom (see
// `probe-monaco.test.ts`), so the surface is replaced with the same imperative shape the
// real one exposes.
const markerSpy = vi.hoisted(() => vi.fn())

vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: forwardRef(function MonacoEditorStub(_props: unknown, ref) {
    useImperativeHandle(ref, () => ({
      setMarkers: markerSpy,
      revealPosition: () => {},
      focus: () => {},
    }))
    return createElement('div', { className: 'stub-monaco' })
  }),
}))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({
  MonacoDiffViewer: () => createElement('div', { className: 'stub-diff' }),
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorArea } from '../src/features/editor/buffers/EditorArea'
import { markersForDiagnostics } from '../src/features/editor/monaco-lsp'
import { stopDiagnosticsRefresh, useDiagnosticsStore } from '../src/store/diagnostics'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The pane's half of the wiring.
//
// Two things belong to the code pane and nowhere else, and both are asserted here:
//
//   * an answered analysis reaches the pane's **one** marker surface — the code pane's
//     exposed `setMarkers` — and no second place calls it;
//   * the four triggers are armed while the pane is on screen and disarmed with it, so
//     the store owns the timer, the subscriptions and the request while the component
//     only says when they are wanted.
// ---------------------------------------------------------------------------

const store = () => useDiagnosticsStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function wireItem(line: number, message: string) {
  return {
    range: { start: { line, character: 0 }, end: { line, character: 4 } },
    severity: 'error',
    message,
  }
}

function fileRecord(path: string, text = 'x = 1\n'): FileRecord {
  return {
    kind: 'file',
    key: path,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text,
    baseline: text,
    dirty: false,
    mtime: 1000,
    language: 'python',
    size: text.length,
    binary: false,
    truncated: false,
    truncatedAt: null,
    encoding: 'utf-8',
    stale: false,
    deleted: false,
    conflict: null,
    conflictAt: 0,
    conflictDetail: null,
    saving: false,
    reloadedAt: 0,
    savedAt: 0,
    editedAt: 0,
  }
}

function stubRoutes(answer: unknown): { mock: { calls: unknown[][] } } {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url) =>
      Promise.resolve(
        String(url).split('?')[0] === '/api/lsp/query'
          ? jsonResponse(answer)
          : jsonResponse({ path: '', workspace: '/w/demo', entries: [], truncated: false }),
      ),
    ) as unknown as { mock: { calls: unknown[][] } }
}

function diagnosticsAsks(fetchMock: { mock: { calls: unknown[][] } }): unknown[][] {
  return fetchMock.mock.calls.filter(([url, init]) => {
    if (String(url).split('?')[0] !== '/api/lsp/query') return false
    return (
      (JSON.parse(String((init as RequestInit).body)) as { action: string }).action ===
      'diagnostics'
    )
  })
}

async function mountPane(records: FileRecord[], activeKey: string) {
  useEditorStore.setState({ open: records, active: activeKey })
  const view = render(
    <Providers>
      <EditorArea />
    </Providers>,
  )
  await flush()
  return view
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve()
  })
}

beforeEach(() => {
  markerSpy.mockClear()
  stopDiagnosticsRefresh()
  store().clear()
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  useEditorStore.setState({ open: [], active: null, message: null, conflict: null, viewStates: {} })
  useTreeStore.setState({ expanded: { '': true }, focused: '', selected: null, marked: [] })
  useChatStore.setState({ phase: 'idle' })
  useSessionStore.getState().setActiveView('editor')
  queryClient.clear()
  vi.restoreAllMocks()
})

afterEach(() => {
  cleanup()
  stopDiagnosticsRefresh()
  queryClient.clear()
})

describe("the answer reaches the pane's one marker surface", () => {
  it("hands an accepted answer's markers over, built by the mapping module", async () => {
    const items = [wireItem(2, 'boom')]
    stubRoutes({
      status: 'ok',
      server: 'pyright',
      reason: null,
      action: 'diagnostics',
      result: { analysed: true, version: 1, items, suppressed: 0 },
    })

    await mountPane([fileRecord('src/app.py')], 'src/app.py')
    await flush()

    expect(markerSpy).toHaveBeenCalled()
    expect(markerSpy).toHaveBeenLastCalledWith(markersForDiagnostics(items))
  })

  it('hands over an empty set when the buffer turned out clean', async () => {
    stubRoutes({
      status: 'ok',
      server: 'pyright',
      reason: null,
      action: 'diagnostics',
      result: { analysed: true, version: 1, items: [], suppressed: 0 },
    })

    await mountPane([fileRecord('src/app.py')], 'src/app.py')
    await flush()

    expect(markerSpy).toHaveBeenLastCalledWith([])
  })

  // A diff tab and a preview tab have no live buffer to mark, and a view's records
  // must not be handed to the surface as if they were one.
  it('marks nothing for a diff tab', async () => {
    stubRoutes({
      status: 'ok',
      server: 'pyright',
      reason: null,
      action: 'diagnostics',
      result: { analysed: true, version: 1, items: [wireItem(0, 'x')], suppressed: 0 },
    })

    await mountPane(
      [
        {
          kind: 'diff',
          key: 'diff:src/app.py',
          path: 'src/app.py',
          name: 'app.py (diff)',
          original: 'a\n',
          modified: 'b\n',
          language: 'plaintext',
          status: 'modified',
          baseline: 'head',
          renamedFrom: null,
          truncated: false,
          truncatedAt: null,
        } as unknown as FileRecord,
      ],
      'diff:src/app.py',
    )
    await flush()

    expect(markerSpy).not.toHaveBeenCalled()
  })
})

describe('the pane arms the triggers and disarms them', () => {
  it('asks for the buffer already on screen once the pane mounts', async () => {
    const fetchMock = stubRoutes({
      status: 'ok',
      server: 'pyright',
      reason: null,
      action: 'diagnostics',
      result: { analysed: true, version: 1, items: [], suppressed: 0 },
    })

    const view = await mountPane([fileRecord('src/app.py')], 'src/app.py')
    await flush()

    expect(diagnosticsAsks(fetchMock)).toHaveLength(1)
    view.unmount()
  })

  it('stops asking once the pane is gone', async () => {
    const fetchMock = stubRoutes({
      status: 'ok',
      server: 'pyright',
      reason: null,
      action: 'diagnostics',
      result: { analysed: true, version: 1, items: [], suppressed: 0 },
    })

    const view = await mountPane([fileRecord('src/app.py')], 'src/app.py')
    await flush()
    view.unmount()
    const before = diagnosticsAsks(fetchMock).length

    // Nothing is armed any more: a buffer switch reaches no ask.
    useEditorStore.setState((state) => ({
      open: [...state.open, fileRecord('src/other.py')],
      active: 'src/other.py',
    }))
    await flush()

    expect(diagnosticsAsks(fetchMock)).toHaveLength(before)
  })
})
