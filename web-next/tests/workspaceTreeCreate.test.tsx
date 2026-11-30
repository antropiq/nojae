import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { TREE_PAGE_SIZE, TREE_PAGE_STEP } from '../src/shared/domain/tree-rows'
import { validateTreeName } from '../src/features/editor/tree/tree-name-rules'
import { TreeNameInput } from '../src/features/editor/tree/TreeNameInput'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import { useTreeReads } from '../src/features/editor/tree/use-tree-reads'
import { ROOT, useTreeStore, type Lookup } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import { callsTo, demoListings, resetTree, stubTreeRoutes, type Disk } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The create flow as the *tree* owns it: the shape half of the name answer, the
// inline input's state, and what a refresh costs.
//
// The request itself — `POST /api/fs/create`, the server's refusal shown in its own
// words, the new file opening as a tab — is FE-32's, and the route's rules (the
// write gate, the 409 on a taken name, the streaming refusal) are asserted
// server-side in tests/test_editorfs_write.py. Nothing here re-litigates them, and
// in particular nothing here knows the deny-list.
// ---------------------------------------------------------------------------

const disk: Disk = { extra: false }
let calls: { url: string; method: string }[] = []

beforeEach(() => {
  disk.extra = false
  resetTree('/work/machine/demo')
  calls = stubTreeRoutes({ listings: demoListings(disk) })
})

// No vitest globals, so Testing Library does not register its own cleanup: without
// this, the previous case's hook stays mounted and keeps issuing its own reads.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The tree reads over the store's opened branches, as the navigator runs them. */
function renderTree() {
  return renderHook(
    () =>
      useTreeReads(
        useWorkspaceStore.getState().workspace,
        useTreeStore((state) => state.expanded),
        useTreeStore((state) => state.limits),
      ),
    { wrapper: Providers },
  )
}

function expand(path: string) {
  act(() => useTreeStore.getState().setExpanded(path, true))
}

/** The entry a path refers to, through the reads the hook owns. */
function lookupOf(view: { result: { current: ReturnType<typeof useTreeReads> } }): Lookup {
  return view.result.current.entryFor
}

async function seedTree() {
  const view = renderTree()
  await view.result.current.load(ROOT)
  expand('src')
  await view.result.current.load('src')
  await waitFor(() => expect(view.result.current.entryFor('src/a.py')).not.toBeNull())
  return view
}

describe('validateTreeName: the shape half of the answer', () => {
  it('accepts an ordinary name', () => {
    expect(validateTreeName('notes.py')).toBeNull()
    expect(validateTreeName('  spaced.py  ')).toBeNull()
  })

  it('rejects the shapes that cannot be a name', () => {
    expect(validateTreeName('')).toMatch(/name is needed/)
    expect(validateTreeName('a/b')).toMatch(/slash/)
    expect(validateTreeName('a\\b')).toMatch(/backslash/)
    expect(validateTreeName('.')).toMatch(/not a name/)
    expect(validateTreeName('..')).toMatch(/not a name/)
    expect(validateTreeName('x\0y')).toMatch(/that character/)
  })

  it('rejects a name the listing already shows', () => {
    expect(validateTreeName('README.md', { taken: ['README.md', 'src'] })).toMatch(
      /already in this folder/,
    )
  })

  // The other half is the server's, so nothing here knows about `.env` or
  // `mcp_connectors/`: a protected name is *not* rejected locally.
  it('says nothing about a name the connector policy protects', () => {
    expect(validateTreeName('.env')).toBeNull()
    expect(validateTreeName('id_rsa.pem')).toBeNull()
  })

  // A rename may spell a path, because that is how a move is typed — exactly the
  // character the create rule forbids.
  it('allows a slash where a create forbids one', () => {
    expect(validateTreeName('src2/a.py')).toMatch(/slash/)
    expect(validateTreeName('src2/a.py', { allowPath: true })).toBeNull()
  })
})

describe('the create input: the tree store half', () => {
  it('startCreate opens the parent, takes the focus and puts a pending name in state', async () => {
    const view = await seedTree()
    expect(useTreeStore.getState().startCreate('src', true, lookupOf(view))).toBe(true)

    expect(useTreeStore.getState().expanded.src).toBe(true)
    expect(useTreeStore.getState().focused).toBe('src')
    // `mode` says which of the two flows owns the one name input; for `startCreate`
    // it is always 'create'.
    expect(useTreeStore.getState().editing).toEqual({
      mode: 'create',
      parent: 'src',
      isDir: true,
      value: '',
      error: null,
    })
  })

  it('a parent that is not a folder is refused, and opens nothing', async () => {
    const view = await seedTree()
    expect(useTreeStore.getState().startCreate('notes.md', false, lookupOf(view))).toBe(false)
    expect(useTreeStore.getState().editing).toBeNull()
  })

  it('a typing round-trip clears the previous refusal', () => {
    useTreeStore.getState().startCreate(ROOT, false, () => null)
    useTreeStore.getState().setEditingError('nope')
    expect(useTreeStore.getState().editing?.error).toBe('nope')
    useTreeStore.getState().updateEditingValue('a')
    expect(useTreeStore.getState().editing?.value).toBe('a')
    expect(useTreeStore.getState().editing?.error).toBeNull()
  })

  it('Escape-style cancel drops the input', () => {
    useTreeStore.getState().startCreate(ROOT, false, () => null)
    useTreeStore.getState().cancelEditing()
    expect(useTreeStore.getState().editing).toBeNull()
  })

  // The root row is not a rename candidate: there is no listing above it to type a
  // new name into, and the working location has no name of its own.
  it('startRename prefills the row and opens the listing that shows it', async () => {
    const view = await seedTree()
    const entryFor = lookupOf(view)
    expect(useTreeStore.getState().startRename('src/a.py', entryFor)).toBe(true)
    expect(useTreeStore.getState().editing).toEqual({
      mode: 'rename',
      path: 'src/a.py',
      parent: 'src',
      isDir: false,
      value: 'a.py',
      error: null,
    })
    expect(useTreeStore.getState().startRename(ROOT, entryFor)).toBe(false)
    expect(useTreeStore.getState().startRename('gone.py', entryFor)).toBe(false)
  })
})

describe('the tree reads: what a refresh costs', () => {
  it('a folder is listed once, on first expand, and never again on its own', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    const rootCalls = callsTo(calls, '/api/fs/tree?path=&')

    expand('src')
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))
    expect(callsTo(calls, '/api/fs/tree?path=src')).toBe(1)

    // The listing is cached: asking again costs nothing.
    await view.result.current.load('src')
    expect(callsTo(calls, '/api/fs/tree?path=src')).toBe(1)
    expect(callsTo(calls, '/api/fs/tree?path=&')).toBe(rootCalls)
  })

  // `refreshBranch` is what a mutation pays: one folder, not the whole tree.
  it('refreshBranch re-lists one folder only', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    expand('src')
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))

    const before = calls.length
    await view.result.current.refreshBranch('src')
    await waitFor(() => expect(calls.length).toBe(before + 1))
    expect(calls.at(-1)?.url).toContain('/api/fs/tree?path=src')
    // The root was not asked for again.
    expect(callsTo(calls.slice(before), '/api/fs/tree?path=&')).toBe(0)
  })

  // A refresh is not a collapse: the folders it re-lists are the ones the user had
  // opened, and they stay open.
  it('refresh re-lists every open folder and leaves the branches open', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    expand('src')
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))

    const before = calls.length
    await view.result.current.refresh()
    await waitFor(() => expect(calls.length).toBe(before + 2))
    expect(useTreeStore.getState().expanded.src).toBe(true)
    expect(view.result.current.visiblePaths).toContain('src/a.py')
  })

  // A directory row's `children` flag comes from its *parent's* listing and means
  // "expanding will show something", so creating the first file inside a folder
  // leaves that row still claiming it has nothing to expand.
  it('refreshListingOfParent re-lists only when the flag would lie', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    expand('src')
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))

    // `src` already says it has children, so nothing above it needs re-listing.
    const before = calls.length
    await view.result.current.refreshListingOfParent('src/a.py')
    expect(calls.length).toBe(before)

    // A folder whose row says `children: false` does: the listing that *holds the
    // row* is the one that is wrong.
    const empty = renderTree()
    await waitFor(() => expect(empty.result.current.entryFor('empty')?.children).toBe(false))
    expand('empty')
    await waitFor(() => expect(empty.result.current.visiblePaths).toContain('empty'))
    const beforeEmpty = calls.length
    await empty.result.current.refreshListingOfParent('empty/a.py')
    await waitFor(() => expect(calls.length).toBe(beforeEmpty + 1))
    expect(calls.at(-1)?.url).toContain('/api/fs/tree?path=&')
  })

  // The tree is lazy, so a revealed row usually does not exist yet: every listing on
  // the way down is fetched and every branch opened.
  it('reveal lists the branches down to a file, and says when it cannot', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))

    expect(await view.result.current.reveal('src/a.py')).toBe(true)
    await waitFor(() => expect(view.result.current.entryFor('src/a.py')).not.toBeNull())
    // The branch the row lives in is open, so the revealed row is on screen.
    expect(view.result.current.visiblePaths).toContain('src/a.py')

    expect(await view.result.current.reveal('src/gone.py')).toBe(false)
    // A segment that is not a folder means the listings and the buffers disagree.
    expect(await view.result.current.reveal('notes.md/inner.py')).toBe(false)
  })

  it('a listing the server refused is a sentence, not an empty folder', async () => {
    stubTreeRoutes({ listings: demoListings(disk) })
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))

    // The folder's own listing is the one that breaks: the server answers a request
    // for a file with 400 and its own sentence.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.includes('/api/fs/tree?path=src')) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ detail: 'Path is a file, not a directory: src' }),
          } as Response
        }
        return { ok: true, status: 200, json: async () => ({}) } as Response
      }),
    )
    expand('src')

    await waitFor(() => expect(view.result.current.listingFor('src').error).toBeTruthy())
    expect(view.result.current.listingFor('src').error).toBe('Path is a file, not a directory: src')
    // The refusal is kept apart from "the folder is empty": the entries are empty,
    // but the row says why.
    expect(view.result.current.listingFor('src').entries).toHaveLength(0)
    // And the tree's own line carries it, so a collapsed branch cannot hide it.
    expect(view.result.current.error).toBe('Path is a file, not a directory: src')
  })

  // A new working location: the paths this tree holds stop meaning anything, so the
  // opened branches go with them and the listings are asked under a new key.
  it('a folder change re-keys every listing and forgets the opened branches', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    expand('src')
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))

    act(() => useWorkspaceStore.setState({ workspace: '/other/place' }))
    await waitFor(() =>
      expect(decodeURIComponent(calls.at(-1)?.url ?? '')).toContain('workspace=/other/place'),
    )
    expect(useTreeStore.getState().expanded).toEqual({ '': true })
    expect(useTreeStore.getState().focused).toBe(ROOT)
    await waitFor(() => expect(view.result.current.rootLabel).toBe('place'))
  })
})

// The inline name row as the user meets it: the shape answer arrives without a
// request, the refusal sits under the caret, Escape drops the input, and the row
// belongs to the listing the name goes into. The request itself is FE-32's.
describe('the inline name row', () => {
  function startCreateIn(path: string, entryFor: Lookup) {
    act(() => useTreeStore.getState().startCreate(path, false, entryFor))
  }

  it('refuses a name the listing already shows, without asking the server', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    startCreateIn(ROOT, view.result.current.entryFor)

    render(
      <Providers>
        <TreeNameInput taken={['notes.md', 'todo.txt']} />
      </Providers>,
    )
    const field = screen.getByTestId('tree-name-input') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'notes.md' } })
    const before = calls.length
    fireEvent.keyDown(field, { key: 'Enter' })

    await waitFor(() =>
      expect(screen.getByTestId('tree-name-input-error')).toHaveTextContent(
        'notes.md is already in this folder',
      ),
    )
    expect(calls.length).toBe(before)
    // The input stays open with the refusal under the caret: the fix is to type
    // another name.
    expect(screen.getByTestId('tree-name-input')).toBeInTheDocument()
  })

  it('says nothing about a protected name, and hands it to the flow', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    startCreateIn(ROOT, view.result.current.entryFor)
    const onSubmit = vi.fn(async () => ({ ok: false }))

    render(
      <Providers>
        <TreeNameInput onSubmit={onSubmit} />
      </Providers>,
    )
    const field = screen.getByTestId('tree-name-input') as HTMLInputElement
    fireEvent.change(field, { target: { value: '.env' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    // `.env` is the server's rule, not this row's: the shape check passes it on and
    // the request is what answers.
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('tree-name-input-error')).toBeNull()
  })

  it('Escape drops the input', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    startCreateIn(ROOT, view.result.current.entryFor)
    render(
      <Providers>
        <TreeNameInput />
      </Providers>,
    )
    expect(screen.getByTestId('tree-name-input')).toBeInTheDocument()

    fireEvent.keyDown(screen.getByTestId('tree-name-input'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('tree-name-input-row')).toBeNull())
    expect(useTreeStore.getState().editing).toBeNull()
  })

  // The row is a row of the listing it belongs to, so a New… inside an opened folder
  // appears below that folder's rows, not at the root.
  it('sits inside the folder the name goes into', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('notes.md'))
    act(() => useTreeStore.getState().setExpanded('src', true))
    await waitFor(() => expect(view.result.current.visiblePaths).toContain('src/a.py'))

    render(
      <Providers>
        <WorkspaceNavigator />
      </Providers>,
    )
    await waitFor(() => expect(document.querySelector('[data-path="notes.md"]')).not.toBeNull())
    expect(screen.queryByTestId('tree-name-input')).toBeNull()

    startCreateIn('src', view.result.current.entryFor)
    await waitFor(() => expect(screen.getByTestId('tree-name-input')).toBeInTheDocument())
    // The input is inside `src`'s group, not the root's.
    const group = screen.getByTestId('tree-name-input').closest('[role="group"]')
    expect(group?.querySelector('[data-path="src/a.py"]')).not.toBeNull()

    // And a click on it stays a click on it. The row lives inside `src`'s own
    // element, so a gesture that reached the branch row would collapse the folder
    // the user is typing into.
    fireEvent.click(screen.getByTestId('tree-name-input-cancel'))
    await waitFor(() => expect(screen.queryByTestId('tree-name-input')).toBeNull())
    expect(useTreeStore.getState().expanded.src).toBe(true)
    expect(document.querySelector('[data-path="src/a.py"]')).not.toBeNull()
  })
})

// The tree view has no virtualisation (that is the Pro tier), and one folder can
// hold the 2 000 entries the server caps a listing at — so a branch draws a page and
// offers the rest. What matters here is that the *same* page answers both "which rows
// are drawn" and "which rows a `Shift` range walks": a range must never mark a row
// the tree did not draw.
describe('a large listing', () => {
  const BIG = 500

  beforeEach(() => {
    resetTree('/work/big')
    stubTreeRoutes({
      listings: (path) =>
        path === ''
          ? Array.from({ length: BIG }, (_, i) => ({
              name: `f${i}.py`,
              path: `f${i}.py`,
              dir: false,
              size: 4,
              mtime: 1000,
            }))
          : [],
    })
  })

  it('draws one page of it, and showMore grows the page', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths.length).toBe(TREE_PAGE_SIZE + 1))
    // The listing holds the rest; only the page is on screen.
    expect(view.result.current.entriesOf('').length).toBe(BIG)
    expect(view.result.current.visiblePaths).not.toContain(`f${TREE_PAGE_SIZE}.py`)

    act(() => useTreeStore.getState().showMore('', TREE_PAGE_STEP))
    await waitFor(() =>
      expect(view.result.current.visiblePaths.length).toBe(TREE_PAGE_SIZE + TREE_PAGE_STEP + 1),
    )
    expect(view.result.current.visiblePaths).toContain(`f${TREE_PAGE_SIZE}.py`)
  })

  it('a revealed row grows its folder page, so it is never paged away', async () => {
    const view = renderTree()
    await waitFor(() => expect(view.result.current.visiblePaths.length).toBe(TREE_PAGE_SIZE + 1))

    expect(await view.result.current.reveal(`f${BIG - 1}.py`)).toBe(true)
    await waitFor(() =>
      expect(view.result.current.visiblePaths).toContain(`f${BIG - 1}.py`),
    )
  })

  // The rows past the page are *offered*, never hidden: the tree says how many are
  // left and draws them on request. The remainder is small on purpose — this case
  // puts every row in a real DOM, and the suite has to stay fast.
  it('offers the rest of the listing below the page', async () => {
    const SMALL = TREE_PAGE_SIZE + 20
    resetTree('/work/big')
    stubTreeRoutes({
      listings: (path) =>
        path === ''
          ? Array.from({ length: SMALL }, (_, i) => ({
              name: `f${i}.py`,
              path: `f${i}.py`,
              dir: false,
              size: 4,
              mtime: 1000,
            }))
          : [],
    })
    render(
      <Providers>
        <WorkspaceNavigator />
      </Providers>,
    )
    await waitFor(() =>
      expect(document.querySelector(`[data-path="f${TREE_PAGE_SIZE - 1}.py"]`)).not.toBeNull(),
    )
    const more = screen.getByTestId('tree-show-more-root')
    // The offer counts what is actually left, not the step: promising 200 rows of a
    // 40-row remainder would be a lie the click cannot keep.
    expect(more).toHaveTextContent(`Show ${SMALL - TREE_PAGE_SIZE} of ${SMALL - TREE_PAGE_SIZE} more`)

    fireEvent.click(more)
    await waitFor(() =>
      expect(document.querySelector(`[data-path="f${SMALL - 1}.py"]`)).not.toBeNull(),
    )
    // Every row of the listing is drawn, and nothing else is.
    expect(document.querySelectorAll('[data-path]').length).toBe(SMALL + 1)
    // The offer is gone once the whole listing is drawn.
    expect(screen.queryByTestId('tree-show-more-root')).toBeNull()
  })
})
