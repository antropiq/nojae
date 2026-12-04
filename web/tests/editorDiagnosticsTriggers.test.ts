import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DIAGNOSTICS_SETTLE_MS,
  startDiagnosticsRefresh,
  stopDiagnosticsRefresh,
  useDiagnosticsStore,
} from '../src/store/diagnostics'
import { recheckEnabledOf, recheckLabelOf } from '../src/store/diagnostics'
import {
  activeBufferPathOf,
  useEditorStore,
  type BufferRecord,
  type FileRecord,
} from '../src/store/editor'
import { useChatStore } from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import { useNoticesStore } from '../src/store/notices'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// *When* the diagnostics are asked for.
//
// The store makes an answer possible; this suite pins the **four moments and no
// others**, and the bar's one control:
//
//   1. the buffer becomes the one on screen — and a buffer whose analysis is
//      already held is *re-applied*, not re-asked;
//   2. edits settle after the one quiet period of the feature;
//   3. a save completes (a refused save is not a completed save);
//   4. the explicit re-check, exactly once per press.
//
// Plus the negatives the same decision states: no interval, no poll, nothing per
// keystroke, and no refresh at all while there is no buffer on screen.
//
// The transport is a stubbed `fetch` that counts requests, and the settling period
// is driven by fake timers — no hub is reached and nothing waits on a real clock.
// The second half of the old file — the source grep that proved there is exactly one
// `setTimeout` and no `setInterval` — is now the lint rule
// `local/one-diagnostics-timer`, which `eslint-local-rules.test.ts` exercises.
// ---------------------------------------------------------------------------

const store = () => useDiagnosticsStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

// The wire envelope, exactly as the hub's manager builds it.
function envelope({
  status: statusValue = 'ok',
  server = 'pyright',
  reason = null,
  result = null,
}: {
  status?: string
  server?: string | null
  reason?: string | null
  result?: unknown
} = {}) {
  return { status: statusValue, server, reason, action: 'diagnostics', result }
}

function item(message = 'boom') {
  return {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
    severity: 'error',
    message,
  }
}

function analysed(items: unknown[] = [item()], version = 1) {
  return envelope({ result: { analysed: true, version, items, suppressed: 0 } })
}

// A file record with every field the buffer rules read, without going through a
// route: this suite is about the triggers, not about the open path.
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

function viewRecord(path: string, kind: 'diff' | 'preview'): BufferRecord {
  return {
    kind,
    key: `${kind}:${path}`,
    path,
    name: `${path} (${kind})`,
    original: 'before\n',
    modified: 'after\n',
    text: 'rendered\n',
    html: '<p>rendered</p>',
    language: 'plaintext',
    status: 'modified',
    baseline: 'head',
    source: 'git',
    renamedFrom: null,
    truncated: false,
    truncatedAt: null,
  } as unknown as BufferRecord
}

function openRecords(...records: BufferRecord[]): void {
  useEditorStore.setState((state) => ({ open: [...state.open, ...records] }))
}

function focusTab(key: string): void {
  useEditorStore.setState({ active: key })
}

// Every `diagnostics` ask the store made, in order. A suite that counted *all*
// requests would be counting the buffer reads and the git marks too.
function asks(fetchMock: { mock: { calls: unknown[][] } }): unknown[][] {
  return fetchMock.mock.calls.filter(([url, init]) => {
    if (String(url).split('?')[0] !== '/api/lsp/query') return false
    try {
      return (
        (JSON.parse(String((init as RequestInit).body)) as { action: string }).action ===
        'diagnostics'
      )
    } catch {
      return false
    }
  })
}

function stubRoutes(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
    Promise.resolve(jsonResponse(analysed())),
): { mock: { calls: unknown[][] } } {
  const base = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const key = String(url)
    if (key.split('?')[0] === '/api/lsp/query') {
      return handler(key, init as RequestInit | undefined) as Promise<Response>
    }
    if (key.startsWith('/api/fs/file')) {
      return Promise.resolve(
        jsonResponse({
          path: 'src/app.py',
          text: 'x = 1\n',
          mtime: 1000,
          language: 'python',
          size: 6,
          binary: false,
          truncated: false,
          encoding: 'utf-8',
        }),
      )
    }
    if (key.startsWith('/api/fs/status') || key.startsWith('/api/fs/stat')) {
      return Promise.resolve(jsonResponse({ repo: false, entries: [], paths: [] }))
    }
    return Promise.resolve(
      jsonResponse({ path: '', workspace: '/w/demo', entries: [], truncated: false }),
    )
  })
  return base as unknown as { mock: { calls: unknown[][] } }
}

/** Let the asks that the synchronous trigger subscription started land: the route is
 * `fetch` → `res.json()` → the parsed body, so an answer is a few microtasks deep. */
async function settle(): Promise<void> {
  for (let hop = 0; hop < 8; hop += 1) await Promise.resolve()
}

function resetState(): void {
  stopDiagnosticsRefresh()
  store().clear()
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  useEditorStore.setState({ open: [], active: null, message: null, conflict: null })
  useHubStore.setState({
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useNoticesStore.getState().clear()
}

beforeEach(() => {
  resetState()
  vi.restoreAllMocks()
  vi.useFakeTimers()
})

afterEach(() => {
  stopDiagnosticsRefresh()
  vi.useRealTimers()
})

describe('trigger one: the buffer becomes the one on screen', () => {
  it('asks once for a buffer with no held analysis', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()

    // Immediate arming already looked at an empty pane, which asks nothing.
    expect(asks(fetchMock)).toHaveLength(1)
  })

  // Re-applying is not a fifth moment: coming back to a buffer whose analysis is held
  // costs no request — it is the same moment, answered from what is held.
  it('asks nothing for a buffer whose analysis is held, and re-applies it', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'), fileRecord('src/other.py'))
    focusTab('src/app.py')
    await settle()
    focusTab('src/other.py')
    await settle()
    expect(asks(fetchMock)).toHaveLength(2)

    focusTab('src/app.py')
    await settle()

    expect(asks(fetchMock)).toHaveLength(2)
    expect(store().path).toBe('src/app.py')
    expect(store().status).toBe('analysed')
    expect(store().items).toHaveLength(1)
  })

  // The pane's own notion of the active tab, so a chip click, a tree click, an arrow
  // key on the strip, a close that reveals its neighbour and a reload all reach the
  // same value — this asserts the value, not a DOM event.
  it('a close that reveals its neighbour is the same moment', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'), fileRecord('src/other.py'))
    focusTab('src/other.py')
    await settle()
    expect(asks(fetchMock)).toHaveLength(1)

    // Closing the active tab reveals its neighbour, exactly as `closeTab` does.
    useEditorStore.setState((state) => ({
      open: state.open.filter((record) => record.key !== 'src/other.py'),
    }))
    focusTab('src/app.py')
    await settle()

    expect(asks(fetchMock)).toHaveLength(2)
  })
})

describe('trigger two: edits settle after the one quiet period', () => {
  it('four edits in a row produce one request, after the quiet period', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    for (const text of ['a\n', 'ab\n', 'abc\n', 'abcd\n']) {
      useEditorStore.getState().updateText('src/app.py', text)
      await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS - 50)
    }
    // No request at all while the user keeps typing inside the period.
    expect(asks(fetchMock)).toHaveLength(before)

    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS)
    expect(asks(fetchMock)).toHaveLength(before + 1)

    // And nothing more afterwards: the settling period is not a poll.
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 20)
    expect(asks(fetchMock)).toHaveLength(before + 1)
  })

  // The same moment with a burst of *one*: a single edit must still ask, or the
  // debounce would only ever work for people who type fast.
  it('one edit asks once, after the quiet period', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    useEditorStore.getState().updateText('src/app.py', 'edited\n')
    expect(asks(fetchMock)).toHaveLength(before)

    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS)
    expect(asks(fetchMock)).toHaveLength(before + 1)
  })

  it('a buffer switch drops a settling period armed for the buffer just left', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'), fileRecord('src/other.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    useEditorStore.getState().updateText('src/app.py', 'edited\n')
    focusTab('src/other.py')
    await settle()

    // The switch itself is trigger one for `src/other.py` — one ask. The period armed
    // for `src/app.py` is gone, so it adds nothing.
    expect(asks(fetchMock)).toHaveLength(before + 1)
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 4)
    expect(asks(fetchMock)).toHaveLength(before + 1)
  })
})

describe('trigger three: a save that completed', () => {
  it('asks once when a save lands, and a refused save asks nothing', async () => {
    let put = () => jsonResponse({ path: 'src/app.py', size: 9, mtime: 2000 })
    const fetchMock = stubRoutes()
    const base = vi.mocked(globalThis.fetch).getMockImplementation()
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      if ((init as RequestInit | undefined)?.method === 'PUT') return Promise.resolve(put())
      return (base as (url: string, init?: RequestInit) => Promise<Response>)(String(url), init)
    })

    startDiagnosticsRefresh()
    await useEditorStore.getState().openFile('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    expect(asks(fetchMock)).toHaveLength(1)

    useEditorStore.getState().updateText('src/app.py', 'mine\n')
    expect(useEditorStore.getState().recordFor('src/app.py')?.editedAt).toBe(1)

    expect((await useEditorStore.getState().saveFile('src/app.py')).ok).toBe(true)
    await settle()
    // The save's own ask; the settling period the edit armed was dropped.
    expect(asks(fetchMock)).toHaveLength(2)
    expect(useEditorStore.getState().recordFor('src/app.py')?.savedAt).toBe(1)
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 4)
    expect(asks(fetchMock)).toHaveLength(2)

    // A save that did not land is not a completed save: no ask at all. The edit's own
    // settling period is flushed first, so the count below can only move if the *save*
    // asked something.
    useEditorStore.getState().updateText('src/app.py', 'mine again\n')
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS)
    await settle()
    const afterEdit = asks(fetchMock).length

    for (const [status, detail] of [
      [409, 'Cannot save: /w changed on disk since it was read'],
      [422, 'Path is read-only by workspace policy: src/app.py'],
    ] as [number, string][]) {
      put = () => jsonResponse({ detail }, false, status)
      expect((await useEditorStore.getState().saveFile('src/app.py')).ok).toBe(false)
      await settle()
      await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 4)
      expect(asks(fetchMock)).toHaveLength(afterEdit)
      expect(useEditorStore.getState().recordFor('src/app.py')?.savedAt).toBe(1)
    }
  })
})

describe("trigger four: the bar's one control", () => {
  it('asks exactly once per press', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    await store().recheck()
    expect(asks(fetchMock)).toHaveLength(before + 1)
    await store().recheck()
    expect(asks(fetchMock)).toHaveLength(before + 2)
  })

  // Disabled, never hidden, with a label that explains itself.
  it('is disabled with an explaining label when there is no buffer or no server', async () => {
    stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    const bufferOf = () => activeBufferPathOf(useEditorStore.getState())
    expect(recheckEnabledOf(store(), bufferOf())).toBe(false)
    expect(recheckLabelOf(store(), bufferOf())).toContain('no buffer on screen')

    // A buffer a server answers for: enabled, and the label names the press.
    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    expect(recheckEnabledOf(store(), bufferOf())).toBe(true)
    expect(recheckLabelOf(store(), bufferOf())).toContain('Re-check src/app.py')

    // A buffer nothing will ever analyse: disabled again, and it says why.
    stubRoutes(() =>
      Promise.resolve(
        jsonResponse(
          envelope({ status: 'no_server', server: null, reason: 'no server handles .md' }),
        ),
      ),
    )
    openRecords(fileRecord('README.md'))
    focusTab('README.md')
    await settle()
    expect(recheckEnabledOf(store(), bufferOf())).toBe(false)
    expect(recheckLabelOf(store(), bufferOf())).toContain('no language server answers')
  })
})

describe('no other moment refreshes anything', () => {
  it('a diff tab, a preview tab and an empty pane ask nothing', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(viewRecord('src/app.py', 'diff'))
    focusTab('diff:src/app.py')
    await settle()

    openRecords(viewRecord('docs/a.md', 'preview'))
    focusTab('preview:docs/a.md')
    await settle()

    useEditorStore.setState({ active: null })
    await settle()
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 10)

    expect(asks(fetchMock)).toHaveLength(0)
  })

  // A streaming reply is not a trigger: this is a read, and the headline regression
  // is that the underlines stay visible *during* a reply.
  it('neither a streaming reply nor a passing timer asks', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    useChatStore.setState({ phase: 'answering' })
    await settle()
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 30)
    useChatStore.setState({ phase: 'idle' })
    await settle()
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 30)

    expect(asks(fetchMock)).toHaveLength(before)
  })

  // The two guards are what decide which of two overlapping asks wins, so an edit
  // landing during a request opens no second one in parallel — the settled period
  // produces one ask.
  it('an edit during a request opens no second request in parallel', async () => {
    let release!: (res: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    let count = 0
    const fetchMock = stubRoutes(() => {
      count += 1
      if (count === 1) return gate
      return Promise.resolve(jsonResponse(analysed()))
    })
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    expect(asks(fetchMock)).toHaveLength(1)

    useEditorStore.getState().updateText('src/app.py', 'edited\n')
    // Still inside the settling period: no parallel request has been opened.
    expect(asks(fetchMock)).toHaveLength(1)

    release(jsonResponse(analysed()))
    await settle()
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS)
    expect(asks(fetchMock)).toHaveLength(2)
  })
})

describe('the one timing constant', () => {
  // The settling period is *the* timing constant of the feature, and a per-tick
  // analysis is the request storm it forbids. The other half of the old case — "exactly
  // one `setTimeout`, no `setInterval`, no `requestAnimationFrame`" — read the shipped
  // source for a failure no behavioural case above would notice. It is now the lint
  // rule `local/one-diagnostics-timer`, exercised in `eslint-local-rules.test.ts`.
  it('exports the settling period by name', () => {
    expect(typeof DIAGNOSTICS_SETTLE_MS).toBe('number')
    expect(DIAGNOSTICS_SETTLE_MS).toBeGreaterThan(0)
  })

  // …and the trigger's timer is armed with *that* number, not with one written into the
  // call: the boundary is where the second timing constant would hide.
  it('asks at the settling period and not a moment before it', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    useEditorStore.getState().updateText('src/app.py', 'edited\n')
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS - 1)
    expect(asks(fetchMock)).toHaveLength(before)

    await vi.advanceTimersByTimeAsync(1)
    expect(asks(fetchMock)).toHaveLength(before + 1)
  })
})

describe('disarming', () => {
  it('drops the settling period and the watchers when the pane goes away', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()
    await vi.advanceTimersByTimeAsync(0)
    const before = asks(fetchMock).length

    useEditorStore.getState().updateText('src/app.py', 'edited\n')
    stopDiagnosticsRefresh()
    await vi.advanceTimersByTimeAsync(DIAGNOSTICS_SETTLE_MS * 4)

    expect(asks(fetchMock)).toHaveLength(before)
  })

  it('arming twice does not arm a second set of watchers', async () => {
    const fetchMock = stubRoutes()
    startDiagnosticsRefresh()
    startDiagnosticsRefresh()
    await settle()

    openRecords(fileRecord('src/app.py'))
    focusTab('src/app.py')
    await settle()

    expect(asks(fetchMock)).toHaveLength(1)
  })
})
