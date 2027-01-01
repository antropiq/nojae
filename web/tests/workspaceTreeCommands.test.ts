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
import {
  dispatchTreeCommand,
  treeCommand,
  treeCommandSubject,
  type TreeKeyEvent,
} from '../src/store/editor-commands'
import { useEditorStore } from '../src/store/editor'
import { ROOT, useTreeStore, type TreeContext } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  cachedEntryFor,
  jsonResponse,
  resetTree,
  routeCalls,
  stubTreeRoutes,
  type RecordedCall,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The tree as the *place commands are issued from*: one subject (the focused
// row), one command dispatch over it, and cache bookkeeping that leaves no
// listing claiming a row the disk no longer has.
//
// The request halves are not here — create, rename and move each have their own
// suite. What these cases hold is the tree's own promises: which row a command
// means, which key reaches which command, and which cached rows a mutation has
// to forget. The arrows, Home/End and Enter belong to `x-tree-view` and are
// asserted in `editorChordWiring.test.tsx`, against the mounted navigator.
// ---------------------------------------------------------------------------

const LISTINGS: Record<string, FsTreeEntry[]> = {
  '': [
    { name: 'src', path: 'src', dir: true, children: true, mtime: 1000 },
    { name: 'notes.md', path: 'notes.md', dir: false, size: 4, mtime: 1000 },
  ],
  src: [
    { name: 'core', path: 'src/core', dir: true, children: true, mtime: 1000 },
    { name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 },
  ],
  'src/core': [{ name: 'job.py', path: 'src/core/job.py', dir: false, size: 4, mtime: 1000 }],
}

let calls: RecordedCall[] = []

beforeEach(() => {
  resetTree('/work/machine/demo')
  calls = stubTreeRoutes({ listings: (path) => LISTINGS[path] ?? [] })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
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

async function loaded(view: ReturnType<typeof renderTree>) {
  await view.result.current.load(ROOT)
  await view.result.current.load('src')
  await view.result.current.load('src/core')
  act(() => {
    useTreeStore.getState().setExpanded('src', true)
    useTreeStore.getState().setExpanded('src/core', true)
  })
  await waitFor(() => expect(view.result.current.entryFor('src/core/job.py')).not.toBeNull())
}

function key(over: Partial<TreeKeyEvent> = {}): TreeKeyEvent {
  return {
    key: 'n',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...over,
  }
}

/** The gesture context the navigator hands `select`: the rendered rows and the
 * lookup, both from the listings on screen. */
function contextOf(view: ReturnType<typeof renderTree>): TreeContext {
  return {
    visible: view.result.current.visiblePaths,
    entryFor: view.result.current.entryFor,
  }
}

describe('the field every request carries', () => {
  // Every listing names **this tab's** folder: the field is what makes two tabs on
  // two folders each see their own tree, and the query key carries it too.
  it('names the tab workspace on every listing it asks for', async () => {
    const view = renderTree()
    await loaded(view)
    const asked = routeCalls(calls, '/api/fs/tree')
    expect(asked.length).toBeGreaterThan(0)
    for (const call of asked) {
      expect(new URL(call.url, 'http://local').searchParams.get('workspace')).toBe(
        '/work/machine/demo',
      )
    }
  })
})

describe('commandTarget: one subject per tree command', () => {
  it('is the focused row — its path, name and folder — for a file and a folder', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().setFocused('src'))
    expect(useTreeStore.getState().commandTarget(entryFor)).toEqual({
      path: 'src',
      name: 'src',
      dir: true,
      parent: '',
    })
    act(() => useTreeStore.getState().setFocused('src/core'))
    expect(useTreeStore.getState().commandTarget(entryFor)).toEqual({
      path: 'src/core',
      name: 'core',
      dir: true,
      parent: 'src',
    })
    act(() => useTreeStore.getState().setFocused('src/a.py'))
    expect(useTreeStore.getState().commandTarget(entryFor)).toEqual({
      path: 'src/a.py',
      name: 'a.py',
      dir: false,
      parent: 'src',
    })
  })

  it('the root row answers as the workspace itself', async () => {
    const view = renderTree()
    await loaded(view)
    expect(useTreeStore.getState().commandTarget(view.result.current.entryFor)).toEqual({
      path: '',
      name: 'demo',
      dir: true,
      parent: '',
    })
  })

  // A row dropped by a re-list leaves no subject; commands decline instead of
  // acting on a path that is not there.
  it('is null when the focused row is not in a listing', () => {
    act(() => useTreeStore.getState().setFocused('gone.py'))
    expect(useTreeStore.getState().commandTarget(() => null)).toBeNull()
  })

  // The menu and the keyboard agree because the menu *sets* the subject: a
  // right-click is a focus change first, so the chord after it means that row.
  it('follows the row a rename was asked for, which is what the menu does', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().startRename('src/a.py', entryFor))
    expect(useTreeStore.getState().focused).toBe('src/a.py')
    expect(useTreeStore.getState().commandTarget(entryFor)?.path).toBe('src/a.py')

    act(() => {
      useTreeStore.getState().cancelEditing()
      useTreeStore.getState().startCreate('src', false, entryFor)
    })
    expect(useTreeStore.getState().focused).toBe('src')
    expect(useTreeStore.getState().commandTarget(entryFor)?.dir).toBe(true)
  })
})

describe('the command dispatch: which key means which command, on which row', () => {
  // The tree names the key and the row; the flows behind the command own the
  // request. There is no slot to fill: the answer is data the caller dispatches.
  it('n, N, F2, Delete and r answer with the focused row', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    const seen: (string | boolean)[][] = []

    const ask = (over: Partial<TreeKeyEvent>) => {
      const subject = treeCommandSubject(key(over), entryFor)
      if (!subject) return
      seen.push([subject.name, subject.target.path, subject.target.dir])
    }

    // A folder row: it *is* the folder a new thing goes into, and the folder a
    // refresh re-lists.
    act(() => useTreeStore.getState().setFocused('src'))
    ask({ key: 'n' })
    ask({ key: 'N', shiftKey: true })
    ask({ key: 'F2' })
    ask({ key: 'Delete' })
    ask({ key: 'r' })

    // A file row: the new thing goes next to it, and the refresh re-lists the
    // folder that lists it.
    act(() => useTreeStore.getState().setFocused('src/a.py'))
    ask({ key: 'n' })
    ask({ key: 'F2' })
    ask({ key: 'Delete' })
    ask({ key: 'R' })

    // The root: never renameable, never deletable, but listable.
    act(() => useTreeStore.getState().setFocused(''))
    ask({ key: 'F2' })
    ask({ key: 'Delete' })
    ask({ key: 'r' })

    expect(seen).toEqual([
      ['new-file', 'src', true],
      ['new-folder', 'src', true],
      ['rename', 'src', true],
      ['delete', 'src', true],
      ['refresh', 'src', true],
      ['new-file', 'src/a.py', false],
      ['rename', 'src/a.py', false],
      ['delete', 'src/a.py', false],
      ['refresh', 'src/a.py', false],
      ['refresh', '', true],
    ])
  })

  // The *folder* a command acts on is the holding folder, not the row: a new file
  // beside a file goes into the file's folder, and a refresh re-lists that listing.
  it('a file row names its folder for the create and the refresh', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    act(() => useTreeStore.getState().setFocused('src/a.py'))

    act(() =>
      dispatchTreeCommand(
        'new-file',
        { path: 'src/a.py', name: 'a.py', dir: false, parent: 'src' },
        entryFor,
      ),
    )
    expect(useTreeStore.getState().editing).toMatchObject({
      mode: 'create',
      parent: 'src',
      isDir: false,
    })

    act(() =>
      dispatchTreeCommand(
        'new-folder',
        { path: 'src/a.py', name: 'a.py', dir: false, parent: 'src' },
        entryFor,
      ),
    )
    expect(useTreeStore.getState().editing).toMatchObject({
      mode: 'create',
      parent: 'src',
      isDir: true,
    })
  })

  // A single letter is only ours when no modifier is on it: Ctrl/Alt/Meta make it
  // the browser's or another surface's chord.
  it('a modifier chord is never a tree chord', () => {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
      expect(
        treeCommand(key({ key: 'r', [mod]: true }), { focused: 'src', dir: true, editing: false }),
      ).toBeNull()
    }
    expect(treeCommand(key({ key: 'n' }), { focused: 'src', dir: true, editing: false })).toBe(
      'new-file',
    )
  })

  // The name input owns the keyboard: a chord that typed into itself is the bug.
  it('every chord is ignored while the name input is on screen', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    act(() => {
      useTreeStore.getState().setFocused('src/a.py')
      useTreeStore.getState().startRename('src/a.py', entryFor)
      useTreeStore.getState().updateEditingValue('half-typ')
    })

    for (const k of ['n', 'N', 'F2', 'Delete', 'r', 'ArrowDown', 'Enter']) {
      expect(treeCommandSubject(key({ key: k }), entryFor)).toBeNull()
    }
    // Nothing moved: the half-typed name and the subject are exactly as they were.
    expect(useTreeStore.getState().editing?.value).toBe('half-typ')
    expect(useTreeStore.getState().focused).toBe('src/a.py')
  })

  // The root is never a rename or delete candidate: it has no name to change and no
  // folder above it to type one into.
  it('the root row declines rename and delete, and answers refresh', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    act(() => useTreeStore.getState().setFocused(''))
    expect(treeCommandSubject(key({ key: 'F2' }), entryFor)).toBeNull()
    expect(treeCommandSubject(key({ key: 'Delete' }), entryFor)).toBeNull()
    expect(treeCommandSubject(key({ key: 'r' }), entryFor)?.name).toBe('refresh')
  })

  // A command whose row stopped existing has no subject, and declines.
  it('a chord on a row a re-list dropped does nothing', async () => {
    const view = renderTree()
    await loaded(view)
    act(() => useTreeStore.getState().setFocused('gone.py'))
    expect(treeCommandSubject(key({ key: 'F2' }), view.result.current.entryFor)).toBeNull()
    expect(useTreeStore.getState().editing).toBeNull()
    expect(useEditorStore.getState().deletePrompt).toBeNull()
  })

  // Each command reaches the flow that owns its answer, on the row it was given.
  it('dispatch routes each command to the flow that owns it', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    const target = { path: 'src/a.py', name: 'a.py', dir: false, parent: 'src' }

    act(() => dispatchTreeCommand('rename', target, entryFor))
    expect(useTreeStore.getState().editing).toMatchObject({ mode: 'rename', path: 'src/a.py' })
    act(() => useTreeStore.getState().cancelEditing())

    // Delete *asks*: the confirmation names the row, and the trash move is the
    // dialog's.
    act(() => dispatchTreeCommand('delete', target, entryFor))
    expect(useEditorStore.getState().deletePrompt).toMatchObject({
      paths: [{ path: 'src/a.py', name: 'a.py', dir: false }],
    })
    act(() => useEditorStore.getState().cancelDelete())

    // Refresh re-lists the holding folder and re-reads the git marks — nothing else.
    // The marks are one query for the whole work tree, so one folder's refresh costs
    // what the header button's costs; the cache entry is seeded here because FE-33 is
    // the reader that will keep it alive.
    await queryClient.fetchQuery(fsStatusQuery(useWorkspaceStore.getState().workspace))
    const before = calls.length
    act(() => dispatchTreeCommand('refresh', target, entryFor))
    await waitFor(() => expect(calls.length).toBeGreaterThan(before))
    const asked = calls.slice(before)
    expect(asked.some((call) => call.url.startsWith('/api/fs/tree?path=src'))).toBe(true)
    // Not the whole tree: the root's listing was not asked for again.
    expect(asked.some((call) => /\/api\/fs\/tree\?path=&/.test(call.url))).toBe(false)
    await waitFor(() =>
      expect(
        queryClient.getQueryState(queryKeys.fsStatus(useWorkspaceStore.getState().workspace))
          ?.isInvalidated,
      ).toBe(true),
    )
  })
})

describe('dropBranch: forgetting a moved subtree', () => {
  it('removes the branch flags and the page, and leaves the rest of the tree', async () => {
    const view = renderTree()
    await loaded(view)
    act(() => {
      useTreeStore.getState().setExpanded('src/core/deep', true)
      useTreeStore.getState().showMore('src', 10)
      useTreeStore.getState().setFocused('src/core/job.py')
    })

    act(() => useTreeStore.getState().dropBranch('src'))

    expect(useTreeStore.getState().expanded.src).toBeUndefined()
    expect(useTreeStore.getState().expanded['src/core']).toBeUndefined()
    expect(useTreeStore.getState().expanded['src/core/deep']).toBeUndefined()
    expect(useTreeStore.getState().limits.src).toBeUndefined()
    // The rest of the tree is untouched, and nothing was re-listed.
    expect(useTreeStore.getState().expanded['']).toBe(true)
    // A focus inside the dropped branch lands on the row *above* the branch that is
    // going away — the last one that certainly still exists.
    expect(useTreeStore.getState().focused).toBe('')
  })

  // A sibling whose name merely *starts with* the prefix is not in the branch.
  it('leaves a similarly-named sibling alone', async () => {
    const view = renderTree()
    await loaded(view)
    act(() => useTreeStore.getState().setExpanded('src2', true))

    act(() => useTreeStore.getState().dropBranch('src'))

    expect(useTreeStore.getState().expanded.src2).toBe(true)
  })

  // The other half of "no listing may lie": a trashed *folder* leaves its cached
  // listing and expanded flags behind unless the delete forgets them, and
  // re-creating that name would then expand into children that are on no disk.
  it('a trashed folder leaves no cache under its name', async () => {
    const view = renderTree()
    await loaded(view)
    act(() => useTreeStore.getState().setFocused('src'))

    // The delete answers, and the root's re-list no longer carries the row.
    calls = stubTreeRoutes({
      listings: (path) =>
        path === ''
          ? [{ name: 'notes.md', path: 'notes.md', dir: false, size: 4, mtime: 1000 }]
          : (LISTINGS[path] ?? []),
      write: (url, init) =>
        url.split('?')[0] === '/api/fs/file' && init?.method === 'DELETE'
          ? jsonResponse({
              path: 'src',
              dir: true,
              entries: 2,
              trashedTo: '.nojae/trash/ab/src',
            })
          : null,
    })

    const result = await useEditorStore.getState().trashPath('src')
    expect(result.ok).toBe(true)
    await view.result.current.forgetBranch('src')

    expect(useTreeStore.getState().expanded.src).toBeUndefined()
    expect(useTreeStore.getState().expanded['src/core']).toBeUndefined()
    // The root's listing is the one that was re-listed, and it no longer has the row.
    await waitFor(() => expect(view.result.current.entryFor('src')).toBeNull())
  })
})

describe('the children flag: no listing may lie about a folder', () => {
  // `tree.py` promises `children: false` never promises an empty branch that then
  // lists something. Creating the first file in a folder breaks that promise *one
  // level above*, unless the listing holding that folder's row is re-listed too.
  it('re-lists the holding listing only when its flag would lie', async () => {
    const view = renderTree()
    await loaded(view)

    // src/a.py: the row of `src` lives in the root listing, which the mutation
    // re-listed itself, and its flag is not lying.
    const before = calls.length
    await view.result.current.refreshListingOfParent('src/a.py')
    // src/core/job.py: the row of `src/core` is in `src`'s listing and says
    // children: true — honest, so no request.
    await view.result.current.refreshListingOfParent('src/core/job.py')
    expect(calls.length).toBe(before)
  })

  it('re-lists one level up when a folder listed as empty gains a child', async () => {
    // The listing that *holds the row* is the one that is wrong, so the folder whose
    // flag lies has to be on screen for the check to read it.
    calls = stubTreeRoutes({
      listings: (path) =>
        path === 'src'
          ? [{ name: 'empty', path: 'src/empty', dir: true, children: false, mtime: 1000 }]
          : (LISTINGS[path] ?? []),
    })
    const view = renderTree()
    await view.result.current.load(ROOT)
    await view.result.current.load('src')
    act(() => {
      useTreeStore.getState().setExpanded('src', true)
      useTreeStore.getState().setExpanded('src/empty', true)
    })
    await waitFor(() => expect(view.result.current.entryFor('src/empty')?.children).toBe(false))

    const before = calls.length
    await view.result.current.refreshListingOfParent('src/empty/new.py')

    await waitFor(() => expect(calls.length).toBe(before + 1))
    expect(calls.at(-1)?.url).toContain('/api/fs/tree?path=src')
  })
})

describe('one name input, two modes', () => {
  // The widget reads this one object either way, so the two flows cannot disagree
  // about what is being typed, where the caret is, or which row a refusal lands in.
  it('create and rename share the state, and only the mode and the row differ', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().startCreate('src', false, entryFor))
    const created = { ...useTreeStore.getState().editing }
    act(() => useTreeStore.getState().cancelEditing())
    act(() => useTreeStore.getState().startRename('src/a.py', entryFor))
    const renamed = { ...useTreeStore.getState().editing }

    expect(created).toEqual({ mode: 'create', parent: 'src', isDir: false, value: '', error: null })
    expect(renamed).toEqual({
      mode: 'rename',
      path: 'src/a.py',
      parent: 'src',
      isDir: false,
      value: 'a.py', // prefilled, so the fix to a refusal is an edit
      error: null,
    })
    // Both sit in the same listing, and both leave the focused row as the subject
    // while the input is up.
    expect(renamed.parent).toBe(created.parent)
    expect(useTreeStore.getState().focused).toBe('src/a.py')
  })

  // "Validated the same way": the refusal is the input's, not a message
  // elsewhere — same field, same shape, the typed value still editable in both
  // modes. The *content* of the answer differs per mode (a slash is a mistake
  // when creating and a move when renaming), which is the flows' business.
  it('a refusal leaves the same answer shape in both modes, and asks nothing', async () => {
    const view = renderTree()
    await loaded(view)
    const entryFor = view.result.current.entryFor
    const flows = renderHook(() => useTreeMutations(view.result.current), { wrapper: Providers })

    act(() => useTreeStore.getState().startCreate('src', false, entryFor))
    act(() => useTreeStore.getState().updateEditingValue('a/b.py'))
    const create = await flows.result.current.submitCreate(useTreeStore.getState().editing!)
    const createState = { ...useTreeStore.getState().editing }

    act(() => {
      useTreeStore.getState().cancelEditing()
      useTreeStore.getState().startRename('src/a.py', entryFor)
      useTreeStore.getState().updateEditingValue('../escape.py')
    })
    const rename = await flows.result.current.submitRename(useTreeStore.getState().editing!)
    const renameState = { ...useTreeStore.getState().editing }

    for (const result of [create, rename]) {
      expect(result.reason).toBe('invalid-name')
    }
    for (const state of [createState, renameState]) {
      expect(state.error).toBeTruthy() // the refusal is in the row…
      expect(state.value).toBeTruthy() // …and what was typed is still editable
    }
    // Neither bad value ever reached the API: only the listing calls were made.
    expect(routeCalls(calls, '/api/fs/create')).toHaveLength(0)
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })
})

describe('marked rows: the batch as tree state', () => {
  // Ctrl/Cmd+click toggles one file in and out. A single click never opens: the
  // row under the cursor is the row you add, not the row the pane loads.
  it('Ctrl+click and Cmd+click toggle one file without opening it', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor
    const before = calls.length

    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, { ctrlKey: true }))
    expect(useTreeStore.getState().marked).toEqual(['notes.md'])
    expect(useTreeStore.getState().markAnchor).toBe('notes.md')
    // The click's own effect: focus moved, but a single click never opens the file.
    expect(useTreeStore.getState().focused).toBe('notes.md')
    expect(useTreeStore.getState().selected).toBeNull()

    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { metaKey: true }))
    expect(useTreeStore.getState().marked).toEqual(['notes.md', 'src/a.py'])

    // The same gesture again takes it out.
    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, { ctrlKey: true }))
    expect(useTreeStore.getState().marked).toEqual(['src/a.py'])

    // The tree's lazy-listing contract is untouched: marking issued no request.
    expect(calls.length).toBe(before)
  })

  // A batch is files, so a folder row is refused entry *by construction* — which is
  // what keeps a batch safe to move.
  it('a folder row is refused entry, and keeps toggling exactly as before', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().select(entryFor('src'), context, { ctrlKey: true }))
    expect(useTreeStore.getState().marked).toEqual([])
    expect(useTreeStore.getState().markAnchor).toBeNull()
    // …and the folder click itself is unchanged: it collapsed the branch, and a
    // folder is still never the pane's file.
    expect(useTreeStore.getState().expanded.src).toBeUndefined()
    expect(useTreeStore.getState().selected).toBeNull()
  })

  // The span is the rendered rows between the anchor and the clicked row, in visual
  // order — folder rows inside it are skipped.
  it('Shift+click marks the file rows of the rendered span', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    // The anchor is the row the last non-Shift gesture landed on.
    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, {}))
    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { ctrlKey: true }))
    act(() =>
      useTreeStore.getState().select(entryFor('src/core/job.py'), context, { shiftKey: true }),
    )
    // Marks in visual order, which is not the order they were clicked in.
    expect(useTreeStore.getState().marked).toEqual(['src/core/job.py', 'src/a.py'])
    // A Shift gesture does not move the anchor, so the next one grows the same range
    // instead of restarting it.
    expect(useTreeStore.getState().markAnchor).toBe('src/a.py')
    // The click still did its own job: focus moved, but a single click never opens.
    expect(useTreeStore.getState().focused).toBe('src/core/job.py')
    expect(useTreeStore.getState().selected).toBeNull()

    // The same range, clicked from the other end, answers the same set in the same
    // visual order.
    act(() =>
      useTreeStore.getState().select(entryFor('src/core/job.py'), context, { shiftKey: true }),
    )
    expect(useTreeStore.getState().marked).toEqual(['src/core/job.py', 'src/a.py'])
  })

  it('a Shift+click with no anchor is its own range, not a span from nowhere', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    act(() =>
      useTreeStore.getState().select(view.result.current.entryFor('src/a.py'), context, {
        shiftKey: true,
      }),
    )
    expect(useTreeStore.getState().marked).toEqual(['src/a.py'])
    expect(useTreeStore.getState().markAnchor).toBe('src/a.py')
  })

  // A plain click is a fresh look at one row, not a way to extend anything.
  it('a plain click clears the marks, file or folder', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, { ctrlKey: true }))
    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { ctrlKey: true }))
    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, {}))
    expect(useTreeStore.getState().marked).toEqual([])
    // The clicked row is the anchor of whatever range comes next.
    expect(useTreeStore.getState().markAnchor).toBe('notes.md')

    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, { ctrlKey: true }))
    act(() => useTreeStore.getState().select(entryFor('src'), context, {})) // a folder row too
    expect(useTreeStore.getState().marked).toEqual([])
    expect(useTreeStore.getState().markAnchor).toBe('src')
  })

  // The store half of the keyboard range: the tree view hands over the span it just
  // walked, and the marks become exactly that set — a range is an answer to "which
  // rows", not an append.
  it('rangeMark grows the same span the arrows walked, and skips folders', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    act(() =>
      useTreeStore.getState().select(entryFor('src/core/job.py'), context, { ctrlKey: true }),
    )
    act(() => useTreeStore.getState().rangeMark('src/a.py', context))
    expect(useTreeStore.getState().marked).toEqual(['src/core/job.py', 'src/a.py'])
    // Another one grows the set rather than accumulating one per keystroke.
    act(() => useTreeStore.getState().rangeMark('notes.md', context))
    expect(useTreeStore.getState().marked).toEqual(['src/core/job.py', 'src/a.py', 'notes.md'])
    // Walking to the top: the folders in the span are skipped.
    act(() => useTreeStore.getState().rangeMark('', context))
    expect(useTreeStore.getState().marked).toEqual(['src/core/job.py'])
  })

  // Ctrl/Cmd stays out of the chord chain (the marks come from the mouse), so no
  // keystroke can silently add a row to a batch.
  it('a Ctrl/Cmd keystroke is not a tree chord and marks nothing', async () => {
    const view = renderTree()
    await loaded(view)
    for (const mod of ['ctrlKey', 'metaKey']) {
      for (const k of ['c', 'ArrowDown', 'Home']) {
        expect(
          treeCommandSubject(key({ key: k, [mod]: true }), view.result.current.entryFor),
        ).toBeNull()
      }
    }
    expect(useTreeStore.getState().marked).toEqual([])
    expect(useTreeStore.getState().focused).toBe('')
  })

  it('batchFor: the whole mark set only for a legal batch at the clicked row', async () => {
    stubTreeRoutes({
      listings: (path) =>
        path === 'src'
          ? [
              ...(LISTINGS.src ?? []),
              { name: 'b.py', path: 'src/b.py', dir: false, size: 4, mtime: 1000 },
            ]
          : (LISTINGS[path] ?? []),
    })
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    // No marks at all: that one row (the N=1 case).
    expect(useTreeStore.getState().batchFor('notes.md')).toEqual({
      paths: ['notes.md'],
      parent: '',
    })

    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { ctrlKey: true }))
    act(() => useTreeStore.getState().select(entryFor('src/b.py'), context, { ctrlKey: true }))
    // Two same-parent marks, menu on a marked row: both, in mark order.
    expect(useTreeStore.getState().batchFor('src/a.py')).toEqual({
      paths: ['src/a.py', 'src/b.py'],
      parent: 'src',
    })
    // A menu on an *unmarked* file while the batch is live: that file alone, and the
    // marks stay highlighted (the dialog's list is the truth).
    expect(useTreeStore.getState().batchFor('notes.md')).toEqual({
      paths: ['notes.md'],
      parent: '',
    })
    expect(useTreeStore.getState().marked).toEqual(['src/a.py', 'src/b.py'])
    // One mark is one path even on a marked row.
    act(() => useTreeStore.getState().clearMarks())
    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { ctrlKey: true }))
    expect(useTreeStore.getState().batchFor('src/a.py')).toEqual({
      paths: ['src/a.py'],
      parent: 'src',
    })
  })

  it('batchFor narrows a cross-parent selection to the clicked row', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().select(entryFor('src/a.py'), context, { ctrlKey: true }))
    act(() =>
      useTreeStore.getState().select(entryFor('src/core/job.py'), context, { ctrlKey: true }),
    )
    expect(useTreeStore.getState().marked).toEqual(['src/a.py', 'src/core/job.py'])
    expect(useTreeStore.getState().batchFor('src/a.py')).toEqual({
      paths: ['src/a.py'],
      parent: 'src',
    })
    expect(useTreeStore.getState().batchFor('src/core/job.py')).toEqual({
      paths: ['src/core/job.py'],
      parent: 'src/core',
    })
    // The marks themselves are untouched by the narrowing.
    expect(useTreeStore.getState().marked).toEqual(['src/a.py', 'src/core/job.py'])
  })

  // The delete's set, decided once at the click: the whole mark set on a marked row
  // (no folder narrowing — a delete is one request per path), the row alone on an
  // unmarked one, and the marks themselves are never touched by the answer.
  it('deleteBatchFor: the whole mark set on a marked row, the row alone otherwise', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    const entryFor = view.result.current.entryFor

    act(() => useTreeStore.getState().select(entryFor('notes.md'), context, { ctrlKey: true }))
    act(() =>
      useTreeStore.getState().select(entryFor('src/core/job.py'), context, { ctrlKey: true }),
    )

    // A marked row, and a cross-parent selection: a delete covers all of them.
    expect(useTreeStore.getState().deleteBatchFor('notes.md')).toEqual([
      'notes.md',
      'src/core/job.py',
    ])
    expect(useTreeStore.getState().deleteBatchFor('src/core/job.py')).toEqual([
      'notes.md',
      'src/core/job.py',
    ])
    // An unmarked row: itself only, whatever the marks hold.
    expect(useTreeStore.getState().deleteBatchFor('src/a.py')).toEqual(['src/a.py'])
    // The marks survive the answer untouched.
    expect(useTreeStore.getState().marked).toEqual(['notes.md', 'src/core/job.py'])
  })

  it('dropBranch forgets the marks under the path that went away', async () => {
    const view = renderTree()
    await loaded(view)
    act(() => {
      useTreeStore.setState({
        marked: ['src/a.py', 'src/core/job.py', 'notes.md'],
        markAnchor: 'src/core/job.py',
      })
    })

    act(() => useTreeStore.getState().dropBranch('src/core'))
    expect(useTreeStore.getState().marked).toEqual(['src/a.py', 'notes.md'])
    expect(useTreeStore.getState().markAnchor).toBeNull()

    act(() => useTreeStore.getState().toggleMark('src/core/job.py', cachedEntryFor))
    act(() => useTreeStore.getState().toggleMark('src/a.py', cachedEntryFor))
    act(() => useTreeStore.getState().dropBranch('src'))
    expect(useTreeStore.getState().marked).toEqual(['notes.md'])
    // A branch elsewhere leaves the batch alone.
    act(() => useTreeStore.getState().dropBranch('nowhere'))
    expect(useTreeStore.getState().marked).toEqual(['notes.md'])
  })

  // A new working location: the paths this tree holds stop meaning anything, so the
  // marks go with them — the replacement for the old keyed re-root registry.
  it('a folder change clears every mark: they name paths of the root that was left', async () => {
    const view = renderTree()
    await loaded(view)
    const context = contextOf(view)
    act(() => {
      useTreeStore
        .getState()
        .select(view.result.current.entryFor('notes.md'), context, { ctrlKey: true })
      useTreeStore
        .getState()
        .select(view.result.current.entryFor('src/a.py'), context, { ctrlKey: true })
    })
    expect(useTreeStore.getState().marked).toHaveLength(2)

    act(() => useWorkspaceStore.setState({ workspace: '/work/other' }))
    await waitFor(() => expect(useTreeStore.getState().marked).toEqual([]))
    expect(useTreeStore.getState().markAnchor).toBeNull()
  })
})

describe('the batch move prompt', () => {
  // The list is copied at once: the marks may have moved by the time a button is
  // pressed, and the dialog must not end up about a set that no longer exists.
  it('startMove copies the batch and prefills its parent', () => {
    const batch = { paths: ['notes.md', 'todo.txt'], parent: '' }
    expect(useTreeStore.getState().startMove(batch)).toBe(true)
    expect(useTreeStore.getState().movePrompt).toEqual({
      paths: ['notes.md', 'todo.txt'],
      parent: '',
      value: '',
      error: null,
      busy: false,
    })

    batch.paths.length = 0
    expect(useTreeStore.getState().movePrompt?.paths).toEqual(['notes.md', 'todo.txt'])
  })

  it('an empty batch opens nothing', () => {
    expect(useTreeStore.getState().startMove({ paths: [], parent: 'notes' })).toBe(false)
    expect(useTreeStore.getState().startMove(null)).toBe(false)
    expect(useTreeStore.getState().movePrompt).toBeNull()
  })

  // A new attempt is a new answer: the old refusal stops being about this text.
  it('typing a new destination clears the previous refusal', () => {
    useTreeStore.getState().startMove({ paths: ['a.md'], parent: 'notes' })
    useTreeStore.getState().setMoveError('nope')
    expect(useTreeStore.getState().movePrompt?.error).toBe('nope')
    useTreeStore.getState().updateMoveDestination('notes/archive')
    expect(useTreeStore.getState().movePrompt?.value).toBe('notes/archive')
    expect(useTreeStore.getState().movePrompt?.error).toBeNull()
  })

  it('cancelMove drops the prompt and asks nothing of the tree', () => {
    useTreeStore.getState().startMove({ paths: ['a.md'], parent: 'notes' })
    useTreeStore.getState().cancelMove()
    expect(useTreeStore.getState().movePrompt).toBeNull()
  })

  // The prompt carries paths of the folder being left, so it closes the way the tree
  // forgets `selected`, `editing` and the marks.
  it('a working-location switch cancels an open prompt', async () => {
    const view = renderTree()
    await loaded(view)
    useTreeStore.getState().startMove({ paths: ['src/a.py'], parent: 'src' })

    act(() => useWorkspaceStore.setState({ workspace: '/work/other' }))
    await waitFor(() => expect(useTreeStore.getState().movePrompt).toBeNull())
    expect(routeCalls(calls, '/api/fs/move-batch')).toHaveLength(0)
  })
})
