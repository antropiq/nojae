import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { queryClient } from '../src/app/query-client'
import { queryKeys } from '../src/shared/api/keys'

// The save guard, stated as the one thing the frontend owns: the record's `mtime`
// travels back as the `ifUnmodifiedSince` token, so a disk that moved since the read
// answers **409** and the bytes on disk are untouched. The route's own rules (the
// deny-list, the size cap, the chat-stream gate) are asserted server-side in
// tests/test_editorfs_write.py; what lives here is that the token is sent, that a 409
// re-sends nothing, and that the buffer keeps its edits while the conflict is
// recorded for the pane to answer.

const ROOT = '/w/guard'

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function fileBody(path: string, text: string, mtime: number) {
  return {
    path,
    text,
    mtime,
    size: text.length,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    language: 'python',
  }
}

function reset() {
  useWorkspaceStore.setState({ workspace: ROOT })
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
  // The probe asks only for a visible pane and an idle WorkBench.
  useSessionStore.getState().setActiveView('editor')
}

async function openRecord(path = 'src/a.py', mtime = 1000): Promise<FileRecord | null> {
  vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
    Promise.resolve(jsonResponse(fileBody(path, 'one\n', mtime))),
  )
  const record = await useEditorStore.getState().openFile(path)
  return record?.kind === 'file' ? record : null
}

function saveCalls(asked: { url: string; method: string; body: string }[]) {
  return asked.filter((call) => call.method === 'PUT' && call.url.split('?')[0] === '/api/fs/file')
}

describe('the save guard: a stale mtime answers 409, never an overwrite', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('sends the read mtime back as the token, and a moved disk answers 409', async () => {
    const asked: { url: string; method: string; body: string }[] = []
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')

    // The disk moved (the model wrote the file underneath the buffer): the guard's
    // 409, carrying both numbers as an object rather than a sentence.
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      asked.push({
        url: String(url),
        method: String(init?.method ?? 'GET'),
        body: String(init?.body ?? ''),
      })
      return Promise.resolve(
        jsonResponse(
          { detail: { reason: 'stale', path: 'src/a.py', diskMtime: 1500, bufferMtime: 1000 } },
          false,
          409,
        ),
      )
    })

    const result = await useEditorStore.getState().saveFile('src/a.py')

    // One write, and it carried the token the read handed out.
    const writes = saveCalls(asked)
    expect(writes).toHaveLength(1)
    expect(JSON.parse(writes[0]?.body ?? '{}')).toEqual({
      path: 'src/a.py',
      text: 'mine\n',
      ifUnmodifiedSince: 1000,
    })

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('conflict')

    // Nothing was written and nothing was re-sent: the buffer keeps its edits, its
    // baseline and its token, and the conflict is recorded with both numbers.
    const record = useEditorStore.getState().recordFor('src/a.py')
    expect(record?.text).toBe('mine\n')
    expect(record?.baseline).toBe('one\n')
    expect(record?.dirty).toBe(true)
    expect(record?.mtime).toBe(1000)
    expect(record?.saving).toBe(false)
    expect(record?.stale).toBe(true)
    expect(record?.conflict).toBe('stale')
    expect(record?.conflictDetail).toEqual({ diskMtime: 1500, bufferMtime: 1000 })
    expect(useEditorStore.getState().conflict).toMatchObject({
      key: 'src/a.py',
      kind: 'stale',
      diskMtime: 1500,
    })
  })

  it('a forced save is the one caller that omits the token', async () => {
    const asked: { url: string; method: string; body: string }[] = []
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      asked.push({
        url: String(url),
        method: String(init?.method ?? 'GET'),
        body: String(init?.body ?? ''),
      })
      return Promise.resolve(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 }))
    })

    const result = await useEditorStore.getState().saveFile('src/a.py', { force: true })

    expect(result.ok).toBe(true)
    const body = JSON.parse(saveCalls(asked)[0]?.body ?? '{}') as Record<string, unknown>
    expect('ifUnmodifiedSince' in body).toBe(false)
  })

  it('a 409 whose detail is a sentence is a refusal, not a conflict', async () => {
    // Only the mtime guard answers a 409 with the conflict object. A sentence is a
    // refusal: the buffer keeps its edits and the server's words become the notice,
    // with no conflict recorded.
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse({ detail: 'Cannot save: /w is being moved' }, false, 409),
      ),
    )

    const result = await useEditorStore.getState().saveFile('src/a.py')

    expect(result.reason).toBe('refused')
    const record = useEditorStore.getState().recordFor('src/a.py')
    expect(record?.conflict).toBeNull()
    expect(record?.stale).toBe(false)
    expect(record?.dirty).toBe(true)
    expect(useNoticesStore.getState().notices[0]?.tone).toBe('error')
  })

  it('a half-read buffer is never sent back', async () => {
    // `truncated: true` means the read stopped at the cap: the buffer is half the
    // file, and saving it would delete the rest.
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() =>
        Promise.resolve(
          jsonResponse({ ...fileBody('big.py', 'half\n', 1000), truncated: true, truncatedAt: 4 }),
        ),
      )
    await useEditorStore.getState().openFile('big.py')

    const result = await useEditorStore.getState().saveFile('big.py')

    expect(result.reason).toBe('truncated')
    // The only request made was the read that opened it: no write was attempted.
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)
  })

  it('a confirmed save re-baselines on the server mtime and re-reads the marks', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 })),
    )

    const result = await useEditorStore.getState().saveFile('src/a.py')

    expect(result.ok).toBe(true)
    const record = useEditorStore.getState().recordFor('src/a.py')
    expect(record?.dirty).toBe(false)
    expect(record?.baseline).toBe('mine\n')
    // The next token is the server's truth, never a local guess.
    expect(record?.mtime).toBe(2000)
    expect(record?.savedAt).toBe(1)
    // A write that landed is news the tree draws: the git marks are invalidated, not
    // patched in place.
    queryClient.setQueryData(queryKeys.fsStatus(ROOT), { repo: true, entries: [] })
    await useEditorStore.getState().saveFile('src/a.py')
    expect(queryClient.getQueryState(queryKeys.fsStatus(ROOT))?.isInvalidated).toBe(true)
  })

  // The probe reaches the same verdict without ever writing: it marks the buffer and
  // leaves the bytes alone, which is the other half of "a disk that moved is never
  // silently overwritten".
  it('a moved disk marks a dirty buffer without sending it', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          paths: [{ path: 'src/a.py', exists: true, mtime: 1500, size: 6, dir: false }],
        }),
      ),
    )

    await useEditorStore.getState().probeOpenFiles()

    const record = useEditorStore.getState().recordFor('src/a.py')
    expect(record?.stale).toBe(true)
    expect(record?.conflict).toBe('stale')
    expect(record?.dirty).toBe(true)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)
  })
})

describe('the close path, and the writes that are not one', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // `requestCloseTab` is the only way a tab closes, and a dirty buffer's edits live
  // only in this page: there is no trash can behind a closed tab.
  it('a dirty buffer is never closed by the gesture itself', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')

    const asked = useEditorStore.getState().requestCloseTab('src/a.py')
    expect(asked).toEqual({ closed: false, reason: 'confirm' })
    expect(useEditorStore.getState().closePrompt).toEqual({ key: 'src/a.py', name: 'a.py' })
    expect(useEditorStore.getState().open).toHaveLength(1)

    // Cancel is the default answer, and nothing moves.
    useEditorStore.getState().cancelClose()
    expect(useEditorStore.getState().closePrompt).toBeNull()
    expect(useEditorStore.getState().recordFor('src/a.py')?.text).toBe('mine\n')

    // Discard says so plainly, and is the only answer that drops the buffer.
    useEditorStore.getState().requestCloseTab('src/a.py')
    useEditorStore.getState().discardClose()
    expect(useEditorStore.getState().open).toHaveLength(0)
  })

  // Save-and-close closes only when the save landed: closing after a refusal would
  // throw the work away, which is the one thing the dialog exists to prevent.
  it('save-and-close keeps the buffer when the save is refused', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    useEditorStore.getState().requestCloseTab('src/a.py')
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ detail: 'Refused by the workspace policy' }, false, 422)),
    )

    const result = await useEditorStore.getState().saveAndClose()

    expect(result?.ok).toBe(false)
    expect(useEditorStore.getState().open).toHaveLength(1)
    expect(useEditorStore.getState().closePrompt).toBeNull()
    expect(useEditorStore.getState().recordFor('src/a.py')?.dirty).toBe(true)
  })

  it('save-and-close closes when the save landed', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    useEditorStore.getState().requestCloseTab('src/a.py')
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse({ path: 'src/a.py', size: 5, mtime: 2000 })),
    )

    const result = await useEditorStore.getState().saveAndClose()

    expect(result?.ok).toBe(true)
    expect(useEditorStore.getState().open).toHaveLength(0)
  })

  // A save is the only writer: closing a tab, focusing one, editing text and
  // dismissing a conflict all make no request at all.
  it('nothing but a save sends a write', async () => {
    await openRecord('src/a.py', 1000)
    await openRecord('src/b.py', 1000)
    const fetchMock = vi.spyOn(globalThis, 'fetch')

    const state = useEditorStore.getState()
    state.updateText('src/a.py', 'mine\n')
    state.focusTab('src/b.py')
    state.raiseConflict('src/b.py')
    state.dismissConflict()
    state.clearMessage()
    state.rememberViewState('src/b.py', { scrollLine: 4 })
    state.requestCloseTab('src/b.py')

    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(0)
  })
})

describe('the tree selection and the pane buffer stay separate', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // A refused open is the case that makes one shared value lie: the tree's row is
  // still selected, and nothing is on screen. The pane's `active` is the only thing
  // that says what the user is looking at. (An image extension is no longer this
  // case — it opens as its own image tab; `editorFilesImage.test.ts` covers it.)
  it('a refused open leaves the pane with no buffer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse({
          path: 'notes.md',
          size: 2048,
          mtime: 1,
          binary: true,
          truncated: false,
          encoding: 'utf-8',
          language: 'markdown',
        }),
      ),
    )

    const record = await useEditorStore.getState().openFile('notes.md')

    expect(record).toBeNull()
    expect(useEditorStore.getState().active).toBeNull()
    expect(useEditorStore.getState().open).toHaveLength(0)
    // The answer is the pane's one-line message, not a tab and not a notice.
    expect(useEditorStore.getState().message).toMatchObject({ path: 'notes.md', tone: 'info' })
    expect(useEditorStore.getState().message?.text).toBe('binary file, 2.0 kB')
    expect(useNoticesStore.getState().notices).toHaveLength(0)
  })

  it('a refused open over the cap is the server sentence', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse(
          { detail: 'File is 9000000 bytes, over the 2000000-byte cap the editor loads' },
          false,
          413,
        ),
      ),
    )

    expect(await useEditorStore.getState().openFile('huge.py')).toBeNull()
    expect(useEditorStore.getState().message?.tone).toBe('error')
    expect(useEditorStore.getState().message?.text).toContain('over the 2000000-byte cap')
    expect(useEditorStore.getState().open).toHaveLength(0)
  })
})

describe('the three buffer kinds, and what each one promises', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // A file buffer, its diff and its preview are three tabs about one path, keyed so
  // they can never overwrite each other.
  it('a diff tab and a preview tab are separate records about one path', async () => {
    await openRecord('docs/notes.md', 1000)
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const route = String(url).split('?')[0]
      if (route === '/api/fs/diff') {
        return Promise.resolve(
          jsonResponse({
            path: 'docs/notes.md',
            language: 'markdown',
            status: 'modified',
            baseline: 'head',
            repoRoot: '/repo',
            atToplevel: true,
            binary: false,
            truncated: false,
            original: 'before\n',
            modified: 'after\n',
          }),
        )
      }
      return Promise.resolve(jsonResponse(fileBody('docs/notes.md', '# Title\n', 1000)))
    })

    const diff = await useEditorStore.getState().openDiff('docs/notes.md')
    const preview = await useEditorStore.getState().openPreview('docs/notes.md')

    expect(diff?.key).toBe('diff:docs/notes.md')
    expect(preview?.key).toBe('preview:docs/notes.md')
    expect(useEditorStore.getState().open.map((item) => item.kind)).toEqual([
      'file',
      'diff',
      'preview',
    ])
    // A diff is two texts and no buffer: nothing to save, nothing to mark dirty.
    expect(diff?.original).toBe('before\n')
    expect(diff?.modified).toBe('after\n')
    // A preview is a snapshot rendered through the app's one renderer, not a live
    // buffer.
    expect(preview?.html).toContain('<h1')
    expect('dirty' in (preview ?? {})).toBe(false)
  })

  // `dirty` is the record's, computed against the baseline it was read with — not
  // the editor's own flag, which is lost when the pane reuses one model across
  // buffers. An edit that types its way back to the original clears the dot.
  it('dirty is text against the baseline, and an edit back to it clears it', async () => {
    await openRecord('src/a.py', 1000)
    const store = () => useEditorStore.getState().recordFor('src/a.py')

    useEditorStore.getState().updateText('src/a.py', 'two\n')
    expect(store()?.dirty).toBe(true)
    expect(store()?.baseline).toBe('one\n')

    useEditorStore.getState().updateText('src/a.py', 'one\n')
    expect(store()?.dirty).toBe(false)

    // The counters the diagnostics refresh debounces on rise only for a real edit.
    expect(store()?.editedAt).toBe(2)
    useEditorStore.getState().updateText('src/a.py', 'one\n')
    expect(store()?.editedAt).toBe(2)
  })

  // Each tab remembers its scroll line and caret. The state is Monaco's own, and it
  // lives in the store so a view switch and a component unmount both keep it
  // (invariant 8).
  it('each tab keeps its own view state across a switch', async () => {
    await openRecord('src/a.py', 1000)
    await openRecord('src/b.py', 1000)

    useEditorStore
      .getState()
      .rememberViewState('src/a.py', { scrollLine: 42, caret: { lineNumber: 7, column: 3 } })
    useEditorStore.getState().focusTab('src/b.py')
    expect(useEditorStore.getState().viewStateFor('src/b.py')).toBeNull()

    useEditorStore.getState().focusTab('src/a.py')
    expect(useEditorStore.getState().viewStateFor('src/a.py')).toEqual({
      scrollLine: 42,
      caret: { lineNumber: 7, column: 3 },
    })

    // A closed tab's memory goes with it: the path may come back as a different
    // checkout of a different file.
    useEditorStore.getState().closeTab('src/a.py')
    expect(useEditorStore.getState().viewStateFor('src/a.py')).toBeNull()
  })

  // A working-location switch is not a refresh: every path the strip holds is
  // relative to the root, so `src/a.py` here and `src/a.py` there are two different
  // files. All tabs close, the carets go with them, and the loss of a dirty buffer
  // is *reported* rather than negotiated.
  it('a working-location switch forgets the buffers, the carets and the prompts', async () => {
    await openRecord('src/a.py', 1000)
    await openRecord('src/b.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    useEditorStore.getState().rememberViewState('src/a.py', { scrollLine: 12 })
    useEditorStore.getState().requestDelete({ path: 'src', name: 'src', dir: true })

    useEditorStore.getState().forgetWorkspaceBuffers({ workspace: '/w/elsewhere' })

    expect(useEditorStore.getState().open).toHaveLength(0)
    expect(useEditorStore.getState().active).toBeNull()
    expect(useEditorStore.getState().deletePrompt).toBeNull()
    expect(useEditorStore.getState().viewStates).toEqual({})
    const warns = useNoticesStore.getState().notices.filter((item) => item.tone === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.text).toBe(
      'Working location switched to /w/elsewhere — 1 tab closed with unsaved changes, which are lost',
    )
    // The notice names no path: it is about the tabs, which are gone.
    expect(warns[0]?.path).toBeNull()
  })

  // A folder switch is not a refresh, and it is not a handler either: the buffers are
  // the one piece of workspace-relative state that is not a cache, so the store
  // watches the folder and forgets its own tabs. Nothing `register*`s.
  it('a folder change closes the tabs on its own', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    useNoticesStore.getState().clear()

    useWorkspaceStore.setState({ workspace: '/w/another-checkout' })

    expect(useEditorStore.getState().open).toHaveLength(0)
    expect(useEditorStore.getState().message).toBeNull()
    const warns = useNoticesStore.getState().notices.filter((item) => item.tone === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0]?.text).toContain('1 tab closed with unsaved changes')

    // A move that changes nothing asks for nothing and says nothing.
    useWorkspaceStore.setState({ workspace: '/w/another-checkout' })
    expect(useNoticesStore.getState().notices.filter((item) => item.tone === 'warn')).toHaveLength(
      1,
    )

    useWorkspaceStore.setState({ workspace: ROOT })
  })

  // A rename re-points the records and the active key, and moves nothing else: the
  // bytes did not change, so `text`, `baseline`, `dirty` and — the load-bearing one
  // — `mtime` stay as they were. That is why this is a re-key, not a close-and-reopen.
  it('a rename re-keys the records and keeps the unsaved edits and the token', async () => {
    await openRecord('src/a.py', 1000)
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const route = String(url).split('?')[0]
      if (route === '/api/fs/diff') {
        return Promise.resolve(
          jsonResponse({
            path: 'src/a.py',
            language: 'python',
            status: 'modified',
            baseline: 'head',
            repoRoot: '/repo',
            atToplevel: true,
            binary: false,
            truncated: false,
            original: 'one\n',
            modified: 'mine\n',
          }),
        )
      }
      return Promise.resolve(jsonResponse(fileBody('src/a.py', '# Title\n', 1000)))
    })
    await useEditorStore.getState().openDiff('src/a.py')
    await useEditorStore.getState().openPreview('src/a.py')

    const renamed = useEditorStore.getState().repointPath('src', 'web')

    expect(renamed).toBe(3)
    const keys = useEditorStore.getState().open.map((item) => item.key)
    expect(keys).toEqual(['web/a.py', 'diff:web/a.py', 'preview:web/a.py'])
    expect(useEditorStore.getState().active).toBe('preview:web/a.py')

    const moved = useEditorStore.getState().recordFor('web/a.py')
    expect(moved?.text).toBe('mine\n')
    expect(moved?.baseline).toBe('one\n')
    expect(moved?.dirty).toBe(true)
    expect(moved?.mtime).toBe(1000)
    expect(useEditorStore.getState().recordForKey('diff:web/a.py')?.name).toBe('a.py (diff)')
  })

  // A folder rename reaches the buffers *under* it, each of which names the full
  // path itself, and leaves a path that merely starts with the name alone.
  it('a folder rename reaches the subtree and not a name that only starts with it', async () => {
    await openRecord('src/a.py', 1000)
    await openRecord('src/core/job.py', 1000)
    await openRecord('src2/a.py', 1000)

    expect(useEditorStore.getState().repointPath('src', 'web')).toBe(2)

    expect(useEditorStore.getState().recordFor('web/a.py')).not.toBeNull()
    expect(useEditorStore.getState().recordFor('web/core/job.py')).not.toBeNull()
    expect(useEditorStore.getState().recordFor('src2/a.py')).not.toBeNull()
  })
})
