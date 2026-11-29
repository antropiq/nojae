import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  NO_BUFFER_TEXT,
  armEditorStatusWatch,
  serverLabelOf,
  useEditorStatusStore,
} from '../src/store/editor-status'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useHubStore } from '../src/store/hubs'
import { useNoticesStore } from '../src/store/notices'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The status bar's server field: which language server answers for the buffer on
// screen.
//
// One question, and the rules that make its answer trustworthy:
//
//   * the field never invents a state: a file no server claims says so in the
//     hub's own shortened sentence, and a server switched off, errored or starting
//     says why;
//   * there is no "last buffer" residue: the answer is keyed by the path it was
//     asked about and dropped the moment the buffer changes, and a late answer for
//     a buffer that is no longer on screen is dropped rather than painted;
//   * it is asked when the buffer on screen changes and never otherwise — no
//     polling, nothing per keystroke;
//   * every quiet answer stays quiet: no notice, on any path;
//   * a diff tab, a preview tab and the empty pane say that no buffer applies;
//   * its own token keeps it clear of a `definition` read in flight, which is why
//     it does not travel the LSP gesture slot.
//
// The transport is a stubbed `fetch`, as every suite here is: no hub is reached and
// no real answer is assumed.
// ---------------------------------------------------------------------------

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

// The wire envelope, exactly as `core/lsphub/manager.py` builds it.
function envelope({
  status: statusValue = 'ok',
  server = 'pyright',
  reason = null,
  action = 'status',
  result = null,
}: {
  status?: string
  server?: string | null
  reason?: string | null
  action?: string
  result?: unknown
} = {}) {
  return { status: statusValue, server, reason, action, result }
}

// One open buffer of a given path and kind, without going through a route: this
// suite is about the field's rules, not about the store's open path.
function openRecord(path: string, kind: 'file' | 'diff' | 'preview' = 'file'): FileRecord {
  const key = kind === 'diff' ? `diff:${path}` : kind === 'preview' ? `preview:${path}` : path
  const record = {
    kind,
    key,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text: '',
    baseline: '',
    dirty: false,
    mtime: 1,
    language: 'python',
    size: 0,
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

function resetState() {
  useWorkspaceStore.setState({ workspace: '/w' })
  useEditorStore.setState({
    open: [],
    active: null,
    message: null,
    conflict: null,
    conflictDismissedAt: 0,
  })
  useHubStore.setState({
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  useEditorStatusStore.getState().clear()
  useNoticesStore.getState().clear()
}

// The bodies of every `/api/lsp/query` the field made.
function statusBodies(fetchMock: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).split('?')[0] === '/api/lsp/query')
    .map(
      ([, init]) =>
        JSON.parse(String((init as RequestInit | undefined)?.body)) as Record<string, unknown>,
    )
}

// The field, read the way a component reads it: the stored pair plus the buffer that
// is on screen.
function label(): string {
  const { active } = useEditorStore.getState()
  const record = active ? useEditorStore.getState().recordForKey(active) : null
  const bufferPath = record?.kind === 'file' ? record.path : null
  return serverLabelOf(useEditorStatusStore.getState(), bufferPath)
}

// The watcher's read is a promise, so a test that wants the ask to have landed waits
// for the count rather than calling `ask` by hand to simulate a trigger the watcher
// already fires.
async function settle(fetchMock: { mock: { calls: unknown[][] } }, count: number): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (statusBodies(fetchMock).length >= count) return
  }
}

describe('the field names the server the hub names', () => {
  beforeEach(() => {
    resetState()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // Opening a `.py` file the workspace's declared server claims makes the field name
  // that server. The name is the hub's id — one source.
  it('reads the status action and shows the answering server by id', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope({ server: 'pyright' }))))

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    const [body] = statusBodies(fetchMock)
    expect(body?.action).toBe('status')
    expect(body?.path).toBe('src/app.py')
    // A status read carries no position and no text: nothing is being edited.
    expect(body).not.toHaveProperty('line')
    expect(body).not.toHaveProperty('text')
    expect(label()).toBe('pyright')
  })

  // One source of phrasing — the bar says what the Ctrl+click path would say,
  // shortened, and composes no second sentence of its own.
  it("shows the hub's own refusal sentence for a file no server claims", async () => {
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
    await useEditorStatusStore.getState().ask('README.md')

    expect(label()).toBe('no active language server handles .md')
  })

  // A switched-off or errored server is a *reason*, never a blank field: the field
  // never invents a state.
  it("shows the hub's reason for a server that is switched off or errored", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'pyright is error: the language server exited with code 1',
          }),
        ),
      ),
    )

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    expect(label()).toContain('pyright is error')
  })

  // The envelope is the route's, unchanged: the same allowlist the Tools panel holds
  // travels with it, so a server switched off there is not named here.
  it("sends the Tools panel's allowlist, and none when the snapshot failed", async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))

    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: true, enabled: { pyright: true, volar: false } },
    }))
    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')
    expect(statusBodies(fetchMock).at(-1)?.lspEnabled).toEqual(['pyright'])

    // A failed snapshot means "all activated servers", not "none": no filter travels
    // and the pane is not blinded.
    useHubStore.setState((state) => ({
      lsp: { ...state.lsp, loaded: false, enabled: { pyright: false } },
    }))
    await useEditorStatusStore.getState().ask('src/app.py')
    expect('lspEnabled' in (statusBodies(fetchMock).at(-1) ?? {})).toBe(false)
  })

  // The two gates that must not apply, asserted the way the LSP gesture suite asserts
  // them: a mode narrows the conversation, never the pane.
  it('carries no mode id and no batch flag', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    const [body] = statusBodies(fetchMock)
    expect(body).not.toHaveProperty('batch')
    expect(body).not.toHaveProperty('batchActive')
    expect(body).not.toHaveProperty('mode')
  })
})

describe('there is no last-buffer residue', () => {
  beforeEach(() => {
    resetState()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('says so when there is no tab, a diff tab or a preview tab', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))

    expect(label()).toBe(NO_BUFFER_TEXT)

    const diff = openRecord('src/app.py', 'diff')
    expect(label()).toBe(NO_BUFFER_TEXT)
    // No buffer means no question: nothing was asked about a view.
    expect(statusBodies(fetchMock)).toHaveLength(0)

    useEditorStore.setState((state) => ({
      open: state.open.filter((item) => item.key !== diff.key),
    }))
    openRecord('docs/notes.md', 'preview')
    expect(label()).toBe(NO_BUFFER_TEXT)
    expect(statusBodies(fetchMock)).toHaveLength(0)
  })

  // Switching from a claimed buffer to an unclaimed one changes the field, and the
  // answer for the buffer just left is never shown against the new one.
  it("drops the previous buffer's answer the moment the buffer changes", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { path: string }
      if (body.path === 'src/app.py') {
        return Promise.resolve(jsonResponse(envelope({ server: 'pyright' })))
      }
      return Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'no active language server handles .md',
          }),
        ),
      )
    })

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')
    expect(label()).toBe('pyright')

    openRecord('README.md')
    // The switch of subject is enough to stop the old answer describing the field:
    // the pair is keyed, and the new buffer's own answer has not landed yet.
    expect(label()).toBe('')

    // The clear that the switch performs drops the pair outright.
    useEditorStatusStore.getState().clear()
    expect(useEditorStatusStore.getState().path).toBeNull()

    await useEditorStatusStore.getState().ask('README.md')
    expect(label()).toBe('no active language server handles .md')
  })

  // The token: a late answer for a buffer that is no longer on screen is dropped
  // rather than painted, so a stale name can never appear under a newer buffer.
  it('drops a late answer for a buffer that has since been replaced', async () => {
    let release!: (res: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    const never = new Promise<Response>(() => {})
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { path: string }
      // The buffer just left answers late; the one now on screen never answers, so
      // what the field ends up holding is decided by the guard alone.
      return body.path === 'src/app.py' ? gate : never
    })

    openRecord('src/app.py')
    const inFlight = useEditorStatusStore.getState().ask('src/app.py')
    useEditorStatusStore.getState().clear()
    openRecord('README.md')
    release(jsonResponse(envelope({ server: 'pyright' })))
    const answer = await inFlight

    expect(answer).toBeNull()
    expect(useEditorStatusStore.getState().path).toBeNull()
    expect(label()).toBe('')
  })

  // The point of a second token: a status read must not disturb a `definition` read
  // in flight, and vice versa — the gesture slot's answer is untouched by this one.
  // Two slots is what makes that true, so what is asserted is that the bar holds only
  // its own pair while a gesture request is out on the same route.
  it('does not disturb a definition read in flight', async () => {
    const answers = {
      definition: envelope({
        action: 'definition',
        result: { path: 'a.py', line: 9, character: 0 },
      }),
      status: envelope({ server: 'pyright' }),
    }
    let releaseDefinition!: (res: Response) => void
    const definitionGate = new Promise<Response>((resolve) => {
      releaseDefinition = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string }
      if (body.action === 'definition') return definitionGate
      return Promise.resolve(jsonResponse(answers.status))
    })

    // A gesture request (the Editor LSP slot, not this store's) is out.
    const definition = fetch('/api/lsp/query', {
      method: 'POST',
      body: JSON.stringify({ action: 'definition', path: 'a.py', line: 0, character: 0 }),
    })
    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')
    releaseDefinition(jsonResponse(answers.definition))
    const gesture = (await (await definition).json()) as { action: string }

    expect(gesture.action).toBe('definition')
    expect(useEditorStatusStore.getState().answer).toEqual(answers.status)
    expect(label()).toBe('pyright')
  })
})

describe('it is asked when the buffer changes, and never otherwise', () => {
  let dispose: (() => void) | null = null

  beforeEach(() => {
    resetState()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  afterEach(() => {
    dispose?.()
    dispose = null
  })

  it('asks once per buffer switch, and never per keystroke', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))
    dispose = armEditorStatusWatch()

    openRecord('src/app.py')
    await settle(fetchMock, 1)
    expect(statusBodies(fetchMock)).toHaveLength(1)

    // Typing does not change which server answers a path: nothing to re-ask.
    useEditorStore.getState().updateText('src/app.py', 'x = 1\n')
    useEditorStore.getState().updateText('src/app.py', 'x = 1\ny = 2\n')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(statusBodies(fetchMock)).toHaveLength(1)

    openRecord('src/other.py')
    await settle(fetchMock, 2)
    expect(statusBodies(fetchMock)).toHaveLength(2)
  })

  it('asks nothing while no buffer is on screen', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))
    dispose = armEditorStatusWatch()

    openRecord('src/app.py', 'diff')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(statusBodies(fetchMock)).toHaveLength(0)
  })

  // The trigger belongs to the store, not to a component's effect scope: a bar that
  // has been unmounted (the Editor is a lazy subtree that mounts and unmounts) must
  // not stop the field answering, and a second reader must not arm a second watcher.
  it('keeps answering, once, after a reader mounts and unmounts', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsonResponse(envelope())))
    const first = armEditorStatusWatch()
    const second = armEditorStatusWatch()
    first()
    second()
    dispose = armEditorStatusWatch()

    openRecord('src/app.py')
    await settle(fetchMock, 1)
    expect(statusBodies(fetchMock)).toHaveLength(1)
    expect(label()).toBe('pyright')
  })
})

describe('every quiet answer stays quiet', () => {
  beforeEach(() => {
    resetState()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('an unreachable API is a sentence in the field and no notice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('down')))

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    expect(label()).toContain('could not be reached')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  it('a refused request is a sentence in the field and no notice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse({ detail: 'the language-server hub is not available' }, false, 503),
      ),
    )

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    expect(label()).toBe('the language-server hub is not available')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  // The hub disabled — the hermetic-test shape — is the route's own quiet envelope,
  // and it reads as one short clause, never as an error.
  it('a hub that is not there is a sentence and no notice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'the language-server hub is not available',
          }),
        ),
      ),
    )

    openRecord('src/app.py')
    await useEditorStatusStore.getState().ask('src/app.py')

    expect(label()).toBe('the language-server hub is not available')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })
})
