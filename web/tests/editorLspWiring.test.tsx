import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { createElement, forwardRef, useImperativeHandle } from 'react'

// The reveal spy and the props the pane hands the surface live at module scope so the
// stub below can record them: a real Monaco cannot mount in jsdom, so the surface is
// replaced by the same imperative shape the real one exposes, and that seam is exactly
// what this file is about.
const revealSpy = vi.hoisted(() => vi.fn())
const surfaceProps = vi.hoisted(() => ({
  path: '',
  onDefinition: undefined as
    ((target: { path: string; lineNumber: number; column: number }) => void) | undefined,
}))

vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: forwardRef(function MonacoEditorStub(props: Record<string, unknown>, ref) {
    surfaceProps.path = String(props.path ?? '')
    surfaceProps.onDefinition = props.onDefinition as typeof surfaceProps.onDefinition
    useImperativeHandle(ref, () => ({
      setMarkers: () => {},
      revealPosition: revealSpy,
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
import { stopDiagnosticsRefresh } from '../src/store/diagnostics'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The EditorArea half of the language-server feature.
//
// What is asserted is the pane's wiring only:
//
//   * the active buffer's path reaches the surface (without it no provider can say
//     which file a Ctrl+click is about);
//   * a definition target in another file opens that buffer and then reveals the
//     position through the surface's existing queue; a target in the same file
//     reveals directly; a refused open reveals nothing.
//
// The slot's own rules (one request per gesture, the `starting` retry, the quiet
// answer) are `useEditorLsp.test.ts`'s; the providers' are
// `monacoEditorLsp.test.tsx`'s; the server's are tests/test_lsp_editor.py's.
// ---------------------------------------------------------------------------

function fileRecord(path: string, text: string): FileRecord {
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

function jsonResponse(body: unknown, ok = true, status = 200): Promise<Response> {
  return Promise.resolve({ ok, status, json: async () => body } as Response)
}

// The routes this pane touches: the language-server query, a buffer read, and the
// tree's listing (the active-tab watcher reveals the row). Anything else answers empty.
function stubRoutes({
  fileAnswer,
}: { fileAnswer?: (path: string) => Promise<Response> } = {}): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const key = String(url)
    const route = key.split('?')[0] ?? ''
    if (route === '/api/fs/file') {
      const path = new URL(key, 'http://localhost').searchParams.get('path') ?? ''
      if (fileAnswer) return fileAnswer(path)
      return jsonResponse({
        path,
        text: 'x = 1\n',
        mtime: 1000,
        language: 'python',
        size: 6,
        binary: false,
        truncated: false,
        encoding: 'utf-8',
      })
    }
    return jsonResponse({ path: '', workspace: '/w/demo', entries: [], truncated: false })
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

/** The gesture as the surface delivers it: a definition answer naming a target, handed
 * to the pane that owns opening buffers. The pane's handler is async, so the promise it
 * returns is what is awaited — the open has to have landed before the assertions. */
async function gesture(target: { path: string; lineNumber: number; column: number }) {
  await act(async () => {
    await (surfaceProps.onDefinition as unknown as (t: unknown) => Promise<void>)(target)
  })
  await flush()
}

function fileReads(): number {
  const calls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
  return calls.filter(([url]) => String(url).split('?')[0] === '/api/fs/file').length
}

beforeEach(() => {
  revealSpy.mockClear()
  surfaceProps.path = ''
  surfaceProps.onDefinition = undefined
  stopDiagnosticsRefresh()
  useWorkspaceStore.setState({ workspace: '/w/demo', booted: true })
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

describe('the surface is told which buffer it shows', () => {
  it('passes the active buffer’s path to the mount', async () => {
    stubRoutes()
    const view = await mountPane([fileRecord('src/app.py', 'x = 1\n')], 'src/app.py')

    expect(surfaceProps.path).toBe('src/app.py')
    view.unmount()
  })

  it('moves the path with the active buffer', async () => {
    stubRoutes()
    const view = await mountPane(
      [fileRecord('src/app.py', 'x = 1\n'), fileRecord('src/other.py', 'y = 2\n')],
      'src/app.py',
    )

    act(() => useEditorStore.setState({ active: 'src/other.py' }))
    await flush()

    expect(surfaceProps.path).toBe('src/other.py')
    view.unmount()
  })
})

describe('a definition target in another file', () => {
  it('opens that buffer and then reveals the position', async () => {
    stubRoutes()
    const view = await mountPane([fileRecord('src/app.py', 'x = 1\n')], 'src/app.py')

    await gesture({ path: 'src/other.py', lineNumber: 7, column: 3 })

    expect(useEditorStore.getState().open.map((item) => item.path)).toEqual([
      'src/app.py',
      'src/other.py',
    ])
    expect(useEditorStore.getState().active).toBe('src/other.py')
    expect(revealSpy).toHaveBeenCalledTimes(1)
    expect(revealSpy).toHaveBeenCalledWith({ path: 'src/other.py', line: 7, column: 3 })
    view.unmount()
  })

  it('reveals directly when the target is in the same file', async () => {
    stubRoutes()
    const view = await mountPane([fileRecord('src/app.py', 'x = 1\n')], 'src/app.py')
    const before = fileReads()

    await gesture({ path: 'src/app.py', lineNumber: 4, column: 2 })

    expect(fileReads()).toBe(before)
    expect(revealSpy).toHaveBeenCalledWith({ path: 'src/app.py', line: 4, column: 2 })
    view.unmount()
  })

  // A refused open (binary, over the cap, gone since) is the pane's own existing answer —
  // a message — and nothing is revealed into a buffer that is not there. (A served
  // image extension is no longer this case — it routes to the image tab, covered by
  // `editorFilesImage.test.ts` — so the fixture is a binary the server still refuses.)
  it('reveals nothing when the open is refused', async () => {
    stubRoutes({
      fileAnswer: (path) => jsonResponse({ detail: `${path} is binary` }, false, 422),
    })
    const view = await mountPane([fileRecord('src/app.py', 'x = 1\n')], 'src/app.py')

    await gesture({ path: 'assets/logo.bin', lineNumber: 1, column: 1 })

    expect(revealSpy).not.toHaveBeenCalled()
    expect(useEditorStore.getState().message?.path).toBe('assets/logo.bin')
    view.unmount()
  })
})
