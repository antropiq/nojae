import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { fsStatusQuery } from '../src/shared/api/fs'
import { queryKeys } from '../src/shared/api/keys'
import { TreeNameInput } from '../src/features/editor/tree/TreeNameInput'
import { useTreeMutations } from '../src/features/editor/tree/use-tree-mutations'
import { useTreeReads } from '../src/features/editor/tree/use-tree-reads'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import {
  renameTargetOf,
  validateRenameTarget,
  validateTreeName,
} from '../src/shared/domain/tree-names'
import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { ROOT, useTreeStore, type TreeEditing } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  jsonResponse,
  resetTree,
  routeCalls,
  sentBody,
  stubTreeRoutes,
  type RecordedCall,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The rename/move flow as the client owns it: the shape of a typed target (per
// mode — a rename may name a *path*), one request per submitted value, the
// server's refusal shown in its own words, and above all what success does to
// every holder of the old path: the open records, the active tab key, the diff
// tab's key and the tree's listings.
//
// The route's rules — both ends of the gate, the 409s, the streaming refusal —
// are asserted server-side in tests/test_editorfs_write.py; nothing here
// re-litigates them, and in particular nothing here knows the deny-list.
// ---------------------------------------------------------------------------

const TREE: Record<string, FsTreeEntry[]> = {
  '': [
    { name: 'src', path: 'src', dir: true, children: true, mtime: 1000 },
    { name: 'src2', path: 'src2', dir: true, children: false, mtime: 1000 },
  ],
  src: [{ name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 }],
  src2: [],
}

let calls: RecordedCall[] = []

beforeEach(() => {
  resetTree('/work/demo')
  calls = stubTreeRoutes({ listings: (path) => TREE[path] ?? [] })
})

// No vitest globals, so Testing Library does not register its own cleanup.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

/** The tree's reads and the three writes, over the store's opened branches — the
 * pair the navigator holds. */
function flow() {
  return renderHook(
    () => {
      const reads = useTreeReads(
        useWorkspaceStore.getState().workspace,
        useTreeStore((state) => state.expanded),
        useTreeStore((state) => state.limits),
      )
      return { reads, mutations: useTreeMutations(reads) }
    },
    { wrapper: Providers },
  )
}

type Flow = ReturnType<typeof flow>

/** The listings the tree asked for, as folder paths. */
function listed(): string[] {
  return routeCalls(calls, '/api/fs/tree').map(
    (call) => new URL(call.url, 'http://local').searchParams.get('path') ?? '',
  )
}

async function seed(view: Flow) {
  await view.result.current.reads.load(ROOT)
  await view.result.current.reads.load('src')
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(view.result.current.reads.entryFor('src/a.py')).not.toBeNull())
}

/** Open a buffer through the store, so the record is the real one. */
async function openRecord(path: string): Promise<void> {
  await useEditorStore.getState().openFile(path)
}

function pending(): TreeEditing {
  const editing = useTreeStore.getState().editing
  if (!editing) throw new Error('no name input is open')
  return editing
}

function startRename(view: Flow, path: string): void {
  act(() => useTreeStore.getState().startRename(path, view.result.current.reads.entryFor))
}

/** Answers `POST /api/fs/rename`, and optionally the listings a rename leaves
 * behind. A function answers the listing at request time, which is how a case
 * makes the disk change between two listings. */
function stubRename(
  body: unknown,
  {
    ok = true,
    status = 200,
    listings = {},
  }: {
    ok?: boolean
    status?: number
    listings?: Record<string, FsTreeEntry[] | (() => FsTreeEntry[])>
  } = {},
): void {
  calls = stubTreeRoutes({
    listings: (path) => {
      const answer = listings[path]
      if (!answer) return TREE[path] ?? []
      return typeof answer === 'function' ? answer() : answer
    },
    write: (url) =>
      url.split('?')[0] === '/api/fs/rename' ? jsonResponse(body, ok, status) : null,
  })
}

describe('validateRenameTarget: the shape half, per mode', () => {
  it('a bare name stays in the row folder, a path is taken as given', () => {
    expect(validateRenameTarget('b.py', { from: 'src/a.py', parent: 'src' })).toBeNull()
    expect(validateRenameTarget('src2/a.py', { from: 'src/a.py', parent: 'src' })).toBeNull()
    expect(renameTargetOf('b.py', 'src')).toBe('src/b.py')
    expect(renameTargetOf('src2/a.py', 'src')).toBe('src2/a.py')
  })

  // The rule that separates the two modes: a create forbids the slash, a rename
  // *needs* it — that is how a move is typed.
  it('allows a slash where a create forbids one', () => {
    expect(validateTreeName('src2/a.py')).toMatch(/slash/)
    expect(validateRenameTarget('src2/a.py', { from: 'src/a.py', parent: 'src' })).toBeNull()
  })

  it('still refuses the shapes that cannot be a path', () => {
    const from = 'src/a.py'
    expect(validateRenameTarget('', { from, parent: 'src' })).toMatch(/name is needed/)
    expect(validateRenameTarget('../escape.py', { from, parent: 'src' })).toMatch(/\.\./)
    expect(validateRenameTarget('src/../x.py', { from, parent: 'src' })).toMatch(/\.\./)
    expect(validateRenameTarget('/etc/x', { from, parent: 'src' })).toMatch(/relative/)
    expect(validateRenameTarget('~/x', { from, parent: 'src' })).toMatch(/relative/)
    expect(validateRenameTarget('a\\b', { from, parent: 'src' })).toMatch(/backslash/)
  })

  it('refuses the no-ops locally, saving the round trip', () => {
    expect(validateRenameTarget('a.py', { from: 'src/a.py', parent: 'src' })).toMatch(/already/)
    expect(validateRenameTarget('src/a.py', { from: 'src/a.py', parent: 'src' })).toMatch(/already/)
    expect(validateRenameTarget('src/sub/a.py', { from: 'src', parent: '' })).toMatch(
      /inside itself/,
    )
  })

  // The sibling whose name *starts with* the same string is not a descendant.
  it('allows a similar-named sibling target', () => {
    expect(validateRenameTarget('src2', { from: 'src', parent: '' })).toBeNull()
    expect(validateRenameTarget('src/sub2', { from: 'src/sub', parent: 'src' })).toBeNull()
  })

  // Nothing here knows `.env` or `mcp_connectors/`: that answer is the server's.
  it('says nothing about a target the connector policy protects', () => {
    expect(validateRenameTarget('.env', { from: 'a.py', parent: '' })).toBeNull()
    expect(validateRenameTarget('mcp_connectors/x.py', { from: 'a.py', parent: '' })).toBeNull()
  })
})

describe('repointPath: every holder of the old path', () => {
  it('updates path, key and name of the file record', async () => {
    await openRecord('src/a.py')
    expect(useEditorStore.getState().repointPath('src/a.py', 'src/b.py')).toBe(1)

    const record = useEditorStore.getState().recordFor('src/b.py')
    expect(record).not.toBeNull()
    expect(record?.path).toBe('src/b.py')
    expect(record?.key).toBe('src/b.py')
    expect(record?.name).toBe('b.py')
    expect(useEditorStore.getState().recordFor('src/a.py')).toBeNull()
    expect(useEditorStore.getState().open).toHaveLength(1)
  })

  it('re-keys the diff tab of the same file and keeps its kind', async () => {
    await openRecord('src/a.py')
    await useEditorStore.getState().openDiff('src/a.py')

    useEditorStore.getState().repointPath('src/a.py', 'src/b.py')

    const diff = useEditorStore.getState().diffRecordFor('src/b.py')
    expect(diff?.kind).toBe('diff')
    expect(diff?.key).toBe('diff:src/b.py')
    expect(diff?.path).toBe('src/b.py')
    expect(diff?.name).toBe('b.py (diff)')
    // The two tabs about one path are still two tabs, not one overwritten.
    expect(useEditorStore.getState().open.map((item) => item.key)).toEqual([
      'src/b.py',
      'diff:src/b.py',
    ])
  })

  it('rewrites the records under a renamed folder, and not a name that only starts with it', async () => {
    await openRecord('src/a.py')
    await openRecord('src/core/job.py')
    await openRecord('src2/a.py')

    useEditorStore.getState().repointPath('src', 'web')

    expect(useEditorStore.getState().open.map((item) => item.path)).toEqual([
      'web/a.py',
      'web/core/job.py',
      'src2/a.py',
    ])
    expect(useEditorStore.getState().open.map((item) => item.key)).toEqual([
      'web/a.py',
      'web/core/job.py',
      'src2/a.py',
    ])
    expect(useEditorStore.getState().open.map((item) => item.name)).toEqual([
      'a.py',
      'job.py',
      'a.py',
    ])
  })

  it('the active tab follows the key, so the pane keeps its buffer', async () => {
    await openRecord('src/a.py')
    await openRecord('src/core/job.py')
    useEditorStore.getState().focusTab('src/a.py')
    expect(useEditorStore.getState().active).toBe('src/a.py')

    useEditorStore.getState().repointPath('src', 'web')

    expect(useEditorStore.getState().active).toBe('web/a.py')
    expect(useEditorStore.getState().recordForKey('web/a.py')?.path).toBe('web/a.py')
  })

  it('leaves text, baseline, dirty and mtime untouched', async () => {
    await openRecord('src/a.py')
    useEditorStore.getState().updateText('src/a.py', 'mine\n')

    useEditorStore.getState().repointPath('src/a.py', 'src/b.py')

    // The real end-to-end claim: a dirty buffer stays dirty, is not stale, and its
    // save token is still the disk's truth at the new path.
    const record = useEditorStore.getState().recordFor('src/b.py')
    expect(record?.text).toBe('mine\n')
    expect(record?.baseline).toBe('# Title\n')
    expect(record?.dirty).toBe(true)
    expect(record?.mtime).toBe(1000)
    expect(record?.stale).toBe(false)
    expect(record?.deleted).toBe(false)
  })

  // The notice stack holds paths too, and the two kinds of notice answer a move
  // differently: a *refusal* is about a buffer the user still holds, so it follows
  // it to the new path; a *confirmation* names where a past mutation happened, a
  // path the move just un-named, so it goes away rather than lying.
  it('moves a refusal to the new path, and drops a confirmation of the old one', async () => {
    await openRecord('src/a.py')
    useNoticesStore.getState().notice('error', 'Could not save src/a.py: refused', 'src/a.py')
    useNoticesStore.getState().notice('ok', 'Created src/a.py', 'src/a.py')

    useEditorStore.getState().repointPath('src/a.py', 'src/b.py')

    expect(useNoticesStore.getState().notices.map((item) => item.tone)).toEqual(['error'])
    expect(useEditorStore.getState().refusalFor('src/b.py')?.text).toBe(
      'Could not save src/a.py: refused',
    )
    expect(useEditorStore.getState().refusalFor('src/a.py')).toBeNull()
  })

  it('ignores a no-op and unrelated records', async () => {
    await openRecord('src/a.py')
    expect(useEditorStore.getState().repointPath('src/a.py', 'src/a.py')).toBe(0)
    expect(useEditorStore.getState().repointPath('other', 'elsewhere')).toBe(0)
    expect(useEditorStore.getState().recordFor('src/a.py')?.key).toBe('src/a.py')
  })
})

describe('the rename flow: the request and what success does to the tree', () => {
  // The input opens where the row is, prefilled with its name: the fix to a
  // refusal is an edit, and the caret starts on the part people change.
  it('startRename prefills the current name in the row listing', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    expect(useTreeStore.getState().editing).toEqual({
      mode: 'rename',
      path: 'src/a.py',
      parent: 'src',
      isDir: false,
      value: 'a.py',
      error: null,
    })
    expect(useTreeStore.getState().expanded.src).toBe(true)
  })

  it('submitting a bare name sends the joined target path', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('b.py'))
    stubRename({ from: 'src/a.py', to: 'src/b.py', dir: false, size: 4, mtime: 1000 })

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    expect(sentBody(calls, '/api/fs/rename')).toEqual({ from: 'src/a.py', to: 'src/b.py' })
  })

  it('a typed path is sent as the move it means', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('src2/a.py'))
    stubRename({ from: 'src/a.py', to: 'src2/a.py', dir: false, size: 4, mtime: 1000 })

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    expect(sentBody(calls, '/api/fs/rename')).toEqual({ from: 'src/a.py', to: 'src2/a.py' })
  })

  it('an invalid target is answered in the row, with no request at all', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('../escape.py'))

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.reason).toBe('invalid-name')
    expect(useTreeStore.getState().editing?.error).toMatch(/\.\./)
    expect(useTreeStore.getState().editing?.value).toBe('../escape.py') // still editable
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })

  it('a refusal keeps every record pointing at the old path', async () => {
    const view = flow()
    await seed(view)
    await openRecord('src/a.py')
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('.env'))
    stubRename(
      {
        detail:
          'Path is refused by the connector path policy: a secrets/config file ' +
          "(its name starts with '.env') (connectors never write to it)",
      },
      { ok: false, status: 422 },
    )

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.reason).toBe('refused')
    const record = useEditorStore.getState().recordFor('src/a.py')
    expect(record?.path).toBe('src/a.py')
    expect(record?.key).toBe('src/a.py')
    // The refusal is the server's sentence, in the row, and the input is open.
    expect(useTreeStore.getState().editing?.error).toContain('connector path policy')
    // The same sentence in the notice stack, naming both ends of the move that did
    // not happen — keyed by the *target* the request carried, not the row.
    expect(useNoticesStore.getState().notices[0]?.text).toBe(
      'Could not rename src/a.py → src/.env: ' +
        'Path is refused by the connector path policy: a secrets/config file ' +
        "(its name starts with '.env') (connectors never write to it)",
    )
    expect(useNoticesStore.getState().notices[0]?.path).toBe('src/.env')
  })

  it('a 409 on a taken target is phrased from the server reason', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('taken.py'))
    stubRename(
      { detail: { reason: 'exists', path: 'src/taken.py', dir: false } },
      { ok: false, status: 409 },
    )

    await view.result.current.mutations.submitRename(pending())
    expect(useTreeStore.getState().editing?.error).toBe('src/taken.py is already a file on disk')
  })

  // The user-visible loop in one assertion: the row moves, the tab follows, and the
  // buffer is the same buffer.
  it('success re-points the buffer, re-lists the folder and reveals the row', async () => {
    const view = flow()
    await seed(view)
    await queryClient.fetchQuery(fsStatusQuery(useWorkspaceStore.getState().workspace))
    await openRecord('src/a.py')
    useEditorStore.getState().updateText('src/a.py', 'mine\n')
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('b.py'))
    stubRename(
      { from: 'src/a.py', to: 'src/b.py', dir: false, size: 4, mtime: 1000 },
      {
        listings: { src: [{ name: 'b.py', path: 'src/b.py', dir: false, size: 4, mtime: 1000 }] },
      },
    )

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    const record = useEditorStore.getState().recordFor('src/b.py')
    expect(record?.path).toBe('src/b.py')
    expect(record?.dirty).toBe(true)
    expect(record?.text).toBe('mine\n')
    expect(useEditorStore.getState().active).toBe('src/b.py')
    expect(useTreeStore.getState().editing).toBeNull()
    // The row the eye is sent to exists in the re-listed folder, and it has focus.
    await waitFor(() => expect(view.result.current.reads.entryFor('src/b.py')).not.toBeNull())
    expect(useTreeStore.getState().focused).toBe('src/b.py')
    // The git marks are re-read (one invalidation for the whole move), and the news
    // is one line naming both ends. The marks are a cached read FE-33 owns, so the
    // assertion is the invalidation of its key, not a request this flow would make
    // with nobody watching.
    expect(
      queryClient.getQueryState(queryKeys.fsStatus(useWorkspaceStore.getState().workspace))
        ?.isInvalidated,
    ).toBe(true)
    expect(useNoticesStore.getState().notices.map((item) => item.text)).toEqual([
      'Renamed src/a.py → src/b.py',
    ])

    // The next save goes to the new path, with the buffer's own token.
    calls = stubTreeRoutes({
      listings: (path) => TREE[path] ?? [],
      write: (_url, init) =>
        init?.method === 'PUT' ? jsonResponse({ path: 'src/b.py', size: 5, mtime: 2000 }) : null,
    })
    const saved = await useEditorStore.getState().saveFile('src/b.py')
    expect(saved.ok).toBe(true)
    expect(sentBody(calls, '/api/fs/file')).toEqual({
      path: 'src/b.py',
      text: 'mine\n',
      ifUnmodifiedSince: 1000,
    })
    expect(useEditorStore.getState().recordFor('src/b.py')?.dirty).toBe(false)
  })

  it('a renamed folder is dropped from the cache and re-opened under its new name', async () => {
    const view = flow()
    await seed(view)
    // A stale descendant branch is exactly what `dropBranch` exists to remove.
    act(() => useTreeStore.getState().setExpanded('src/core', true))
    await view.result.current.reads.load('src/core')

    startRename(view, 'src')
    act(() => useTreeStore.getState().updateEditingValue('web'))
    stubRename(
      { from: 'src', to: 'web', dir: true, size: 0, mtime: 1000 },
      {
        listings: {
          '': [{ name: 'web', path: 'web', dir: true, children: true, mtime: 1000 }],
          web: [{ name: 'a.py', path: 'web/a.py', dir: false, size: 4, mtime: 1000 }],
        },
      },
    )

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    // The old keys are gone from the tree's view of the world.
    expect(useTreeStore.getState().expanded.src).toBeUndefined()
    expect(useTreeStore.getState().expanded['src/core']).toBeUndefined()
    // …and the branch that was open comes back under the new name.
    expect(useTreeStore.getState().expanded.web).toBe(true)
    expect(useTreeStore.getState().focused).toBe('web')
    // A folder is never published as a file selection: that would ask the pane to
    // open a folder.
    expect(useTreeStore.getState().selected).toBeNull()
  })

  // The subtree rule: a folder the user was looking at re-appears with its
  // children; one they had left closed stays closed.
  it('a folder that was closed stays closed under its new name', async () => {
    const view = flow()
    await seed(view)
    // Listed but *collapsed* — the case the rule is about: its children are not on
    // screen, so they must not be pushed open by a rename.
    act(() => useTreeStore.getState().setExpanded('src', false))

    startRename(view, 'src')
    act(() => useTreeStore.getState().updateEditingValue('web'))
    stubRename(
      { from: 'src', to: 'web', dir: true, size: 0, mtime: 1000 },
      {
        listings: { '': [{ name: 'web', path: 'web', dir: true, children: true, mtime: 1000 }] },
      },
    )

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    expect(useTreeStore.getState().expanded.web).toBeUndefined()
    expect(useTreeStore.getState().focused).toBe('web')
  })

  // The row a move can sort off-screen: the renamed file is not in the cached
  // listing under either old or new name, and `reveal`'s one re-list is what puts
  // it back — no second mechanism for finding a moved row.
  it('a move the cached listing knows nothing about is found by the reveal re-list', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('src/b-name-later.py'))
    stubRename(
      { from: 'src/a.py', to: 'src/b-name-later.py', dir: false, size: 4, mtime: 1000 },
      {
        // The re-list of `src` right after the move still does not carry the new name
        // (stale on the server's side too); it is *reveal's* forced re-list that
        // answers it, one call later.
        listings: {
          src: () =>
            listed().filter((path) => path === 'src').length <= 1
              ? [{ name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 }]
              : [
                  {
                    name: 'b-name-later.py',
                    path: 'src/b-name-later.py',
                    dir: false,
                    size: 4,
                    mtime: 1000,
                  },
                ],
        },
      },
    )

    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.ok).toBe(true)
    await waitFor(() =>
      expect(view.result.current.reads.entryFor('src/b-name-later.py')).not.toBeNull(),
    )
    expect(useTreeStore.getState().focused).toBe('src/b-name-later.py')
  })

  it('a second Enter while one is in flight issues one request', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')
    act(() => useTreeStore.getState().updateEditingValue('b.py'))

    let release: (value: Response) => void = () => {}
    const waiting = new Promise<Response>((resolve) => {
      release = resolve
    })
    calls = stubTreeRoutes({
      listings: (path) => TREE[path] ?? [],
      write: () => waiting,
    })

    const first = view.result.current.mutations.submitRename(pending())
    const second = view.result.current.mutations.submitRename(pending())
    release(jsonResponse({ from: 'src/a.py', to: 'src/b.py', dir: false, size: 4, mtime: 1 }))
    const [a, b] = await Promise.all([first, second])

    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(1)
  })

  // The one name input has two modes, and the wrong flow must never answer one.
  it('submitting a create-mode input never reaches the rename route', async () => {
    const view = flow()
    act(() => useTreeStore.getState().startCreate(ROOT, false, () => null))
    act(() => useTreeStore.getState().updateEditingValue('x.py'))
    const result = await view.result.current.mutations.submitRename(pending())
    expect(result.reason).toBe('no-input')
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })

  // The input is the affordance: Enter runs the flow that owns the mode, and the
  // refusal lands under the caret rather than elsewhere.
  it('the name input runs the rename flow and answers a no-op without a request', async () => {
    const view = flow()
    await seed(view)
    startRename(view, 'src/a.py')

    render(
      <Providers>
        <TreeNameInput taken={['a.py']} onSubmit={view.result.current.mutations.submitName} />
      </Providers>,
    )
    const field = document.querySelector('[data-testid="tree-name-input"]') as HTMLInputElement
    await waitFor(() => expect(field.value).toBe('a.py'))

    fireEvent.change(field, { target: { value: 'src/a.py' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    // The no-op is answered by the shape rule, so the route is never asked.
    const line = () => document.querySelector('[data-testid="tree-name-input-error"]')
    await waitFor(() => expect(line()?.textContent ?? '').toMatch(/already/))
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })
})
