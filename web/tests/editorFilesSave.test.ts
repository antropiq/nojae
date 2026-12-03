import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'
import { pointTabAt, routeOf, withWorkspace } from './helpers/workspace-url'

// The save half of the buffer records: the client-side part of the guarded write.
// The wire rules (deny-list, size cap, chat-stream gate) are the server's and are
// tested in tests/test_editorfs_write.py; what is tested here is the two things only
// this layer knows — that a half-read buffer must not go back, and that a 409 becomes
// a re-baselined record or a recorded conflict.
//
// The freshness half (what a `GET /api/fs/stat` answer *means* per buffer) is
// `editorWrite.test.ts`; the combinations that string two flows together are
// `editorWriteMatrix.test.ts`.

const store = () => useEditorStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function fileBody(path: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    path,
    text,
    mtime: 1000,
    size: text.length,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    language: 'python',
    ...extra,
  }
}

/** One recorded call, as the suite reads it back. */
type RecordedCall = [string, RequestInit | undefined]

function callsTo(mock: { mock: { calls: unknown[][] } }, route: string): RecordedCall[] {
  return (mock.mock.calls as RecordedCall[]).filter(([url]) => routeOf(url) === route)
}

/** The writes among them — the count that proves a 409 was an answer, not a reason to
 * send the bytes again. */
function puts(mock: { mock: { calls: unknown[][] } }): RecordedCall[] {
  return callsTo(mock, '/api/fs/file').filter(([, init]) => init?.method === 'PUT')
}

function resetState(): void {
  // The tab has a folder, so the save's URL carries the workspace field — the write
  // itself is addressed by the body's `path`.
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
  // The probe asks only for a visible pane; these suites are about a write.
  useSessionStore.getState().setActiveView('workbench')
}

async function openRecord(path = 'src/a.py', extra: Record<string, unknown> = {}) {
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
    Promise.resolve(jsonResponse(fileBody(path, 'one\n', extra))),
  )
  return store().openFile(path)
}

/** The live record for a path. A record is an immutable value here, so a test that
 * kept the one `openFile` returned would be asserting the state at open time. */
function recordFor(path: string): FileRecord | null {
  return store().recordFor(path)
}

describe('the guarded save', () => {
  beforeEach(() => {
    resetState()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('sends the buffer with the read mtime as the guard token', async () => {
    await openRecord()
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse({ path: 'src/a.py', size: 6, mtime: 2000 })),
      )
    store().updateText('src/a.py', 'changed\n')
    const result = await store().saveFile('src/a.py')

    expect(result.ok).toBe(true)
    // The first call is openFile's GET; the save is the only PUT.
    const [url, init] = puts(fetchMock)[0] ?? []
    expect(url).toBeTruthy()
    // The route, plus this tab's workspace field.
    expect(routeOf(url)).toBe('/api/fs/file')
    expect(withWorkspace('/api/fs/file', '/w/tab-workspace')).toBe(url)
    expect(JSON.parse(String(init?.body))).toEqual({
      path: 'src/a.py',
      text: 'changed\n',
      ifUnmodifiedSince: 1000,
    })
  })

  it('re-baselines on success, so the dot clears and the token moves', async () => {
    await openRecord()
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ path: 'src/a.py', size: 6, mtime: 2000 })),
    )
    store().updateText('src/a.py', 'changed\n')
    expect(recordFor('src/a.py')?.dirty).toBe(true)

    await store().saveFile('src/a.py')

    const record = recordFor('src/a.py')
    expect(record?.dirty).toBe(false)
    expect(record?.baseline).toBe('changed\n')
    // The next token is the server's answer, not the local one.
    expect(record?.mtime).toBe(2000)
    expect(record?.size).toBe(6)
  })

  it('records a 409 conflict instead of overwriting', async () => {
    await openRecord()
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          jsonResponse(
            { detail: { reason: 'stale', path: 'src/a.py', diskMtime: 1500, bufferMtime: 1000 } },
            false,
            409,
          ),
        ),
      )
    store().updateText('src/a.py', 'mine\n')
    const result = await store().saveFile('src/a.py')

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('conflict')
    // One write, and no re-send: a 409 is an answer, and a retry on a write duplicates
    // it.
    expect(puts(fetchMock)).toHaveLength(1)

    const record = recordFor('src/a.py')
    // `conflict` names what happened; both numbers ride beside it so the pane can
    // name them (the shape the freshness probe uses too).
    expect(record?.conflict).toBe('stale')
    expect(record?.conflictDetail).toEqual({ diskMtime: 1500, bufferMtime: 1000 })
    // The buffer is untouched and still dirty: nothing was lost either way, and the
    // token the disk just refused is still the one on record.
    expect(record?.text).toBe('mine\n')
    expect(record?.dirty).toBe(true)
    expect(record?.mtime).toBe(1000)
    expect(record?.saving).toBe(false)
  })

  it('a reload answers the conflict it recorded', async () => {
    await openRecord()
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse(
          {
            detail: {
              reason: 'stale',
              path: 'src/a.py',
              diskMtime: 1500,
              bufferMtime: 1000,
            },
          },
          false,
          409,
        ),
      ),
    )
    store().updateText('src/a.py', 'mine\n')
    await store().saveFile('src/a.py')
    expect(recordFor('src/a.py')?.conflict).not.toBeNull()

    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(fileBody('src/a.py', 'disk\n', { mtime: 1500, size: 5 }))),
    )
    await store().reloadFile('src/a.py')
    const record = recordFor('src/a.py')
    expect(record?.conflict).toBeNull()
    expect(record?.text).toBe('disk\n')
  })

  it('refuses a truncated buffer before any request', async () => {
    await openRecord('big.py', { truncated: true, truncatedAt: 100 })
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const result = await store().saveFile('big.py')

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('truncated')
    // openFile's fetch, and no PUT: a half file never goes back to disk.
    expect(callsTo(fetchMock, '/api/fs/file')).toHaveLength(1)
    expect(puts(fetchMock)).toHaveLength(0)
    expect(recordFor('big.py')?.dirty).toBe(false)
  })

  it('refuses a binary buffer too, even though one is never opened', async () => {
    await openRecord('blob.bin')
    // `openFile` would have returned null for a binary answer; the guard is cheap
    // enough to state anyway, and a record can only reach this state by being marked.
    useEditorStore.setState((state) => ({
      open: state.open.map((item) =>
        item.key === 'blob.bin' && item.kind === 'file' ? { ...item, binary: true } : item,
      ),
    }))
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const result = await store().saveFile('blob.bin')
    expect(result.reason).toBe('binary')
    expect(puts(fetchMock)).toHaveLength(0)
  })

  it('keeps a policy or size refusal as a message-shaped answer', async () => {
    await openRecord('mcp_connectors/x.py')
    store().updateText('mcp_connectors/x.py', 'mine\n')
    // The policy's sentence: level, mode, and the pattern that matched — shown
    // verbatim, because it names the line the user can edit.
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse(
          { detail: 'Refused by the workspace policy: "**/mcp_connectors" (read-only)' },
          false,
          422,
        ),
      ),
    )
    const result = await store().saveFile('mcp_connectors/x.py')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('refused')
    expect(result.text).toContain('workspace policy')
    // The refusal is write feedback, so it is a notice that survives the next click —
    // and the buffer keeps its work.
    expect(useNoticesStore.getState().notices[0]?.tone).toBe('error')
    expect(recordFor('mcp_connectors/x.py')?.dirty).toBe(true)
  })

  // Line endings are the editor's, never the server's: Monaco's model takes its EOL
  // from the file it was loaded with, and the save sends that text back character for
  // character. This is the client half of the CRLF round-trip the server asserts in
  // tests/test_editorfs_write.py.
  it('sends the line endings exactly as the model holds them', async () => {
    await openRecord('settings.ini')
    store().updateText('settings.ini', 'a = 1\r\nb = 2\r\n')
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse({ path: 'settings.ini', size: 14, mtime: 2000 })),
      )
    await store().saveFile('settings.ini')

    const body = JSON.parse(String(puts(fetchMock)[0]?.[1]?.body)) as { text: string }
    expect(body.text).toBe('a = 1\r\nb = 2\r\n')
  })

  it('says so when the API cannot be reached at all', async () => {
    await openRecord()
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.reject(new Error('boom')))
    const result = await store().saveFile('src/a.py')
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('network')
    // One attempt: a write is never re-sent, whatever the failure was.
    expect(puts(fetchMock)).toHaveLength(1)
  })

  it('has nothing to save for a path that is not open, or for a diff tab', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const missing = await store().saveFile('gone.py')
    expect(missing.ok).toBe(false)
    // One reason for both shapes of "not a buffer": a diff tab has two texts and no
    // buffer to write, and it must not be savable by accident.
    expect(missing.reason).toBe('not-savable')

    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse({
          path: 'a.js',
          language: 'javascript',
          status: 'modified',
          baseline: 'head',
          repoRoot: '/w/tab-workspace',
          atToplevel: true,
          binary: false,
          truncated: false,
          original: 'one\n',
          modified: 'two\n',
        }),
      ),
    )
    await store().openDiff('a.js')
    expect((await store().saveFile('diff:a.js')).reason).toBe('not-savable')
    expect(puts(fetchMock)).toHaveLength(0)
  })
})
