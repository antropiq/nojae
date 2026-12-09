import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'
import { footerNoteOf, searchResultOf, useSearchStore } from '../src/store/search'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useTreeStore } from '../src/store/tree'
import { setWorkspace, useWorkspaceStore } from '../src/store/workspace'
import { describeTransportError } from '../src/shared/api/client'
import { tr } from '../src/shared/i18n'

// ---------------------------------------------------------------------------
// The search store's state, driven through its own functions.
//
// The rule this suite exists for is the one the dialog cannot hold on its own:
// **a search's answer outlives the popup that showed it**. Closing and re-opening must
// show the same query, the same scope and the same table, and must not ask the server
// again — the answer is only replaced by a *new* search. The other half of that promise
// is the working-location clear: those paths are relative to a folder a switch makes
// meaningless, so a switch forgets all of it.
//
// The server's own rules (the caps, the footer sentence, the policy pruning) belong to
// `tests/test_editorfs_search.py`; here the transport is a stubbed `fetch` and the
// payload is the contract read verbatim.
//
// The answer is *server state*, so it is asserted where it lives — the Query cache, read
// back through `searchResultOf` — and the cache is the app's own, because the store
// reaches it directly.
// ---------------------------------------------------------------------------

const FOLDER_TARGET = { path: 'docs/old', name: 'old', dir: true, parent: 'docs' }
const ROOT_TARGET = { path: '', name: '', dir: true, parent: '' }
const FILE_TARGET = { path: 'src/a.py', name: 'a.py', dir: false, parent: 'src' }
/** One row of the contract's `matches`. */
const HIT = { path: 'docs/old/notes.md', line: 12, column: 8, snippet: 'a verb', matchLength: 4 }

const state = () => useSearchStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** A contract payload, distinguishable by its one snippet. */
function payload(snippet: string, path = 'docs/old/notes.md') {
  return {
    scope: 'docs/old',
    isFile: false,
    matches: [{ path, line: 12, column: 8, snippet, matchLength: 4 }],
    matchCount: 1,
    filesScanned: 3,
    truncated: false,
    skipped: { oversized: 0, binary: 0 },
    footerNote: '',
  }
}

/** The boot read's answer for the folder a switch lands on. */
function workspaceBody(root: string) {
  return {
    workspace: root,
    default: root,
    policy: null,
    mcpSettings: { state: 'absent', path: '', error: null },
    lspSettings: { state: 'absent', path: '', error: null },
    lspSettingsTemplate: { state: 'absent', path: '', error: null },
    hubs: { mcp: { installed: true, built: false }, lsp: { installed: true, built: false } },
  }
}

/** Every request the app makes, and the routes a search or a switch can reach. */
function stubRoutes(answer: (url: string) => Response | Promise<Response>): string[] {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      urls.push(key)
      if ((init?.method ?? 'GET') !== 'GET') return jsonResponse({})
      return answer(key)
    }),
  )
  return urls
}

/** The routes a working-location switch touches: the boot read that answers the new
 * folder, the tree's listing of it, and the git marks the buffer half re-reads. */
function switchRoutes(searchAnswer?: () => Response | Promise<Response>): string[] {
  return stubRoutes((url) => {
    if (url.startsWith('/api/fs/search'))
      return searchAnswer ? searchAnswer() : jsonResponse(payload('verb'))
    if (url.startsWith('/api/workspace')) return jsonResponse(workspaceBody('/w/other'))
    if (url.startsWith('/api/fs/tree')) {
      return jsonResponse({
        path: '',
        workspace: '/w/other',
        entries: [{ name: 'src', path: 'src', dir: true, children: true, mtime: 1000 }],
        truncated: false,
      })
    }
    if (url.startsWith('/api/fs/status')) {
      return jsonResponse({
        repo: false,
        root: null,
        atToplevel: false,
        entries: [],
        truncated: false,
      })
    }
    return jsonResponse({})
  })
}

function resetSearch(): void {
  useSearchStore.setState({
    query: '',
    caseSensitive: false,
    regex: false,
    scope: null,
    status: 'idle',
    error: null,
    asked: null,
    pendingReveal: null,
  })
}

function fileRecord(path: string): FileRecord {
  return {
    kind: 'file',
    key: path,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text: 'a\n',
    baseline: 'a\n',
    dirty: false,
    mtime: 1,
    language: 'python',
    size: 2,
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

beforeEach(() => {
  resetSearch()
  useTreeStore.setState({
    expanded: { '': true },
    limits: {},
    focused: '',
    selected: null,
    marked: [],
    markAnchor: null,
    editing: null,
    movePrompt: null,
  })
  useWorkspaceStore.setState({ workspace: '/w/demo', booted: true })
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
  queryClient.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('openFor: the scope comes from the row, the last answer stays', () => {
  it('names a folder row and clears nothing', () => {
    useSearchStore.setState({
      query: 'verb',
      asked: { scope: 'docs/old', query: 'verb', caseSensitive: false, regex: false },
      status: 'done',
    })
    queryClient.setQueryData(
      queryKeys.fsSearch('/w/demo', 'docs/old', 'verb', false, false),
      payload('the verb of the sentence'),
    )

    expect(state().openFor(FOLDER_TARGET, () => 'demo')).toBe(true)
    expect(state().scope?.kind).toBe('folder')
    // The retention rule, stated as the spec states it: re-opening shows the previous
    // query and the previous table.
    expect(state().query).toBe('verb')
    expect(searchResultOf(state())?.matches[0]?.snippet).toBe('the verb of the sentence')
    expect(state().status).toBe('done')
  })

  it('names the workspace for the root row, through the tree’s own label', () => {
    expect(state().openFor(ROOT_TARGET, () => 'nojae')).toBe(true)
    expect(state().scope?.kind).toBe('workspace')
    expect(state().scope?.label).toBe('nojae')
  })

  it('declines when there is no row to search', () => {
    expect(state().openFor(null, () => 'demo')).toBe(false)
    expect(state().scope).toBeNull()
  })
})

describe('run: one request, and the answer it keeps', () => {
  // Nothing is re-fetched on re-open: the answer is replaced only by a *new* search.
  it('a close and a re-open cost no second request', async () => {
    const urls = stubRoutes(() => jsonResponse(payload('the verb of the sentence')))
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()
    expect(state().status).toBe('done')

    state().openFor(FOLDER_TARGET, () => 'demo')

    expect(urls.filter((url) => url.startsWith('/api/fs/search'))).toHaveLength(1)
    expect(state().query).toBe('verb')
    expect(state().scope?.path).toBe('docs/old')
    expect(searchResultOf(state())?.matches).toHaveLength(1)
  })

  it('sends the four params the route declares, with the needle encoded', async () => {
    const urls = stubRoutes(() => jsonResponse(payload('a & b')))
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('a&b')
    state().setCaseSensitive(true)
    state().setRegex(true)
    await state().run()

    const url = urls.find((entry) => entry.startsWith('/api/fs/search?')) ?? ''
    for (const param of ['path=docs%2Fold', 'q=a%26b', 'caseSensitive=true', 'regex=true']) {
      expect(url).toContain(param)
    }
    // The payload is the contract verbatim — no reshaping, no defaulted keys.
    expect(searchResultOf(state())).toEqual(payload('a & b'))
  })

  it('an empty query asks nothing and keeps the answer that is on screen', async () => {
    const urls = stubRoutes(() => jsonResponse(payload('the verb of the sentence')))
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()
    const before = searchResultOf(state())
    const asked = urls.filter((url) => url.startsWith('/api/fs/search')).length

    state().setQuery('   ')
    await state().run()

    expect(urls.filter((url) => url.startsWith('/api/fs/search'))).toHaveLength(asked)
    expect(searchResultOf(state())).toEqual(before)
    // 'idle', not 'error': the dialog must not look like a failed search.
    expect(state().status).toBe('idle')
    expect(state().error).toBeNull()
  })

  it('a refused search leaves the last good answer and re-says the server', async () => {
    stubRoutes((url) =>
      url.includes('q=%5B')
        ? jsonResponse({ detail: 'unterminated character set at index 3' }, false, 400)
        : jsonResponse(payload('the verb of the sentence')),
    )
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()

    state().setQuery('[')
    state().setRegex(true)
    await state().run()

    expect(state().status).toBe('error')
    expect(state().error?.status).toBe(400)
    // The server's own message, caret position and all — verbatim.
    expect(state().error?.detail).toBe('unterminated character set at index 3')
    expect(searchResultOf(state())?.matches[0]?.snippet).toBe('the verb of the sentence')
  })

  it('a late answer does not overwrite a newer one', async () => {
    const gates: ((value: Response) => void)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => gates.push(resolve))),
    )
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('first')
    const older = state().run()
    state().setQuery('second')
    const newer = state().run()
    expect(gates).toHaveLength(2)

    gates[1]?.(jsonResponse(payload('newer answer')))
    await newer
    expect(searchResultOf(state())?.matches[0]?.snippet).toBe('newer answer')

    gates[0]?.(jsonResponse(payload('older answer')))
    await older
    // The table always belongs to the text in the field, never to whichever request
    // happened to answer last.
    expect(searchResultOf(state())?.matches[0]?.snippet).toBe('newer answer')
    expect(state().status).toBe('done')
  })

  it('a re-search keeps the previous table on screen while it loads', async () => {
    let release!: (value: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls += 1
        return calls === 1
          ? Promise.resolve(jsonResponse(payload('the verb of the sentence')))
          : gate
      }),
    )
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()

    state().setQuery('verbs')
    const inFlight = state().run()
    expect(state().status).toBe('running')
    expect(searchResultOf(state())?.matches).toHaveLength(1)

    release(jsonResponse(payload('verbs answer')))
    await inFlight
    expect(state().status).toBe('done')
  })

  it('a request that never arrived is named as one, not as a refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()

    expect(state().status).toBe('error')
    expect(state().error?.status).toBe(0)
    expect(state().error?.detail).toBe(
      tr('editor.notices.apiUnreachable', {
        error: 'TransportFailure: ' + describeTransportError(new TypeError('Failed to fetch')),
      }),
    )
  })

  it('the footer sentence is the payload’s, read once', async () => {
    stubRoutes(() =>
      jsonResponse({
        ...payload('verb'),
        truncated: true,
        footerNote: 'showing the first 500 matches — refine the query',
      }),
    )
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()

    expect(footerNoteOf(searchResultOf(state()))).toBe(
      'showing the first 500 matches — refine the query',
    )
  })
})

// A row click, and the trap in it. The tree is lazy, so the path a hit names is usually
// in a branch that has never been listed — the listings answer no entry there, and the
// naive form would open *nothing* for the common case. Both cases are asserted: the
// synthesised row that makes a collapsed path open, and the real listing entry being
// preferred when one exists (its size and mtime are what the pane's guards read).
describe('openHit: the reveal is queued, the selection opens the buffer', () => {
  it('selects a path whose listing is not loaded — the collapsed-branch case', () => {
    state().openFor(ROOT_TARGET, () => 'demo')

    state().openHit(HIT)

    expect(useTreeStore.getState().selected).toEqual({
      path: HIT.path,
      name: 'notes.md', // derived from the path: select() copies it into the selection
      // A synthesised row carries no listing's facts: `size` is absent, so the selection
      // says null, and the row's own `mtime` is the zero the tree's entry type asks for.
      size: null,
      mtime: 0,
    })
    // No `source: 'tab'`: that marker makes the pane *skip* the selection, so a tree
    // reveal can never be the opener.
    expect(useTreeStore.getState().selected?.source).toBeUndefined()
    expect(state().pendingReveal).toEqual({ path: HIT.path, line: HIT.line, column: HIT.column })
  })

  it('reuses the tree’s own entry when the listing is loaded', () => {
    queryClient.setQueryData(queryKeys.fsTree('/w/demo', 'docs/old'), {
      path: 'docs/old',
      workspace: '/w/demo',
      truncated: false,
      entries: [{ name: 'notes.md', path: HIT.path, dir: false, mtime: 1700, size: 2048 }],
    })
    state().openFor(FOLDER_TARGET, () => 'demo')

    state().openHit(HIT)

    // The listing's own size and mtime survive — a synthetic entry would throw them away,
    // and the pane's guards read them.
    expect(useTreeStore.getState().selected).toEqual({
      path: HIT.path,
      name: 'notes.md',
      size: 2048,
      mtime: 1700,
    })
  })

  it('takes a file row as its own scope, and a root-level hit names the bare file', () => {
    state().openFor(FILE_TARGET, () => 'demo')
    expect(state().scope?.kind).toBe('file')

    state().openHit({ path: 'LICENSE', line: 1, column: 1, snippet: 'x', matchLength: 1 })
    expect(useTreeStore.getState().selected?.name).toBe('LICENSE')
    expect(state().pendingReveal).toEqual({ path: 'LICENSE', line: 1, column: 1 })
  })

  it('a hit with no path opens nothing and queues nothing', () => {
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().openHit(null)
    state().openHit({ path: '', line: 3, column: 1, snippet: '', matchLength: 0 })

    expect(useTreeStore.getState().selected).toBeNull()
    expect(state().pendingReveal).toBeNull()
  })
})

// The reveal queue has exactly one consumer, and reading it is what empties it.
describe('takeReveal: the queue is spent once', () => {
  it('answers the hit only for its own path, and empties on the read', () => {
    state().openHit(HIT)

    expect(state().takeReveal('other.md')).toBeNull()
    expect(state().pendingReveal).not.toBeNull()

    expect(state().takeReveal(HIT.path)).toEqual({
      path: HIT.path,
      line: HIT.line,
      column: HIT.column,
    })
    // The second read is silence: a re-render cannot re-apply an old reveal.
    expect(state().takeReveal(HIT.path)).toBeNull()
    expect(state().pendingReveal).toBeNull()
  })
})

// A working-location switch: every path in a search result is relative to the folder that
// was just left, so the answer, the query that produced it and the scope that bounded it
// all go. The buffers' own subscriber closes their tabs the same way, and the pair is
// asserted here because one subscriber standing alone would not prove the app forgets
// everything the old root named.
describe('a working-location switch empties the search', () => {
  it('forgets query, scope, result, error and the queued reveal', async () => {
    const urls = switchRoutes()
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    state().setCaseSensitive(true)
    state().setRegex(true)
    await state().run()
    state().openHit(HIT)
    useSearchStore.setState({
      status: 'error',
      error: { status: 400, detail: 'unterminated character set at index 3' },
    })

    await setWorkspace('/w/other')

    expect(state().query).toBe('')
    expect(state().caseSensitive).toBe(false)
    expect(state().regex).toBe(false)
    expect(state().scope).toBeNull()
    expect(searchResultOf(state())).toBeNull()
    expect(state().error).toBeNull()
    expect(state().pendingReveal).toBeNull()
    expect(state().status).toBe('idle')
    // A switch re-roots and re-reads; it never asks for a new search answer.
    expect(urls.filter((url) => url.startsWith('/api/fs/search'))).toHaveLength(1)

    // And the field really is empty afterwards, not holding the old needle.
    state().openFor({ path: 'src', name: 'src', dir: true }, () => 'other')
    expect(state().query).toBe('')
    expect(searchResultOf(state())).toBeNull()
    expect(state().scope?.path).toBe('src')
  })

  // The two subscribers on one event. A single holder would leave whichever half it was
  // not reading the app's memory of a folder that no longer exists.
  it('the buffers and the results go on the same switch', async () => {
    switchRoutes()
    useEditorStore.setState({ open: [fileRecord('src/a.py')], active: 'src/a.py' })
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    await state().run()

    await setWorkspace('/w/other')

    expect(useEditorStore.getState().open).toHaveLength(0)
    expect(searchResultOf(state())).toBeNull()
    expect(state().query).toBe('')
  })

  // A search that was in flight when the folder moved answers about the workspace that was
  // just left; applying it would put the old workspace's rows under the new root's label.
  it('an answer that lands after the switch is dropped', async () => {
    let release!: (value: Response) => void
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    switchRoutes(() => gate)
    state().openFor(FOLDER_TARGET, () => 'demo')
    state().setQuery('verb')
    const inFlight = state().run()
    await setWorkspace('/w/other')
    release(jsonResponse(payload('the verb of the sentence')))
    await inFlight

    expect(searchResultOf(state())).toBeNull()
    expect(state().status).toBe('idle')
  })
})
