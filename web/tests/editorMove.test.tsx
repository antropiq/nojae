import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { fsStatusQuery } from '../src/shared/api/fs'
import { queryKeys } from '../src/shared/api/keys'
import { useTreeMutations } from '../src/features/editor/tree/use-tree-mutations'
import { useTreeReads } from '../src/features/editor/tree/use-tree-reads'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import { validateMoveDestination } from '../src/shared/domain/tree-names'
import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { ROOT, useTreeStore } from '../src/store/tree'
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
// The batch move flow as the client owns it: the shape of the destination field,
// **one request** for the whole set, the server's refusal in its own words, and
// above all what success does to every holder of every moved path — the open
// records, the active tab key, the tree's listings and the git marks.
//
// The route's rules (both ends of the gate, the 409s, the chat-stream refusal)
// are asserted in tests/test_editorfs_write.py; nothing here re-litigates them,
// and in particular nothing here knows the deny-list.
// ---------------------------------------------------------------------------

function entry(path: string, dir = false): FsTreeEntry {
  return {
    name: path.split('/').pop() ?? path,
    path,
    dir,
    mtime: 1000,
    ...(dir ? { children: true } : { size: 4 }),
  }
}

// The scratch tree, as the *disk* answers it: three files in `notes`, and
// `notes/archive` as the destination folder — already there, because this feature
// never makes one. A successful batch move is what flips the answer: after it, the
// three rows are listed under `notes/archive` and not under `notes`, so the
// re-lists and the reveal all read a tree that agrees with the payload the route
// sent.
function diskListing(path: string, disk: { moved: boolean }): FsTreeEntry[] {
  if (path === '') return [entry('notes', true)]
  if (path === 'notes') {
    const left = disk.moved ? [] : [entry('notes/a.md'), entry('notes/b.md'), entry('notes/c.md')]
    return [...left, entry('notes/archive', true)]
  }
  if (path === 'notes/archive') {
    return disk.moved
      ? [entry('notes/archive/a.md'), entry('notes/archive/b.md'), entry('notes/archive/c.md')]
      : []
  }
  return []
}

const THREE = ['notes/a.md', 'notes/b.md', 'notes/c.md']

const MOVED = [
  { from: 'notes/a.md', to: 'notes/archive/a.md', mtime: 1712345 },
  { from: 'notes/b.md', to: 'notes/archive/b.md', mtime: 1712345 },
  { from: 'notes/c.md', to: 'notes/archive/c.md', mtime: 1712345 },
]

let calls: RecordedCall[] = []

beforeEach(() => {
  resetTree('/work/demo')
  calls = stubTreeRoutes({ listings: (path) => diskListing(path, { moved: false }) })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

/** The tree's reads and the three writes, over the store's opened branches. */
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

/** Every request the flow issues goes through this one stub, so the counting
 * assertions (two re-lists, one git re-read, one notice) are about real calls.
 * `moveBody` is what the batch route answers. */
function stubRoutes(
  moveBody: unknown,
  { ok = true, status = 200 }: { ok?: boolean; status?: number } = {},
): void {
  const disk = { moved: false }
  calls = stubTreeRoutes({
    listings: (path) => diskListing(path, disk),
    write: (url) => {
      if (url.split('?')[0] !== '/api/fs/move-batch') return null
      if (ok) disk.moved = true
      return jsonResponse(moveBody, ok, status)
    },
  })
}

/** How many times one folder's listing was asked for. */
function listingsFor(path: string): RecordedCall[] {
  return routeCalls(calls, '/api/fs/tree').filter(
    (call) => (new URL(call.url, 'http://local').searchParams.get('path') ?? '') === path,
  )
}

async function seed(view: Flow) {
  await view.result.current.reads.load(ROOT)
  await view.result.current.reads.load('notes')
  await view.result.current.reads.load('notes/archive')
  act(() => useTreeStore.getState().setExpanded('notes', true))
  await waitFor(() => expect(view.result.current.reads.entryFor('notes/a.md')).not.toBeNull())
}

function startBatch(paths: readonly string[] = THREE, parent = 'notes'): boolean {
  return useTreeStore.getState().startMove({ paths, parent })
}

function typeDestination(value: string): void {
  act(() => useTreeStore.getState().updateMoveDestination(value))
}

describe('validateMoveDestination', () => {
  it('answers the empty field', () => {
    expect(validateMoveDestination('', { parent: 'src' })).toMatch(/destination folder is needed/i)
    expect(validateMoveDestination('   ', { parent: 'src' })).toMatch(
      /destination folder is needed/i,
    )
    expect(validateMoveDestination(null, { parent: 'src' })).toMatch(
      /destination folder is needed/i,
    )
  })

  it('refuses an absolute path and a home-relative one', () => {
    expect(validateMoveDestination('/etc', { parent: 'src' })).toMatch(
      /relative to the working location/,
    )
    expect(validateMoveDestination('~/notes', { parent: 'src' })).toMatch(
      /relative to the working location/,
    )
  })

  it('refuses any . or .. segment — stricter than the server, on purpose', () => {
    expect(validateMoveDestination('..', { parent: 'src' })).toMatch(/cannot contain \. or \.\./)
    expect(validateMoveDestination('notes/../archive', { parent: 'notes' })).toMatch(
      /cannot contain \. or \.\./,
    )
    expect(validateMoveDestination('notes/./x', { parent: 'notes' })).toMatch(
      /cannot contain \. or \.\./,
    )
    // A name that merely *starts* with the dot is a folder like any other.
    expect(validateMoveDestination('notes/..hidden', { parent: 'notes' })).toBeNull()
  })

  it('refuses a backslash and a NUL', () => {
    expect(validateMoveDestination('notes\\archive', { parent: 'notes' })).toMatch(/backslash/)
    expect(validateMoveDestination('notes\0', { parent: 'notes' })).toMatch(/that character/)
  })

  // The prefill produces this one at N=1: the field opens holding the sources' own
  // folder, so the Move button starts disabled with the reason already shown.
  it('refuses the destination that is where they already are', () => {
    expect(validateMoveDestination('notes', { parent: 'notes' })).toMatch(/already are/)
    expect(validateMoveDestination('  notes  ', { parent: 'notes' })).toMatch(/already are/)
    // The working location is a real destination for a root child.
    expect(validateMoveDestination('', { parent: '' })).toMatch(/destination folder is needed/)
  })

  it('accepts a nested destination, and a bare name (the server answers that one)', () => {
    expect(validateMoveDestination('notes/archive', { parent: 'notes' })).toBeNull()
    expect(validateMoveDestination('archive', { parent: 'notes' })).toBeNull()
    expect(validateMoveDestination('notes/.nojae/x', { parent: 'notes' })).toBeNull()
  })

  // Whether a folder is *allowed* is the server's rule: nothing here knows `.env`,
  // a locked folder or a hidden one — no copy of the deny-list.
  it('says nothing about a destination the connector policy protects', () => {
    expect(validateMoveDestination('.git', { parent: 'src' })).toBeNull()
    expect(validateMoveDestination('mcp_connectors', { parent: '' })).toBeNull()
  })

  it('has no opinion when the batch has no parent to compare against', () => {
    expect(validateMoveDestination('notes', {})).toBeNull()
  })
})

describe('the move prompt', () => {
  // The list is copied at once: the marks may have moved by the time a button is
  // pressed, and the dialog must not end up about a set that no longer exists.
  it('startMove copies the batch and prefills its parent', () => {
    const batch = { paths: ['notes/a.md', 'notes/b.md'], parent: 'notes' }
    expect(startBatch(batch.paths, batch.parent)).toBe(true)
    expect(useTreeStore.getState().movePrompt).toEqual({
      paths: ['notes/a.md', 'notes/b.md'],
      parent: 'notes',
      // The prefill is the sources' parent, workspace-relative — not a bare name
      // and never an absolute path.
      value: 'notes',
      error: null,
      busy: false,
    })

    batch.paths.length = 0
    expect(useTreeStore.getState().movePrompt?.paths).toEqual(['notes/a.md', 'notes/b.md'])
  })

  it('an empty batch opens nothing', () => {
    expect(startBatch([], 'notes')).toBe(false)
    expect(useTreeStore.getState().startMove(null)).toBe(false)
    expect(useTreeStore.getState().movePrompt).toBeNull()
  })

  it('cancelMove drops the prompt and issues nothing', async () => {
    const view = flow()
    stubRoutes({ moved: [], to_parent: 'notes/archive' })
    startBatch()
    typeDestination('notes/archive')
    act(() => useTreeStore.getState().cancelMove())
    expect(useTreeStore.getState().movePrompt).toBeNull()
    const result = await view.result.current.mutations.submitMove()
    expect(result.reason).toBe('no-prompt')
    expect(calls).toHaveLength(0)
  })
})

describe('submitMove: a refusal moves nothing', () => {
  // The field answers before the network: a shape the server would refuse anyway
  // costs no request at all.
  it('an invalid destination is answered in the field, with no request', async () => {
    const view = flow()
    stubRoutes({ moved: [] })
    startBatch()
    typeDestination('../outside')

    const result = await view.result.current.mutations.submitMove()
    expect(result.reason).toBe('invalid-destination')
    expect(useTreeStore.getState().movePrompt?.error).toMatch(/\.\./)
    expect(useTreeStore.getState().movePrompt?.value).toBe('../outside') // still editable
    expect(routeCalls(calls, '/api/fs/move-batch')).toHaveLength(0)
  })

  // The destination folder must already exist, and the server's sentence naming it
  // is what the field shows.
  it('a missing destination keeps the prompt open with the typed value and re-lists nothing', async () => {
    const view = flow()
    await seed(view)
    await useEditorStore.getState().openFile('notes/a.md')
    act(() => useTreeStore.getState().setMarked(THREE))

    stubRoutes({ detail: 'Parent folder does not exist: notes/archiv' }, { ok: false, status: 409 })
    startBatch()
    typeDestination('notes/archiv')

    const result = await view.result.current.mutations.submitMove()
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('refused')
    // The prompt is still up, holding what was typed: the fix is an edit.
    expect(useTreeStore.getState().movePrompt?.value).toBe('notes/archiv')
    expect(useTreeStore.getState().movePrompt?.error).toBe(
      'Parent folder does not exist: notes/archiv',
    )
    expect(useTreeStore.getState().movePrompt?.busy).toBe(false)
    // Nothing moved: no re-point, no re-list, no git re-read, marks intact.
    expect(useEditorStore.getState().recordFor('notes/a.md')?.path).toBe('notes/a.md')
    expect(useTreeStore.getState().marked).toEqual(THREE)
    expect(routeCalls(calls, '/api/fs/tree')).toHaveLength(0)
    // The server's sentence, in the one notice that names both ends.
    expect(useNoticesStore.getState().notices.map((item) => item.tone)).toEqual(['error'])
    expect(useNoticesStore.getState().notices[0]?.text).toBe(
      'Could not move 3 files → notes/archiv: Parent folder does not exist: notes/archiv',
    )
  })

  // A taken target answers with the {reason, path, dir} object rather than a
  // sentence — read the way a rename's refusal is read.
  it('an occupied target is phrased from the server reason', async () => {
    const view = flow()
    stubRoutes(
      { detail: { reason: 'exists', path: 'notes/archive/a.md', dir: false } },
      { ok: false, status: 409 },
    )
    startBatch()
    typeDestination('notes/archive')

    await view.result.current.mutations.submitMove()
    expect(useTreeStore.getState().movePrompt?.error).toBe(
      'notes/archive/a.md is already a file on disk',
    )
    expect(useNoticesStore.getState().notices[0]?.text).toContain('is already a file on disk')
    expect(useTreeStore.getState().movePrompt?.busy).toBe(false)
  })

  // The contract both halves agreed on: whole source paths, and a *parent* field
  // the server joins — never a target computed here.
  it('sends the paths and the destination parent, verbatim and workspace-relative', async () => {
    const view = flow()
    stubRoutes({ moved: [], to_parent: 'notes/archive' })
    startBatch()
    typeDestination('notes/archive')

    await view.result.current.mutations.submitMove()
    expect(sentBody(calls, '/api/fs/move-batch')).toEqual({
      paths: THREE,
      to_parent: 'notes/archive',
    })
  })

  // **One** request for the whole set: the all-or-nothing this feature promises
  // cannot be had from N renames fired here, the first already on disk when the
  // fifth is refused.
  it('a multi-select batch is one move-batch request, not one per file', async () => {
    const view = flow()
    stubRoutes({ moved: MOVED, to_parent: 'notes/archive' })
    startBatch()
    typeDestination('notes/archive')

    const result = await view.result.current.mutations.submitMove()
    expect(result.ok).toBe(true)
    expect(routeCalls(calls, '/api/fs/move-batch')).toHaveLength(1)
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })

  it('a second Enter while one is in flight issues one request', async () => {
    const view = flow()
    startBatch()
    typeDestination('notes/archive')

    let release: (value: Response) => void = () => {}
    const waiting = new Promise<Response>((resolve) => {
      release = resolve
    })
    calls = stubTreeRoutes({
      listings: (path) => diskListing(path, { moved: true }),
      write: () => waiting,
    })

    const first = view.result.current.mutations.submitMove()
    const second = view.result.current.mutations.submitMove()
    release(jsonResponse({ moved: [], to_parent: 'notes/archive' }))
    const [a, b] = await Promise.all([first, second])

    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(routeCalls(calls, '/api/fs/move-batch')).toHaveLength(1)
  })
})

describe('submitMove: success reconciles the batch', () => {
  // The batch's whole point on this side: it touched two listings, so two are
  // re-fetched — whatever N is. A loop that re-lists once per file passes every
  // other assertion in this file, which is why the requests are counted.
  it('re-lists two folders, not one per file', async () => {
    const view = flow()
    await seed(view)
    // Only what the flow itself asks is counted: a re-list of a folder nothing on
    // screen shows marks it stale instead, so the listings have to be on the cache
    // already — and their own requests are not the batch's.
    await queryClient.fetchQuery(fsStatusQuery(useWorkspaceStore.getState().workspace))
    stubRoutes({ moved: MOVED, to_parent: 'notes/archive' })
    startBatch()
    typeDestination('notes/archive')

    const result = await view.result.current.mutations.submitMove()
    expect(result.ok).toBe(true)
    expect(listingsFor('notes')).toHaveLength(1)
    expect(listingsFor('notes/archive')).toHaveLength(1)
    expect(routeCalls(calls, '/api/fs/tree')).toHaveLength(2)
    // The batch is spent, and confirmed once.
    expect(useTreeStore.getState().marked).toEqual([])
    expect(useTreeStore.getState().markAnchor).toBeNull()
    expect(useTreeStore.getState().movePrompt).toBeNull()
    expect(useNoticesStore.getState().notices.map((item) => item.tone)).toEqual(['ok'])
    expect(useNoticesStore.getState().notices[0]?.text).toBe('Moved 3 files → notes/archive')
    // The marks are re-read once for the whole batch.
    expect(
      queryClient.getQueryState(queryKeys.fsStatus(useWorkspaceStore.getState().workspace))
        ?.isInvalidated,
    ).toBe(true)
  })

  // The user-visible loop: the rows move, the tab follows, and the buffer is the
  // same buffer — its unsaved work about to go to the *new* path.
  it('re-points an open buffer, keeps it dirty, and reveals the last moved row', async () => {
    const view = flow()
    await seed(view)
    await useEditorStore.getState().openFile('notes/b.md')
    useEditorStore.getState().updateText('notes/b.md', 'mine\n')
    expect(useEditorStore.getState().active).toBe('notes/b.md')
    act(() => useTreeStore.getState().setMarked(THREE))

    stubRoutes({ moved: MOVED, to_parent: 'notes/archive' })
    startBatch()
    typeDestination('notes/archive')

    const result = await view.result.current.mutations.submitMove()
    expect(result.ok).toBe(true)
    const record = useEditorStore.getState().recordFor('notes/archive/b.md')
    expect(record?.path).toBe('notes/archive/b.md')
    expect(record?.key).toBe('notes/archive/b.md')
    expect(record?.text).toBe('mine\n')
    expect(record?.dirty).toBe(true)
    expect(useEditorStore.getState().active).toBe('notes/archive/b.md')

    // The destination is open so the rows that went there are visible, and the eye
    // is sent to the last moved one.
    expect(useTreeStore.getState().expanded['notes/archive']).toBe(true)
    await waitFor(() => expect(useTreeStore.getState().focused).toBe('notes/archive/c.md'))

    // The next save goes to the new path, with the buffer's own token.
    calls = stubTreeRoutes({
      listings: (path) => diskListing(path, { moved: true }),
      write: (_url, init) =>
        init?.method === 'PUT'
          ? jsonResponse({ path: 'notes/archive/b.md', size: 5, mtime: 2000 })
          : null,
    })
    const saved = await useEditorStore.getState().saveFile('notes/archive/b.md')
    expect(saved.ok).toBe(true)
    expect(sentBody(calls, '/api/fs/file')).toEqual({
      path: 'notes/archive/b.md',
      text: 'mine\n',
      ifUnmodifiedSince: 1000,
    })
    expect(useEditorStore.getState().recordFor('notes/archive/b.md')?.dirty).toBe(false)
  })

  // The single move is the N=1 case of this flow, not a second one.
  it('a batch of one is the same flow, with a singular notice', async () => {
    const view = flow()
    await seed(view)
    stubRoutes({ moved: [MOVED[0]], to_parent: 'notes/archive' })
    expect(startBatch(['notes/a.md'], 'notes')).toBe(true)
    typeDestination('notes/archive')

    const result = await view.result.current.mutations.submitMove()
    expect(result.ok).toBe(true)
    expect(useNoticesStore.getState().notices.map((item) => item.text)).toEqual([
      'Moved 1 file → notes/archive',
    ])
  })
})
