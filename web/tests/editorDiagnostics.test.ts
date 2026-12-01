import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  analysingOf,
  shownOnScreenFor,
  statusOf,
  useDiagnosticsStore,
} from '../src/store/diagnostics'
import { readoutFor } from '../src/features/editor/diagnostics/diagnostics-readout'
import { activeBufferPathOf, useEditorStore, type FileRecord } from '../src/store/editor'
import { useHubStore } from '../src/store/hubs'
import { useNoticesStore } from '../src/store/notices'
import { useWorkspaceStore } from '../src/store/workspace'
import { markersForDiagnostics, type WireDiagnostic } from '../src/features/editor/monaco-lsp'

// ---------------------------------------------------------------------------
// The Editor pane's diagnostics.
//
// The rules this suite exists for:
//
//   * an ask is one request, on its own token, and every quiet outcome — no server,
//     switched off, errored, not analysed yet, an unreachable API, a refused request —
//     is a sentence or a silence, never a notice;
//   * the middle state is never presented as *clean*: `analysed: false` leaves the
//     state *unknown*, and only an `analysed: true` answer turns it into a verdict;
//   * guard one (the token) and guard two (the answer's version) each hold on their
//     own — a test proves each without the other's help;
//   * the marker set is the new answer's, whole, built by the mapping module;
//   * the memory is keyed by path, emptied by a closed buffer and by a working
//     location switch, and a re-application asks for nothing.
//
// The transport is a stubbed `fetch`, as every suite here is: no hub is reached and no
// real analysis is assumed. The payload shapes are the ones the hub's editor module
// builds and the backend's own suite pins.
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
}) {
  return { status: statusValue, server, reason, action: 'diagnostics', result }
}

// One wire item: 0-based, as the hub sends it.
function item({
  line = 0,
  character = 0,
  endCharacter = 3,
  severity = 'error',
  message = 'boom',
}: {
  line?: number
  character?: number
  endCharacter?: number
  severity?: string
  message?: string
} = {}): WireDiagnostic {
  return {
    range: {
      start: { line, character },
      end: { line, character: endCharacter },
    },
    severity,
    message,
  }
}

// An `analysed` result.
function analysed(items: WireDiagnostic[], version = 1, suppressed = 0) {
  return { analysed: true, version, items, suppressed }
}

// The answer for a file nothing has analysed yet: an `ok` envelope whose result says
// so. Deliberately not an error and not a fourth status.
function notAnalysedYet() {
  return envelope({ result: { analysed: false, items: [], suppressed: 0 } })
}

// One open buffer of a given path and kind, without going through a route: this suite
// is about the store's rules, not about the buffer store's open path.
function openRecord(
  path: string,
  {
    kind = 'file',
    dirty = false,
    text = '',
  }: { kind?: 'file' | 'diff' | 'preview'; dirty?: boolean; text?: string } = {},
): FileRecord {
  const key = kind === 'diff' ? `diff:${path}` : kind === 'preview' ? `preview:${path}` : path
  const record = {
    kind,
    key,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text,
    baseline: dirty ? '' : text,
    dirty,
    mtime: 1,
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
  } as unknown as FileRecord
  useEditorStore.setState((state) => ({ open: [...state.open, record], active: key }))
  return record
}

function closeRecord(path: string): void {
  useEditorStore.setState((state) => ({
    open: state.open.filter((record) => !(record.path === path && record.kind === 'file')),
  }))
}

function resetState(): void {
  useWorkspaceStore.setState({ workspace: '/w', field: '/w', booted: true })
  store().clear()
  useEditorStore.setState({ open: [], active: null, message: null, conflict: null })
  useHubStore.setState({
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useNoticesStore.getState().clear()
}

function queryBodies(fetchMock: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).split('?')[0] === '/api/lsp/query')
    .map(
      ([, init]) =>
        JSON.parse(String((init as RequestInit | undefined)?.body)) as Record<string, unknown>,
    )
}

/** The marker set the feature derives from the stored answer, for the buffer on screen.
 * The store keeps the answer; the mapping module turns it into squiggles. */
function shownMarkers() {
  return readoutFor(store().items, true).markers
}

/** The bar's readouts, taken the way a component takes them: the stored answer plus
 * the buffer that is on screen. */
function readouts() {
  const snapshot = store()
  const bufferPath = activeBufferPathOf(useEditorStore.getState())
  const shown = shownOnScreenFor(snapshot.path, bufferPath)
  return {
    snapshot,
    bufferPath,
    shown,
    status: statusOf(snapshot, bufferPath),
    analysing: analysingOf(snapshot, bufferPath),
    ...readoutFor(snapshot.items, shown),
  }
}

beforeEach(() => {
  resetState()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the ask: one request, one body, the buffer as the source of truth', () => {
  it('posts the diagnostics action for one path and stores the analysis', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([item()]) }))),
      )

    openRecord('src/app.py')
    const answer = await store().ask('src/app.py')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const call = fetchMock.mock.calls[0]
    if (!call) throw new Error('the ask made no request')
    expect(String(call[0]).startsWith('/api/lsp/query')).toBe(true)
    expect((call[1] as RequestInit).method).toBe('POST')
    const [body] = queryBodies(fetchMock)
    if (!body) throw new Error('the ask sent no body')
    expect(body.action).toBe('diagnostics')
    expect(body.path).toBe('src/app.py')
    // No position travels for this action (it needs none), and a clean buffer sends no
    // text — the hub reads the file.
    expect(body).not.toHaveProperty('line')
    expect(body).not.toHaveProperty('character')
    expect(body).not.toHaveProperty('text')
    expect(answer?.status).toBe('ok')
    expect(store().status).toBe('analysed')
    expect(store().items).toEqual([item()])
  })

  // Unsaved edits are analysed as written, so the text travels while the buffer is
  // dirty — read from the record the pane already holds, never from a second copy.
  it('sends the buffer text exactly while the buffer is dirty', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope({ result: analysed([]) }))))

    const record = openRecord('src/app.py', { dirty: true, text: 'x = 1\n' })
    await store().ask('src/app.py')
    expect(queryBodies(fetchMock).at(-1)?.text).toBe('x = 1\n')

    useEditorStore.setState((state) => ({
      open: state.open.map((entry) =>
        entry.key === record.key
          ? { ...entry, text: 'x = 1\ny = 2\n', baseline: 'x = 1\ny = 2\n', dirty: false }
          : entry,
      ),
    }))
    await store().ask('src/app.py')
    expect('text' in (queryBodies(fetchMock).at(-1) ?? {})).toBe(false)
  })

  // The marker set is the mapping module's pure mapping, never shaped here: one `+1`,
  // one severity rule, one set.
  it('holds the markers the mapping module builds, not a shape of its own', async () => {
    const items = [item({ line: 4, character: 2, severity: 'error' }), item({ severity: 'hint' })]
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed(items) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    expect(shownMarkers()).toEqual(markersForDiagnostics(items))
    // The hint is counted and not underlined.
    expect(store().items).toHaveLength(2)
    expect(shownMarkers()).toHaveLength(1)
    expect(shownMarkers()[0]).toMatchObject({ startLineNumber: 5, startColumn: 3 })
  })

  // The allowlist is read from the Tools panel's own switches, from the same single
  // source the other two LSP reads use.
  it("sends the Tools panel's allowlist, and none when the snapshot failed", async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope({ result: analysed([]) }))))

    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, enabled: { pyright: true, volar: false, tsserver: true } },
    }))
    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(queryBodies(fetchMock).at(-1)?.lspEnabled).toEqual(['pyright', 'tsserver'])

    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: false, enabled: { pyright: false } },
    }))
    await store().ask('src/app.py')
    expect('lspEnabled' in (queryBodies(fetchMock).at(-1) ?? {})).toBe(false)
  })

  // The two gates that must not apply, asserted the way the gesture suite asserts
  // them: a mode narrows the conversation, never the pane.
  it('carries no mode id and no batch flag', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope({ result: analysed([]) }))))

    openRecord('src/app.py')
    await store().ask('src/app.py')

    const [body] = queryBodies(fetchMock)
    expect(body).not.toHaveProperty('mode')
    expect(body).not.toHaveProperty('batch')
    expect(body).not.toHaveProperty('batchActive')
  })
})

describe('the three states, and the middle one is never "clean"', () => {
  it('leaves the state unknown for "not analysed yet", and a later empty answer is a verdict', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(notAnalysedYet())))
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([], 2) }))),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    // The middle state: unknown, not clean — no items and no verdict.
    expect(store().status).toBe('unknown')
    expect(store().items).toEqual([])
    expect(shownMarkers()).toEqual([])
    expect(store().analysisFor('src/app.py')).toBeNull()

    await store().ask('src/app.py')
    expect(store().status).toBe('analysed')
    expect(store().items).toEqual([])
    expect(store().suppressed).toBe(0)
  })

  // A file nothing will ever analyse says so, and leaves no marks behind from whatever
  // was on screen before.
  it("gives a no_server answer its own state, with the hub's reason", async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([item()]) }))),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(
            envelope({
              status: 'no_server',
              server: null,
              reason: 'no active language server handles .md',
            }),
          ),
        ),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(shownMarkers()).toHaveLength(1)

    openRecord('README.md')
    await store().ask('README.md')
    expect(store().status).toBe('no_server')
    expect(store().reason).toBe('no active language server handles .md')
    // The previous buffer's marks are gone: a memory keyed by path never answers for
    // another path.
    expect(shownMarkers()).toEqual([])
    expect(store().analysisFor('src/app.py')).toEqual(expect.objectContaining({ items: [item()] }))
  })

  // A `starting` answer is *not* retried here (there is one timing constant in this
  // feature, and it belongs to the settling period) and it is not a verdict either.
  it('leaves the state unknown for a starting answer, and sends one request', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          jsonResponse(envelope({ status: 'starting', reason: 'pyright is starting' })),
        ),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(store().status).toBe('unknown')
    expect(store().reason).toBe('pyright is starting')
  })

  it('reports an answer awaited, and stops reporting it once one lands', async () => {
    let release!: (res: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => gate)

    openRecord('src/app.py')
    const pending = store().ask('src/app.py')
    expect(store().analysing).toBe(true)

    release(jsonResponse(envelope({ result: analysed([]) })))
    await pending
    expect(store().analysing).toBe(false)
  })
})

describe('guard one: a late answer never overwrites a newer one', () => {
  // Two asks in flight, the first answering last. Its version is *newer* than the
  // second's, so guard two could not have dropped it: only the token can.
  it('drops the first answer when it lands after the second', async () => {
    const first = 'from the first ask'
    const second = 'from the second ask'
    let releaseFirst!: (res: Response) => void
    const firstGate = new Promise<Response>((resolve) => {
      releaseFirst = resolve
    })
    let call = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      call += 1
      if (call === 1) return firstGate
      return Promise.resolve(
        jsonResponse(envelope({ result: analysed([item({ message: second })], 2) })),
      )
    })

    openRecord('src/app.py')
    const pendingFirst = store().ask('src/app.py')
    const pendingSecond = store().ask('src/app.py')
    const secondAnswer = await pendingSecond
    releaseFirst(jsonResponse(envelope({ result: analysed([item({ message: first })], 9) })))

    expect(await pendingFirst).toBeNull()
    expect(secondAnswer?.status).toBe('ok')
    expect(store().items.map((entry) => entry.message)).toEqual([second])
    expect(store().analysisFor('src/app.py')?.version).toBe(2)
    expect(store().version).toBe(2)
  })
})

describe('guard two: an answer about older text is dropped', () => {
  // The newest ask answers with a *lower* version than the analysis already accepted
  // for this buffer: the token is current, so only the version can drop it.
  it('discards a strictly older version and keeps describing the newer text', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'newer' })], 7) })),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'older' })], 5) })),
        ),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(store().items.map((entry) => entry.message)).toEqual(['newer'])

    const dropped = await store().ask('src/app.py')

    expect(dropped).toBeNull()
    expect(store().version).toBe(7)
    expect(store().items.map((entry) => entry.message)).toEqual(['newer'])
    expect(store().analysisFor('src/app.py')?.version).toBe(7)
    // The analysis on screen describes text that is no longer there, so the honest
    // reading is still "we do not know yet".
    expect(store().analysing).toBe(true)
  })

  // The lagging inbox, as the symptom the user reported: after a fix the hub answers
  // "not analysed yet" (the payload still described the buggy text), and that must
  // CLEAR the held verdict rather than leave the old problems on the bar.
  it('clears a held verdict when the hub says the edited text is not analysed yet', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'boom' })], 4) })),
        ),
      )
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(notAnalysedYet())))

    openRecord('src/app.py', { dirty: true, text: 'BUG here\n' })
    await store().ask('src/app.py')
    expect(store().items).toHaveLength(1)
    expect(shownMarkers()).toHaveLength(1)

    // The user typed the fix; the settle period asks again.
    useEditorStore.getState().updateText('src/app.py', 'clean now\n')
    await store().ask('src/app.py')

    // No squiggles under the fixed code, and no stale verdict remembered.
    expect(store().status).toBe('unknown')
    expect(store().items).toEqual([])
    expect(shownMarkers()).toEqual([])
    expect(store().analysisFor('src/app.py')).toBeNull()
    // The bar reads `analysing…` rather than a count: it does not know yet.
    expect(readouts().counts).toEqual({ errors: 0, warnings: 0, total: 0 })
  })

  // An equal version is the same analysis: accepted, never called stale.
  it('accepts an equal version', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'first' })], 3) })),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'again' })], 3) })),
        ),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    await store().ask('src/app.py')

    expect(store().items.map((entry) => entry.message)).toEqual(['again'])
    expect(store().analysing).toBe(false)
  })
})

describe('whole replacement, never a merge', () => {
  it('a second answer with fewer items yields exactly those items', async () => {
    const kept = item({ line: 1, message: 'kept' })
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse(envelope({ result: analysed([item({ message: 'fixed' }), kept], 1) })),
        ),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([kept], 2) }))),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(shownMarkers()).toHaveLength(2)

    await store().ask('src/app.py')
    expect(store().items).toEqual([kept])
    expect(shownMarkers()).toEqual(markersForDiagnostics([kept]))
  })

  it('an analysed-and-clean answer clears the marks it replaced', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([item()], 1) }))),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([], 2) }))),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(shownMarkers()).toHaveLength(1)

    await store().ask('src/app.py')
    expect(store().status).toBe('analysed')
    expect(shownMarkers()).toEqual([])
  })
})

describe('the memory keyed by path', () => {
  it('re-applies a held analysis without asking for it again', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([item()], 4) }))),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // A model swap dropped the marks; the buffer comes back on screen.
    store().reapply('src/app.py')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(store().items).toEqual([item()])
    expect(shownMarkers()).toEqual(markersForDiagnostics([item()]))
    expect(store().analysing).toBe(false)
  })

  it('a path with nothing held re-applies nothing, so the bar can say analysing…', () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(notAnalysedYet())))

    openRecord('src/app.py')
    const held = store().reapply('src/app.py')

    expect(held).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(store().status).toBe('unknown')
    // Never a verdict: an empty item list here would read as "clean".
    expect(store().items).toEqual([])
  })

  it('a buffer that leaves the strip takes its entry with it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed([item()], 1) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(store().analysisFor('src/app.py')).not.toBeNull()

    closeRecord('src/app.py')

    expect(store().analysisFor('src/app.py')).toBeNull()
    expect(store().reapply('src/app.py')).toBeNull()
  })

  // A diff tab is a record but not a buffer: it holds no analysis and cannot keep one
  // alive for a file that is no longer open.
  it('a diff tab does not keep an analysis alive', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed([item()], 1) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    closeRecord('src/app.py')
    openRecord('src/app.py', { kind: 'diff' })

    expect(store().analysisFor('src/app.py')).toBeNull()
  })

  it('a working-location switch empties the memory and drops an answer in flight', async () => {
    const answers: ((res: Response) => void)[] = []
    const gate = new Promise<Response>((resolve) => {
      answers.push(resolve)
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => gate)

    openRecord('src/app.py')
    const inFlight = store().ask('src/app.py')
    useWorkspaceStore.setState({ workspace: '/w/other' })

    answers[0]?.(jsonResponse(envelope({ result: analysed([item()], 1) })))
    const answer = await inFlight

    expect(answer).toBeNull()
    expect(store().analysisFor('src/app.py')).toBeNull()
    expect(store().items).toEqual([])
    expect(store().status).toBe('unknown')
  })

  it('a working-location switch forgets analyses it already held', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed([item()], 1) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(store().analysisFor('src/app.py')).not.toBeNull()

    useWorkspaceStore.setState({ workspace: '/w/other' })

    expect(store().analysisFor('src/app.py')).toBeNull()
    expect(store().status).toBe('unknown')
    expect(shownMarkers()).toEqual([])
  })
})

describe('every quiet answer stays quiet', () => {
  it('an unreachable API is unknown with a reason, and no notice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('down')))

    openRecord('src/app.py')
    const answer = await store().ask('src/app.py')

    expect(answer?.status).toBe('no_server')
    expect(store().reason).toContain('could not be reached')
    expect(store().status).toBe('no_server')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  it('a refused request is a sentence, not an error and not a notice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ detail: 'path is not usable' }, false, 422)),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    expect(store().reason).toBe('path is not usable')
    expect(store().status).toBe('no_server')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  it('no server, switched off and errored are all quiet', async () => {
    const reasons = [
      'no active language server handles .md',
      'pyright is disabled in Settings',
      'pyright is error: the language server exited with code 1',
    ]
    for (const reason of reasons) {
      resetState()
      vi.restoreAllMocks()
      vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ status: 'no_server', server: null, reason }))),
      )
      openRecord('src/app.py')
      await store().ask('src/app.py')
      expect(store().reason).toBe(reason)
      expect(useNoticesStore.getState().notices).toHaveLength(0)
    }
  })

  it('not analysed yet raises no notice either', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(notAnalysedYet())),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    expect(store().status).toBe('unknown')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  // A refusal must not reach the pane as an error state a component could show: the
  // only fields are the three states, the items, the reason and `analysing`.
  it('exposes no error field at all', () => {
    const fields = Object.entries(store())
      .filter(([, value]) => typeof value !== 'function')
      .map(([key]) => key)
    expect(fields.sort()).toEqual(
      ['analysing', 'items', 'path', 'reason', 'status', 'suppressed', 'version'].sort(),
    )
  })
})

// The two readouts the bar renders. They add no counting rule — `countsOf` is the
// mapping module's one function over the accepted answer's items, and `statusOf`/
// `analysingOf` are the three states' own rows, keyed by the buffer on screen so no
// field can describe the one just left.
describe('the readouts the bar shows', () => {
  it("counts the accepted answer's items with the mapping module's one function", async () => {
    const items = [
      item({ severity: 'error' }),
      item({ severity: 'error', line: 1 }),
      item({ severity: 'warning', line: 2 }),
      item({ severity: 'hint', line: 3 }),
      item({ severity: 'info', line: 4 }),
    ]
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed(items) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')

    expect(readouts().counts).toEqual({ errors: 2, warnings: 1, total: 5 })
    // Both halves at once: the hints and the info are counted and not underlined.
    expect(shownMarkers()).toEqual(markersForDiagnostics(items))
    expect(shownMarkers()).toHaveLength(3)
  })

  it('reports `analysed` with no items as a verdict, and `unknown` as no verdict', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => Promise.resolve(jsonResponse(notAnalysedYet())))
      .mockImplementationOnce(() =>
        Promise.resolve(jsonResponse(envelope({ result: analysed([], 2) }))),
      )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    // No verdict, so the bar must show no counts.
    expect(readouts().status).toBe('unknown')
    expect(readouts().counts).toEqual({ errors: 0, warnings: 0, total: 0 })

    await store().ask('src/app.py')
    expect(readouts().status).toBe('analysed')
    expect(readouts().counts).toEqual({ errors: 0, warnings: 0, total: 0 })
  })

  it('reports `no_server` for a path nothing will analyse', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'no active language server handles .md',
          }),
        ),
      ),
    )

    openRecord('README.md')
    await store().ask('README.md')

    expect(readouts().status).toBe('no_server')
  })

  // "It describes the buffer on screen … there is no 'last buffer' residue." An answer
  // about another path is not an answer about this one.
  it('reads nothing for a buffer the SHOWN answer does not describe', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ result: analysed([item()]) }))),
    )

    openRecord('src/app.py')
    await store().ask('src/app.py')
    expect(readouts().status).toBe('analysed')

    // Another buffer becomes the one on screen; nothing has asked about it yet.
    openRecord('src/other.py')

    expect(readouts().shown).toBe(false)
    expect(readouts().status).toBeNull()
    expect(readouts().counts).toEqual({ errors: 0, warnings: 0, total: 0 })
    expect(readouts().analysing).toBe(false)
  })

  it('reads `analysing` while an answer is awaited, and for a dropped answer', async () => {
    let release!: (res: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => gate)

    openRecord('src/app.py')
    const pending = store().ask('src/app.py')
    expect(readouts().analysing).toBe(true)

    release(jsonResponse(envelope({ result: analysed([]) })))
    await pending
    expect(readouts().analysing).toBe(false)
  })
})
