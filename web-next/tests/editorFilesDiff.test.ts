import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { pointTabAt, routeOf } from './helpers/workspace-url'

// The diff tab: two texts for one path, in the same strip as that path's buffer.
//
// What is asserted here is the *contract* the components rely on, and the sentence the
// old suite used to state it is still the one worth keeping: **a diff of a file and
// that file's own buffer are two tabs about one path, and "marked" and "diffable" are
// two different questions.** The first is why every lookup is keyed by `key` and why
// `recordFor` must never answer with a diff; the second is why the tree's *View diff…*
// item is driven by the server's `comparable` flag rather than by the row's marker.
//
// The second describe of the original file — what the tree asks per row about git —
// lives in `editorGitBadges.test.tsx` (FE-33), where the marks and the *View diff…*
// affordance are drawn; it is not repeated here.

const store = () => useEditorStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function diffBody(
  path: string,
  original: string,
  modified: string,
  extra: Record<string, unknown> = {},
) {
  return {
    path,
    language: 'javascript',
    status: 'modified',
    baseline: 'head',
    repoRoot: '/w/tab-workspace',
    atToplevel: true,
    binary: false,
    truncated: false,
    original,
    modified,
    ...extra,
  }
}

function fileBody(path: string, extra: Record<string, unknown> = {}) {
  return {
    path,
    text: 'one\n',
    language: 'javascript',
    size: 4,
    mtime: 1000,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    ...extra,
  }
}

function resetState(): void {
  pointTabAt('/w/tab-workspace')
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
  useSessionStore.getState().setActiveView('editor')
  useWorkspaceStore.setState({ booted: true })
}

beforeEach(() => {
  resetState()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('a diff tab in the same strip', () => {
  it('opens a diff as its own record, keyed apart from the file', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(diffBody('a.js', 'one\n', 'two\n'))),
    )
    const record = await store().openDiff('a.js')
    expect(record?.kind).toBe('diff')
    expect(record?.key).toBe('diff:a.js')
    expect(record?.path).toBe('a.js')
    expect(record?.name).toBe('a.js (diff)')
    // The two sides are the server's answer, never a local guess.
    expect(record?.original).toBe('one\n')
    expect(record?.modified).toBe('two\n')
    expect(store().active).toBe('diff:a.js')
    expect(store().open).toHaveLength(1)
  })

  it('keeps a file buffer and its diff open as two tabs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockImplementationOnce(() => Promise.resolve(jsonResponse(fileBody('a.js'))))
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(diffBody('a.js', 'one\n', 'two\n'))),
    )
    await store().openFile('a.js')
    await store().openDiff('a.js')
    expect(store().open.map((item) => item.key)).toEqual(['a.js', 'diff:a.js'])
    // Closing one leaves the other, and the *file* lookup still finds only the file —
    // the tree's "Close" item must not be satisfied by a diff tab.
    expect(store().recordFor('a.js')?.kind).toBe('file')
    expect(store().diffRecordFor('a.js')?.kind).toBe('diff')
  })

  it('focuses an open diff instead of fetching it twice', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(diffBody('a.js', '', ''))))
    await store().openDiff('a.js')
    store().focusFile('a.js')
    await store().openDiff('a.js')
    expect(callsTo(fetchMock, '/api/fs/diff')).toBe(1)
    expect(store().active).toBe('diff:a.js')
  })

  it('closes a diff tab and focuses its neighbour', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockImplementationOnce(() => Promise.resolve(jsonResponse(fileBody('a.js'))))
    fetchMock.mockImplementationOnce(() => Promise.resolve(jsonResponse(fileBody('b.js'))))
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(diffBody('b.js', 'one\n', 'two\n'))),
    )
    await store().openFile('a.js')
    await store().openFile('b.js')
    await store().openDiff('b.js')
    expect(store().active).toBe('diff:b.js')
    store().closeTab('diff:b.js')
    expect(store().active).toBe('b.js')
    expect(store().open).toHaveLength(2)
    store().closeFile('b.js')
    expect(store().open.map((item) => item.key)).toEqual(['a.js'])
  })

  it('shows an absent path as a message, without a tab', async () => {
    // A hidden path answers a *look* with 404, not with the refusal it used to answer.
    // Either way the pane shows the server's sentence and opens nothing — what matters
    // here is that no half-loaded diff tab appears.
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ detail: 'Path does not exist: .env' }, false, 404)),
    )
    const record = await store().openDiff('.env')
    expect(record).toBeNull()
    expect(store().open).toHaveLength(0)
    expect(store().message?.tone).toBe('error')
    expect(store().message?.text).toContain('does not exist')
    expect(store().message?.path).toBe('.env')
  })

  it('says so for a binary file rather than rendering two blobs', async () => {
    // The binary answer carries no sides at all — the shape the schema describes, and
    // the reason the pane can name the file instead of drawing two opaque texts.
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          path: 'x.bin',
          language: 'plaintext',
          status: 'modified',
          baseline: 'head',
          repoRoot: '/w/tab-workspace',
          atToplevel: true,
          binary: true,
          truncated: false,
        }),
      ),
    )
    const record = await store().openDiff('x.bin')
    expect(record).toBeNull()
    expect(store().open).toHaveLength(0)
    expect(store().message?.tone).toBe('info')
    expect(store().message?.text).toContain('no diff to show')
  })
})

function callsTo(mock: { mock: { calls: unknown[][] } }, route: string): number {
  return mock.mock.calls.filter(([url]) => routeOf(url) === route).length
}
