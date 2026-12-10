import { beforeEach, describe, expect, it, vi } from 'vitest'

import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { FRESHNESS_POLL_MS, useEditorStore, type FileRecord } from '../src/store/editor'
import { useChatStore } from '../src/store/chat'
import { useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The freshness half of the buffer records: what a `GET /api/fs/stat` answer
// *means* for an open buffer. The route's own rules (the gate, `exists: false`
// vs the 422 for a denied path) are the server's and already covered in
// tests/test_editorfs.py; what is covered here is the client's decision table —
// when a buffer follows the disk silently, when it only gets a marker, and when
// the two become a conflict the user has to answer.
//
// The save half is the second describe: one entry point that every affordance
// calls, the state each answer leaves behind, and the close prompt that stands
// between a gesture and lost work. The wire rules stay the server's
// (tests/test_editorfs_write.py); these are the client's decisions.
// ---------------------------------------------------------------------------

const ROOT = '/w/tab-workspace'

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function fileBody(path: string, text: string, mtime: number, extra: Record<string, unknown> = {}) {
  return {
    path,
    text,
    mtime,
    size: text.length,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    language: 'python',
    ...extra,
  }
}

function diffBody(path: string, original: string, modified: string) {
  return {
    path,
    language: 'python',
    status: 'modified',
    baseline: 'head',
    repoRoot: ROOT,
    atToplevel: true,
    binary: false,
    truncated: false,
    original,
    modified,
  }
}

const store = () => useEditorStore.getState()

/** The one refusal line a path carries in the write-feedback stack — the shape the
 * pane's badge and the acceptance copy are both written against. */
function refusal(path: string) {
  return useNoticesStore.getState().notices.find((item) => item.tone !== 'ok' && item.path === path)
}

async function openRecord(path = 'src/a.py', mtime = 1000): Promise<FileRecord | null> {
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
    Promise.resolve(jsonResponse(fileBody(path, 'one\n', mtime))),
  )
  const record = await store().openFile(path)
  return record?.kind === 'file' ? record : null
}

// A stat stub that also answers the file read a silent reload may issue, so a test
// can assert the *whole* consequence of a probe with one mock.
function stubProbe(entries: unknown[], fileBodyAnswer: unknown | null = null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const route = String(url).split('?')[0]
    if (route === '/api/fs/stat') return Promise.resolve(jsonResponse({ paths: entries }))
    if (route === '/api/fs/file') {
      return Promise.resolve(jsonResponse(fileBodyAnswer ?? {}))
    }
    return Promise.resolve(jsonResponse({}))
  })
}

// The spy instance is shared with the `openRecord` call above it, so a count is only
// meaningful per route: what a probe costs is one stat request, plus one file read if
// (and only if) a clean buffer was told to follow the disk.
type FetchCall = [string, RequestInit | undefined]

function callsTo(mock: { mock: { calls: unknown[] } }, prefix: string): FetchCall[] {
  return (mock.mock.calls as FetchCall[]).filter(([url]) => String(url).split('?')[0] === prefix)
}

function reset() {
  // The tab has a folder, so every request below carries the workspace field — the
  // stubs match by route, which the appended field does not disturb.
  useWorkspaceStore.setState({ workspace: ROOT, booted: true })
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
  // The probe asks only for a visible pane and an idle WorkBench; tests that want a
  // request flip these, the two gate tests leave them alone.
  useSessionStore.getState().setActiveView('editor')
  useChatStore.setState({ phase: 'idle' })
}

beforeEach(() => {
  reset()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the freshness probe', () => {
  it('a matching mtime changes nothing', async () => {
    const record = await openRecord()
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 1000, size: 4, dir: false },
    ])
    await store().probeOpenFiles()

    expect(store().recordFor('src/a.py')?.stale).toBe(false)
    expect(store().recordFor('src/a.py')?.deleted).toBe(false)
    expect(store().recordFor('src/a.py')?.conflict).toBeNull()
    expect(store().conflict).toBeNull()
    // One request: the probe, and no reload of an unchanged file.
    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(1)
    expect(callsTo(fetchMock, '/api/fs/file')).toHaveLength(1) // openFile's own
    expect(record?.mtime).toBe(1000)
  })

  it('a float wobble within the epsilon is not an edit', async () => {
    await openRecord()
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 1000.004, size: 4, dir: false },
    ])
    await store().probeOpenFiles()

    expect(store().recordFor('src/a.py')?.stale).toBe(false)
    expect(store().recordFor('src/a.py')?.conflict).toBeNull()
    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(1)
    expect(callsTo(fetchMock, '/api/fs/file')).toHaveLength(1)
  })

  it('a changed mtime on a clean buffer reloads it silently', async () => {
    await openRecord()
    stubProbe(
      [{ path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false }],
      fileBody('src/a.py', 'disk\n', 2000),
    )
    await store().probeOpenFiles()

    const record = store().recordFor('src/a.py')
    expect(record?.text).toBe('disk\n')
    expect(record?.baseline).toBe('disk\n')
    expect(record?.dirty).toBe(false)
    expect(record?.stale).toBe(false)
    expect(record?.conflict).toBeNull()
    expect(store().conflict).toBeNull()
    expect(record?.mtime).toBe(2000)
  })

  it('a changed mtime on a dirty buffer marks it and keeps the text', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false },
    ])
    await store().probeOpenFiles()

    const record = store().recordFor('src/a.py')
    expect(record?.text).toBe('mine\n')
    expect(record?.dirty).toBe(true)
    expect(record?.stale).toBe(true)
    expect(record?.conflict).toBe('stale')
    expect(record?.conflictDetail?.diskMtime).toBe(2000)
    // The buffer on screen is the one the pane dialogs about.
    expect(store().conflict?.key).toBe('src/a.py')
    expect(store().conflict?.kind).toBe('stale')
    expect(store().conflict?.diskMtime).toBe(2000)
    // No reload of a dirty buffer: nothing was read back.
    expect(callsTo(fetchMock, '/api/fs/file')).toHaveLength(1) // openFile's own
  })

  it('a dirty buffer whose file is gone conflicts as deleted', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    stubProbe([{ path: 'src/a.py', exists: false, mtime: null, size: null, dir: false }])
    await store().probeOpenFiles()

    const record = store().recordFor('src/a.py')
    expect(record?.deleted).toBe(true)
    expect(record?.conflict).toBe('deleted')
    expect(record?.text).toBe('mine\n')
    expect(store().conflict?.kind).toBe('deleted')
    // There is no disk mtime to compare against, so nothing invents one.
    expect(store().conflict?.diskMtime).toBeNull()
  })

  it('a clean buffer whose file is gone is only marked', async () => {
    await openRecord()
    stubProbe([{ path: 'src/a.py', exists: false, mtime: null, size: null, dir: false }])
    await store().probeOpenFiles()

    const record = store().recordFor('src/a.py')
    expect(record?.deleted).toBe(true)
    expect(record?.conflict).toBeNull()
    expect(store().conflict).toBeNull()
  })

  it('a failed probe marks nothing and says the probe failed', async () => {
    await openRecord()
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ detail: 'Working location is on the deny-list' }, false, 422)),
    )
    await store().probeOpenFiles()

    expect(store().probeError).toContain('deny-list')
    const record = store().recordFor('src/a.py')
    expect(record?.stale).toBe(false)
    expect(record?.deleted).toBe(false)
    expect(record?.conflict).toBeNull()
  })

  it('names file paths only — a diff tab is never probed', async () => {
    await openRecord('src/a.py')
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(diffBody('src/a.py', 'one\n', 'two\n'))),
    )
    await store().openDiff('src/a.py')

    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 1000, size: 4, dir: false },
    ])
    await store().probeOpenFiles()

    const [url] = callsTo(fetchMock, '/api/fs/stat').at(-1) ?? []
    // The probe's own parameter, plus the tab's workspace field.
    expect(String(url)).toBe(`/api/fs/stat?path=src%2Fa.py&workspace=${encodeURIComponent(ROOT)}`)
  })

  it('two overlapping probes issue one request', async () => {
    await openRecord()
    let resolveFetch: (value: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => pending)

    const first = store().probeOpenFiles()
    const second = store().probeOpenFiles()
    resolveFetch(jsonResponse({ paths: [] }))
    await Promise.all([first, second])

    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(1)
  })

  it('asks nothing while the pane is hidden', async () => {
    await openRecord()
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false },
    ])

    useSessionStore.getState().setActiveView('workbench')
    await store().probeOpenFiles()

    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(0)
    const record = store().recordFor('src/a.py')
    expect(record?.mtime).toBe(1000)
    expect(record?.stale).toBe(false)
  })

  // A streaming reply is no gate: the pane is editable then, so a conflict the user
  // can act on is exactly the news the probe must bring.
  it('asks while a reply streams, and marks the moved file', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false },
    ])

    useChatStore.setState({ phase: 'answering' })
    await store().probeOpenFiles()

    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(1)
    expect(store().recordFor('src/a.py')?.stale).toBe(true)
  })

  it('Compare puts the disk on the left and the buffer on the right', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    stubProbe(
      [{ path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false }],
      fileBody('src/a.py', 'disk\n', 2000, { language: 'python' }),
    )
    await store().probeOpenFiles()

    const diff = await store().openConflictedDiff('src/a.py')
    expect(diff?.kind).toBe('diff')
    expect(diff?.key).toBe('diff:src/a.py')
    expect(diff?.original).toBe('disk\n') // left: what the disk holds now
    expect(diff?.modified).toBe('mine\n') // right: the unsaved buffer
    expect(diff?.source).toBe('conflict')
    expect(store().active).toBe('diff:src/a.py')
    // The file record is untouched by the comparison.
    expect(store().recordFor('src/a.py')?.text).toBe('mine\n')
    expect(store().recordFor('src/a.py')?.conflict).toBe('stale')
  })

  it('answering the conflict drops the comparison it opened', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    stubProbe(
      [{ path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false }],
      fileBody('src/a.py', 'disk\n', 2000),
    )
    await store().probeOpenFiles()
    await store().openConflictedDiff('src/a.py')
    expect(store().open.map((item) => item.key)).toEqual(['src/a.py', 'diff:src/a.py'])

    stubProbe([], fileBody('src/a.py', 'disk\n', 2000))
    await store().reloadFile('src/a.py')
    expect(store().open.map((item) => item.key)).toEqual(['src/a.py'])
  })

  it('a dismissed conflict stays on the record and can be raised again', async () => {
    // Real clocks tick too fast for this: the test is about two conflicts raised at
    // *different* moments, so the clock is moved on by hand.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    stubProbe([{ path: 'src/a.py', exists: true, mtime: 2000, size: 6, dir: false }])
    await store().probeOpenFiles()
    const first = store().conflict

    store().dismissConflict()
    // The next tick re-reads the same news: the dialog must not nag.
    await store().probeOpenFiles()
    expect(store().conflict?.raisedAt).toBe(first?.raisedAt)
    expect(store().recordFor('src/a.py')?.conflict).toBe('stale')

    vi.setSystemTime(new Date('2026-01-01T00:00:05Z'))
    store().raiseConflict('src/a.py')
    expect(store().conflict?.raisedAt).not.toBe(first?.raisedAt)
    vi.useRealTimers()
  })
})

describe('saving, and never losing work on the way out', () => {
  // The token is what the *last* confirmed answer said, so a second save of a buffer
  // that saved once cannot carry a stale one.
  it('a second save sends the token the first save got back', async () => {
    await openRecord()
    store().updateText('src/a.py', 'one edit\n')
    // Stubs answer by route, not by call order: a confirmed save also asks the git
    // status for the tree's marks, and that request would otherwise eat the next
    // one-shot answer.
    const mtimes = [2000, 3000]
    let writes = 0
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const route = String(url).split('?')[0]
      if (route === '/api/fs/status') {
        return Promise.resolve(
          jsonResponse({ repo: true, root: ROOT, atToplevel: true, entries: [], truncated: false }),
        )
      }
      if (init?.method === 'PUT') writes += 1
      return Promise.resolve(
        jsonResponse({ path: 'src/a.py', size: 9, mtime: mtimes[writes - 1] ?? 1000 }),
      )
    })
    expect((await store().saveFile('src/a.py')).ok).toBe(true)

    store().updateText('src/a.py', 'two edits\n')
    expect((await store().saveFile('src/a.py')).ok).toBe(true)

    const puts = callsTo(fetchMock, '/api/fs/file').filter(([, init]) => init?.method === 'PUT')
    expect(puts.map(([, init]) => JSON.parse(String(init?.body)).ifUnmodifiedSince)).toEqual([
      1000, 2000,
    ])
  })

  // A held Ctrl+S must not fire a request per repeat: `saving` is both the chip's busy
  // class and the guard.
  it('a save already in flight answers the second call without a request', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    let resolveFetch: (value: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => pending)

    const first = store().saveFile('src/a.py')
    expect(store().recordFor('src/a.py')?.saving).toBe(true)
    const second = await store().saveFile('src/a.py')
    expect(second.ok).toBe(false)
    expect(second.reason).toBe('in-flight')

    resolveFetch(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 }))
    expect((await first).ok).toBe(true)
    expect(callsTo(fetchMock, '/api/fs/file')).toHaveLength(2) // open + one PUT
    expect(store().recordFor('src/a.py')?.saving).toBe(false)
  })

  // The tree's marks are drawn from one query for the work tree; a save that landed
  // has to ask again or the row keeps looking unmodified. In the target the ask is an
  // invalidation of that key (the query itself belongs to whoever is watching the
  // tree), so the assertion is the key, not a request this suite would make with
  // nobody looking.
  it('a saved file invalidates the git marks', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    queryClient.setQueryData(queryKeys.fsStatus(ROOT), { repo: true, entries: [] })
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 })),
    )
    await store().saveFile('src/a.py')
    expect(queryClient.getQueryState(queryKeys.fsStatus(ROOT))?.isInvalidated).toBe(true)
  })

  it('a refused save leaves the dot, and says why in a notice', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse({ detail: 'src/a.py is read-only: it matches "**/*.lock"' }, false, 422),
      ),
    )
    const result = await store().saveFile('src/a.py')

    expect(result.reason).toBe('refused')
    const record = store().recordFor('src/a.py')
    expect(record?.dirty).toBe(true)
    expect(record?.text).toBe('mine\n')
    // The server's sentence, verbatim, behind what was attempted and naming the path
    // the request carried.
    expect(refusal('src/a.py')?.text).toBe(
      'Could not save src/a.py: src/a.py is read-only: it matches "**/*.lock"',
    )

    const id = refusal('src/a.py')?.id
    if (id !== undefined) useNoticesStore.getState().dismiss(id)
    expect(useNoticesStore.getState().notices).toEqual([])
    // Dismissing the message does not dismiss the work.
    expect(store().recordFor('src/a.py')?.dirty).toBe(true)
  })

  it('saveAllDirty writes one per dirty buffer, in tab order, and stops at the first failure', async () => {
    await openRecord('one.py')
    await openRecord('two.py')
    await openRecord('three.py')
    for (const path of ['one.py', 'two.py', 'three.py']) store().updateText(path, 'edit\n')
    // The diff tab of a dirty path is never part of the lot.
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(diffBody('one.py', 'a\n', 'b\n'))),
    )
    await store().openDiff('one.py')

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const route = String(url).split('?')[0]
      if (route === '/api/fs/status') {
        return Promise.resolve(
          jsonResponse({ repo: true, root: ROOT, atToplevel: true, entries: [], truncated: false }),
        )
      }
      if (init?.method !== 'PUT') return Promise.resolve(jsonResponse({}))
      const path = String(JSON.parse(String(init.body)).path)
      if (path === 'two.py') {
        return Promise.resolve(jsonResponse({ detail: 'Could not write' }, false, 413))
      }
      return Promise.resolve(jsonResponse({ path, size: 5, mtime: 2000 }))
    })

    const { saved, failure } = await store().saveAllDirty()
    expect(saved).toEqual(['one.py'])
    expect(failure?.reason).toBe('refused')

    const order = callsTo(fetchMock, '/api/fs/file')
      .filter(([, init]) => init?.method === 'PUT')
      .map(([, init]) => String(JSON.parse(String(init?.body)).path))
    // three.py was never asked about: the run stopped at the failure.
    expect(order).toEqual(['one.py', 'two.py'])
    expect(store().recordFor('one.py')?.dirty).toBe(false)
    expect(store().recordFor('two.py')?.dirty).toBe(true)
    expect(store().recordFor('three.py')?.dirty).toBe(true)
  })

  it('a dirty buffer cannot be closed by one gesture; Cancel keeps it, Discard drops it', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')

    expect(store().requestCloseTab('src/a.py').reason).toBe('confirm')
    expect(store().closePrompt?.key).toBe('src/a.py')
    expect(store().open).toHaveLength(1)

    store().cancelClose()
    expect(store().closePrompt).toBeNull()
    expect(store().open).toHaveLength(1)
    expect(store().recordFor('src/a.py')?.text).toBe('mine\n')

    store().requestCloseTab('src/a.py')
    store().discardClose()
    expect(store().open).toHaveLength(0)
  })

  it('a clean buffer and a diff tab close without asking', async () => {
    await openRecord()
    expect(store().requestCloseTab('src/a.py').closed).toBe(true)

    await openRecord('two.py')
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(jsonResponse(diffBody('two.py', 'a\n', 'b\n'))),
    )
    await store().openDiff('two.py')
    expect(store().requestCloseTab('diff:two.py').closed).toBe(true)
    expect(store().closePrompt).toBeNull()
    // A diff tab is not savable whatever the state around it.
    expect((await store().saveFile('diff:two.py')).reason).toBe('not-savable')
  })

  it('saveAndClose closes only when the write landed', async () => {
    await openRecord()
    store().updateText('src/a.py', 'mine\n')
    store().requestCloseTab('src/a.py')

    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse({ detail: 'src/a.py is read-only: it matches "**/*.lock"' }, false, 422),
      ),
    )
    const failed = await store().saveAndClose()
    // The refusal ends the *dialog*, not the buffer: closing would be the destructive
    // answer to a question that was never answered.
    expect(failed?.ok).toBe(false)
    expect(store().closePrompt).toBeNull()
    expect(store().open).toHaveLength(1)
    expect(store().recordFor('src/a.py')?.dirty).toBe(true)
    expect(refusal('src/a.py')?.text).toContain('is read-only')

    // Asked again with a disk that accepts it, it saves and closes.
    store().requestCloseTab('src/a.py')
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).split('?')[0] === '/api/fs/status'
        ? Promise.resolve(
            jsonResponse({
              repo: true,
              root: ROOT,
              atToplevel: true,
              entries: [],
              truncated: false,
            }),
          )
        : Promise.resolve(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 })),
    )
    expect((await store().saveAndClose())?.ok).toBe(true)
    expect(store().open).toHaveLength(0)
    expect(store().closePrompt).toBeNull()
  })
})

// The tick is the pane's, and the pane owns exactly one timer for it (invariant 3).
describe('the freshness tick', () => {
  it('the interval is the store constant, and the timer is one', async () => {
    const { startFreshnessProbe, stopFreshnessProbe } = await import('../src/store/editor')
    await openRecord()
    const fetchMock = stubProbe([
      { path: 'src/a.py', exists: true, mtime: 1000, size: 4, dir: false },
    ])

    vi.useFakeTimers()
    try {
      startFreshnessProbe()
      startFreshnessProbe() // idempotent: a second mount must not add a second timer
      await vi.advanceTimersByTimeAsync(FRESHNESS_POLL_MS * 2)
      stopFreshnessProbe()
      await vi.advanceTimersByTimeAsync(FRESHNESS_POLL_MS * 3)
    } finally {
      vi.useRealTimers()
    }

    // The immediate ask plus two ticks, and nothing after the stop.
    expect(callsTo(fetchMock, '/api/fs/stat')).toHaveLength(3)
  })
})
