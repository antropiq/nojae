import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { queryClient } from '../src/app/query-client'

// Layer 1 (jsdom): the third record kind in the tab strip — a rendered markdown
// preview. What is asserted is the *contract*, not the pixels (the branch itself
// is e2e's, since mounting EditorArea in jsdom would mean mounting Monaco):
//
//   * a preview is a **view**, shaped like a diff: its own `preview:` key beside
//     the file's own buffer, no `dirty`/`baseline`/`conflict`, not savable, not
//     probed, closed on the gesture that asked for it;
//   * it is a **snapshot** (D2): rendered once from the read that opened it, and
//     re-clicking Preview re-reads it rather than appending a second tab;
//   * every path-moving flow (rename, delete, a workspace switch) re-keys or
//     closes it, so no tab is left pointing at a path that is gone.

const store = () => useEditorStore.getState()

// The freshness probe's own request, counted separately from the reads this file
// also stubs, so "a preview is never probed" is asserted on the right call.
function statCalls(): unknown[][] {
  const mock = globalThis.fetch as unknown as { mock?: { calls: unknown[][] } }
  return (mock.mock?.calls ?? []).filter(([url]) => String(url).split('?')[0] === '/api/fs/stat')
}

function fetchUrlOfLastStat(): string {
  const calls = statCalls()
  return calls.length ? String(calls[calls.length - 1]?.[0]) : ''
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

const DOC = {
  path: 'docs/a.md',
  text: '# Heading\n\nbody\n',
  language: 'markdown',
  size: 16,
  mtime: 1000,
  binary: false,
  truncated: false,
  encoding: 'utf-8',
}

function stubFile(body: unknown, ok = true, status = 200) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => Promise.resolve(jsonResponse(body, ok, status)))
}

function fileBodies(bodies: unknown[]) {
  const fetchMock = vi.spyOn(globalThis, 'fetch')
  let i = 0
  fetchMock.mockImplementation(() => {
    const body = bodies[i] ?? bodies[bodies.length - 1]
    i += 1
    return Promise.resolve(jsonResponse(body))
  })
  return fetchMock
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

describe('a preview tab in the same strip', () => {
  it('opens one record, keyed apart from the file and its diff', async () => {
    stubFile(DOC)
    const record = await store().openPreview('docs/a.md')
    expect(record?.kind).toBe('preview')
    expect(record?.key).toBe('preview:docs/a.md')
    expect(record?.path).toBe('docs/a.md')
    expect(record?.name).toBe('a.md (preview)')
    // Rendered once, through the app's one renderer.
    expect(record?.html).toContain('<h1')
    expect(store().active).toBe('preview:docs/a.md')
    expect(store().open).toHaveLength(1)
  })

  it('is a view: no buffer fields, and not savable', async () => {
    stubFile(DOC)
    const record = await store().openPreview('docs/a.md')
    for (const field of ['dirty', 'baseline', 'conflict', 'saving', 'stale', 'deleted']) {
      expect((record as unknown as Record<string, unknown>)[field]).toBeUndefined()
    }
    const result = await store().saveFile(store().previewKeyFor('docs/a.md'))
    expect(result).toEqual({ ok: false, reason: 'not-savable' })
    expect(store().open.filter((item) => item.kind === 'file' && item.dirty)).toHaveLength(0)
  })

  it('re-clicking Preview re-reads and re-renders the same tab', async () => {
    const fetchMock = fileBodies([DOC, { ...DOC, text: '# Heading\n\nbody\n\nmore\n', size: 22 }])
    const first = await store().openPreview('docs/a.md')
    await store().openFile('docs/a.md') // a different tab about the same path
    const second = await store().openPreview('docs/a.md')

    // Focus *and* refresh: one record about that path, and it read the file again.
    expect(store().open).toHaveLength(2)
    expect(store().open.map((item) => item.key)).toEqual(['preview:docs/a.md', 'docs/a.md'])
    expect(store().active).toBe('preview:docs/a.md')
    expect(store().previewRecordFor('docs/a.md')).not.toBeNull()
    expect(fetchMock.mock.calls).toHaveLength(3)
    const live = store().previewRecordFor('docs/a.md')
    expect(live).toBe(second)
    expect(live?.text).toContain('more')
    expect(live?.html).toContain('<p>body</p>')
    expect(first?.key).toBe('preview:docs/a.md')
  })

  it('keeps the buffer and the preview of one path as two separate tabs', async () => {
    fileBodies([DOC, DOC])
    await store().openFile('docs/a.md')
    await store().openPreview('docs/a.md')
    expect(store().open.map((item) => item.key)).toEqual(['docs/a.md', 'preview:docs/a.md'])
    expect(store().recordFor('docs/a.md')?.kind).toBe('file')
    expect(store().previewRecordFor('docs/a.md')?.kind).toBe('preview')
  })

  it('closes on the spot even while the file buffer of it is dirty', async () => {
    stubFile(DOC)
    await store().openFile('docs/a.md')
    store().updateText('docs/a.md', 'edited, not saved')
    expect(store().recordFor('docs/a.md')?.dirty).toBe(true)

    const preview = await store().openPreview('docs/a.md')
    const result = store().requestCloseTab(preview?.key ?? '')
    expect(result).toEqual({ closed: true })
    expect(store().closePrompt).toBeNull()
    // The dirty buffer the preview says nothing about is still there.
    expect(store().open.map((item) => item.key)).toEqual(['docs/a.md'])
    expect(store().recordFor('docs/a.md')?.dirty).toBe(true)
  })

  it('closing a preview dismisses no notices about the path (it is not a buffer)', async () => {
    stubFile(DOC)
    const preview = await store().openPreview('docs/a.md')
    useNoticesStore.getState().notice('error', 'Could not save docs/a.md: refused', 'docs/a.md')
    store().closeTab(preview?.key ?? '')
    expect(useNoticesStore.getState().notices).toHaveLength(1)
  })

  it('says so for a binary body rather than rendering a tab', async () => {
    // A binary answer carries no `text` at all — the shape the schema describes, and
    // the reason the pane can label the file instead of rendering garbage.
    stubFile({
      path: 'docs/a.md',
      binary: true,
      size: 2200,
      mtime: 1000,
      language: 'markdown',
      truncated: false,
      encoding: 'utf-8',
    })
    const record = await store().openPreview('docs/a.md')
    expect(record).toBeNull()
    expect(store().open).toHaveLength(0)
    expect(store().message?.tone).toBe('info')
    expect(store().message?.text).toContain('binary file, 2.1 kB')
  })

  it('echoes the server sentence for a refused or oversized read', async () => {
    stubFile({ detail: 'Path is read-only by workspace policy: docs/a.md' }, false, 422)
    expect(await store().openPreview('docs/a.md')).toBeNull()
    expect(store().open).toHaveLength(0)
    expect(store().message).toMatchObject({ tone: 'error', path: 'docs/a.md' })
    expect(store().message?.text).toContain('read-only by workspace policy')

    store().clearMessage()
    stubFile({ detail: 'File is too large to open: 12.0 MB' }, false, 413)
    await store().openPreview('docs/a.md')
    expect(store().message?.text).toContain('too large to open')
  })

  it('carries the truncation answer onto the record', async () => {
    stubFile({ ...DOC, truncated: true, truncatedAt: 4096 })
    const record = await store().openPreview('docs/a.md')
    expect(record?.truncated).toBe(true)
    expect(record?.truncatedAt).toBe(4096)
  })

  it('does not change by itself: no request and no record mutation after the snapshot', async () => {
    // The preview is a snapshot: after the read that opened it, nothing may ask
    // the server anything (no watcher, no polling, no image re-fetch), and the
    // record on screen stays the one the snapshot produced. Asserted on the
    // call log, not on timing.
    const fetchMock = stubFile(DOC)
    const opened = await store().openPreview('docs/a.md')
    expect(opened?.kind).toBe('preview')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await store().probeOpenFiles()
    // An open preview asks for nothing and changes nothing.
    const stillOpen = store().previewRecordFor('docs/a.md')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(stillOpen).toBe(opened)
    expect(stillOpen?.html).toBe(opened?.html)
  })

  it('is not a buffer the freshness probe asks about', async () => {
    // Every other gate open, so the *records* are the only thing that can make this
    // probe worth a request.
    useSessionStore.getState().setActiveView('editor')
    useChatStore.setState({ phase: 'idle' })
    stubFile(DOC)
    await store().openPreview('docs/a.md')
    await store().probeOpenFiles()
    expect(statCalls()).toHaveLength(0)

    // The same probe with a file record does ask — so the zero above is the record
    // kind, not the harness.
    await store().openFile('docs/a.md')
    await store().probeOpenFiles()
    expect(statCalls()).toHaveLength(1)
    expect(fetchUrlOfLastStat()).toContain('docs%2Fa.md')
    useSessionStore.getState().setActiveView('workbench')
  })

  it('re-keys and re-names on rename — the tab follows the moved file', async () => {
    stubFile(DOC)
    await store().openPreview('docs/a.md')
    const moved = store().repointPath('docs/a.md', 'docs/b.md')
    expect(moved).toBe(1)
    const record = store().open[0]
    expect(record?.key).toBe('preview:docs/b.md')
    expect(record?.path).toBe('docs/b.md')
    expect(record?.name).toBe('b.md (preview)')
    expect(record?.kind).toBe('preview')
    // The pane still shows it, and it is still findable by its new path.
    expect(store().active).toBe('preview:docs/b.md')
    expect(store().previewRecordFor('docs/b.md')).toBe(record ?? null)
    expect(store().previewRecordFor('docs/a.md')).toBeNull()
  })

  it('a rename of an ancestor folder re-keys the preview too', async () => {
    stubFile(DOC)
    await store().openPreview('docs/a.md')
    store().repointPath('docs', 'notes')
    expect(store().open[0]?.key).toBe('preview:notes/a.md')
    expect(store().active).toBe('preview:notes/a.md')
  })

  it('a delete under the path closes it, without inflating the dirty count', async () => {
    stubFile(DOC)
    await store().openFile('docs/a.md')
    store().updateText('docs/a.md', 'edited')
    await store().openPreview('docs/a.md')

    store().requestDelete({ path: 'docs', name: 'docs', dir: true })
    // The warning counts buffers, never the rendered view beside them.
    expect(store().deletePrompt).toMatchObject({
      paths: [{ path: 'docs', dir: true }],
      dirtyBuffers: 1,
    })
    store().cancelDelete()

    // The tree asks the *file*'s Close; a preview is not a buffer, so the promise it
    // makes is about the buffer only (and the preview keeps its own ×). The dirty
    // buffer answers with its own prompt — the preview does not.
    store().closeFile('docs/a.md')
    expect(store().closePrompt).toMatchObject({ key: 'docs/a.md' })
    store().discardClose()
    expect(store().open.map((item) => item.key)).toEqual(['preview:docs/a.md'])

    // A trashed path closes every record under it, preview included.
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      init?.method === 'DELETE'
        ? Promise.resolve(
            jsonResponse({ path: 'docs', dir: true, entries: 2, trashedTo: '.nojae/trash/x/docs' }),
          )
        : Promise.resolve(
            jsonResponse({ path: '', workspace: '/w', entries: [], truncated: false }),
          ),
    )
    await store().trashPath('docs')
    expect(store().open).toHaveLength(0)
    expect(store().active).toBeNull()
  })

  it('a workspace switch closes it with every other tab', async () => {
    stubFile(DOC)
    await store().openPreview('docs/a.md')
    await store().openFile('docs/a.md')
    store().forgetWorkspaceBuffers({ workspace: '/other' })
    expect(store().open).toHaveLength(0)
    expect(store().active).toBeNull()
  })

  it('Compare still opens a diff with a preview active', async () => {
    fileBodies([DOC, DOC])
    const buffer = await store().openPreview('docs/a.md')
    await store().openFile('docs/a.md')
    // Compare needs a *conflicted buffer*; the preview beside it has no conflict field
    // at all, and Compare must not be blocked by one being the active tab.
    expect((buffer as unknown as Record<string, unknown>).conflict).toBeUndefined()
    expect(store().active).toBe('docs/a.md')
    useEditorStore.setState((state) => ({
      open: state.open.map((item) =>
        item.key === 'docs/a.md' && item.kind === 'file'
          ? {
              ...item,
              conflict: 'stale' as const,
              conflictAt: 1,
              conflictDetail: { diskMtime: 2000, bufferMtime: 1000 },
            }
          : item,
      ),
    }))
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(jsonResponse({ ...DOC, text: 'disk copy\n' })),
    )
    const diff = await store().openConflictedDiff('docs/a.md')
    expect(diff?.kind).toBe('diff')
    expect(store().open.map((item) => item.key)).toEqual([
      'preview:docs/a.md',
      'docs/a.md',
      'diff:docs/a.md',
    ])
    expect(store().active).toBe('diff:docs/a.md')
  })
})
