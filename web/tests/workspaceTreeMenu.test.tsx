import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import { queryClient } from '../src/app/query-client'
import { useEditorStore } from '../src/store/editor'
import { useTreeStore } from '../src/store/tree'
import type { CommandTarget } from '../src/store/tree'
import { callsTo, demoListings, resetTree, stubTreeRoutes, type Disk } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The menu as the user meets it: right-click a row of each kind and read out what
// the tree offered. The item *table* is asserted in `workspaceTreeMenu.test.ts`;
// what this file holds is the navigator's half — that it builds that table from
// the row's own attributes, that it refuses to open an empty one, and that the row
// it was opened on becomes the tree's subject, so an item and a key press act on
// the same row.
//
// The Search *dialog* is FE-39's; what is checked here is that the navigator hands
// over the right subject, which is the half that belongs to the tree.
// ---------------------------------------------------------------------------

// This suite runs without vitest globals, so Testing Library does not register its
// automatic cleanup: take the rendered tree back down here.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

const disk: Disk = { extra: false }
/** Every request the tree made in the current case. */
let calls: { url: string; method: string }[] = []

/** The rows the demo workspace has, by path. */
function row(path: string): HTMLElement {
  const el = document.querySelector(`[data-path="${path}"]`)
  if (!el) throw new Error(`no row for ${path}`)
  return el as HTMLElement
}

function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll('[role="menuitem"]')]
}

function menuLabels(): string[] {
  return menuItems().map((item) => item.textContent?.trim() ?? '')
}

function menuItem(label: string): HTMLElement {
  const item = menuItems().find((node) => node.textContent?.trim() === label)
  if (!item) throw new Error(`no menu item ${label} (${menuLabels().join(', ')})`)
  return item
}

function clickMenuItem(label: string) {
  fireEvent.click(menuItem(label))
}

/** Right-click a row and let the menu settle. */
async function openMenuFor(path: string) {
  const target = row(path)
  fireEvent.contextMenu(target)
  await waitFor(() => {
    expect(menuItems().length).toBeGreaterThanOrEqual(0)
  })
}

async function markRows(...paths: string[]) {
  for (const path of paths) {
    fireEvent.click(row(path), { ctrlKey: true })
  }
  await act(async () => {})
}

/** The gesture that builds a batch: Ctrl+click each named row. Through the real
 * rows, so the marks are what a user would have — a direct write to the store
 * would let a broken click pass-through go unnoticed. */
async function mounted(searches: CommandTarget[] = [], moves: unknown[] = []) {
  render(
    <Providers>
      <WorkspaceNavigator
        onSearch={(target) => searches.push(target)}
        onMove={(batch) => moves.push(batch)}
      />
    </Providers>,
  )
  await waitFor(() => expect(document.querySelector('[data-path="notes.md"]')).not.toBeNull())
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(document.querySelector('[data-path="src/a.py"]')).not.toBeNull())
  return { searches, moves }
}

beforeEach(() => {
  disk.extra = false
  resetTree('/work/machine/demo')
  calls = stubTreeRoutes({ listings: demoListings(disk) })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe('the context menu, per row kind', () => {
  it('offers each row exactly the items it can honour', async () => {
    await mounted()

    await openMenuFor('')
    expect(menuLabels()).toEqual([
      'Search…',
      'New file…',
      'New folder…',
      'Refresh',
      'Copy relative path',
    ])
    await openMenuFor('src')
    expect(menuLabels()).toEqual([
      'Search…',
      'New file…',
      'New folder…',
      'Rename…',
      'Delete',
      'Refresh',
      'Copy relative path',
    ])
    // Neither file has a buffer, and FE-33 has not read the git marks yet, so
    // View diff… and Close are absent rather than disabled-and-lying. The one
    // difference between the two rows is *their own name*: notes.md ends in `.md`,
    // so it gets Preview and a.py does not.
    await openMenuFor('notes.md')
    expect(menuLabels()).toEqual([
      'Open',
      'Search…',
      'Preview',
      'Rename…',
      'Move to…',
      'Delete',
      'Copy relative path',
    ])
    await openMenuFor('src/a.py')
    expect(menuLabels()).toEqual([
      'Open',
      'Search…',
      'Rename…',
      'Move to…',
      'Delete',
      'Copy relative path',
    ])
  })

  // Preview belongs to a file row only: a folder and the root are not documents to
  // render, and `scope: 'file'` is what keeps it that way even though the
  // navigator's own flag builder is the only thing that could have set it.
  it('never offers Preview on a folder or the root', async () => {
    await mounted()
    await openMenuFor('src')
    expect(menuLabels()).not.toContain('Preview')
    await openMenuFor('')
    expect(menuLabels()).not.toContain('Preview')
  })

  it('Close appears only once a tab holds the file', async () => {
    await mounted()
    await openMenuFor('notes.md')
    expect(menuLabels()).not.toContain('Close')

    await act(async () => {
      await useEditorStore.getState().openFile('notes.md')
    })
    await openMenuFor('notes.md')
    expect(menuLabels()).toContain('Close')
  })

  // A *preview* tab of the same path does not make that promise true: the tree's
  // `Close` means "that file's buffer", and a rendered view has no buffer — it is
  // dismissed by its own ×. `hasBuffer` reads `recordFor`, which is file-only, and
  // that is what keeps the item honest.
  it('a preview tab alone does not offer Close', async () => {
    await mounted()
    await act(async () => {
      await useEditorStore.getState().openPreview('notes.md')
    })
    expect(useEditorStore.getState().recordFor('notes.md')).toBeNull()
    await openMenuFor('notes.md')
    expect(menuLabels()).not.toContain('Close')
  })

  // The right-click *is* a focus change: the keyboard chords answer about the
  // focused row, so a menu item and the key for the same action must land on the
  // same row without either of them remembering a path of its own.
  it('takes the tree focus to the row it was opened on', async () => {
    await mounted()
    act(() => useTreeStore.getState().setFocused(''))
    await openMenuFor('src/a.py')
    expect(useTreeStore.getState().focused).toBe('src/a.py')
  })

  // The table is only half the feature: each item has to reach the flow that owns
  // its answer. One click per kind, asserted on the state that flow owns.
  it('routes each item to the flow that owns it', async () => {
    await mounted()

    // Open — the click's own channel, the one the code pane watches.
    await openMenuFor('src/a.py')
    clickMenuItem('Open')
    await waitFor(() => expect(useTreeStore.getState().selected?.path).toBe('src/a.py'))

    // Rename… — the tree's name input, prefilled, for the row clicked.
    await openMenuFor('notes.md')
    clickMenuItem('Rename…')
    expect(useTreeStore.getState().editing).toMatchObject({
      mode: 'rename',
      path: 'notes.md',
      value: 'notes.md',
    })
    act(() => useTreeStore.getState().cancelEditing())

    // New folder… — the create flow, into the folder that was clicked.
    await openMenuFor('src')
    clickMenuItem('New folder…')
    expect(useTreeStore.getState().editing).toMatchObject({
      mode: 'create',
      parent: 'src',
      isDir: true,
    })
    act(() => useTreeStore.getState().cancelEditing())

    // Delete — asks, and nothing else: the trash move is the dialog's.
    await openMenuFor('src/a.py')
    clickMenuItem('Delete')
    expect(useEditorStore.getState().deletePrompt).toMatchObject({
      paths: [{ path: 'src/a.py', name: 'a.py', dir: false }],
    })
    act(() => useEditorStore.getState().cancelDelete())
    expect(useEditorStore.getState().open).toHaveLength(0)

    // Refresh — re-lists just that folder.
    const before = listCalls('/api/fs/tree?path=src')
    await openMenuFor('src')
    clickMenuItem('Refresh')
    await waitFor(() => expect(listCalls('/api/fs/tree?path=src')).toBe(before + 1))
  })

  // Preview is the one item that must *not* go through the tree's selection:
  // publishing one would make the pane's watcher open the Monaco buffer beside the
  // rendered tab. So its answer is a record of its own kind, and no buffer.
  it('routes Preview to the preview record, not to a buffer or a selection', async () => {
    await mounted()
    await openMenuFor('notes.md')
    clickMenuItem('Preview')
    await waitFor(() => expect(useEditorStore.getState().open).toHaveLength(1))

    expect(useEditorStore.getState().open[0]).toMatchObject({
      kind: 'preview',
      key: 'preview:notes.md',
      path: 'notes.md',
      name: 'notes.md (preview)',
    })
    // No Monaco buffer was created for it, and no tree selection was published.
    expect(useEditorStore.getState().recordFor('notes.md')).toBeNull()
    expect(useTreeStore.getState().selected).toBeNull()
  })

  // Search is the one item `scope: 'row'` gives to every row kind, so it reaches
  // the search flow rather than the tree: the menu's job is to hand over the row,
  // and `shared/domain/search-scope` is what turns it into folder / file /
  // workspace. The dialog itself is FE-39's.
  it('offers Search on every row kind, with the row it was made on as the subject', async () => {
    const searches: CommandTarget[] = []
    await mounted(searches)

    await openMenuFor('src')
    clickMenuItem('Search…')
    expect(searches.at(-1)).toMatchObject({ path: 'src', name: 'src', dir: true, parent: '' })

    await openMenuFor('src/a.py')
    clickMenuItem('Search…')
    expect(searches.at(-1)).toMatchObject({
      path: 'src/a.py',
      name: 'a.py',
      dir: false,
      parent: 'src',
    })

    // The root row's subject is the workspace itself, so its name is the
    // workspace's own basename — never the empty string that row's path *is*.
    await openMenuFor('')
    clickMenuItem('Search…')
    expect(searches.at(-1)).toMatchObject({ path: '', name: 'demo', dir: true, parent: '' })
  })

  it("the Search item's hint names all three scopes", async () => {
    await mounted()
    await openMenuFor('src')
    expect(menuItem('Search…').getAttribute('title')).toBe(
      'Search inside this folder, this file, or the whole workspace',
    )
  })

  // Move to… is on *every* file row (`scope: 'file'` alone, no `needs` and no
  // gating on marks — the single move is the N=1 case of one code path), and
  // `moveCount` is the count `batchFor` settles for the clicked row, read here as
  // hint text only. This is the one place the singular/plural copy is pinned.
  it("the Move item's hint counts the batch this row would move", async () => {
    await mounted()

    // No marks at all: the item is there and names one file.
    await openMenuFor('notes.md')
    expect(menuItem('Move to…').getAttribute('title')).toBe('Move this file into another folder')

    // Two marks of one folder, menu on a marked row: the whole batch.
    await markRows('notes.md', 'todo.txt')
    await openMenuFor('notes.md')
    expect(menuItem('Move to…').getAttribute('title')).toBe(
      'Move these 2 files into another folder',
    )

    // The same marks, menu on an *unmarked* file: the narrowing shows in the copy
    // before anything is sent, and the marks stay highlighted.
    await openMenuFor('src/a.py')
    expect(menuItem('Move to…').getAttribute('title')).toBe('Move this file into another folder')
    expect(useTreeStore.getState().marked).toEqual(['notes.md', 'todo.txt'])

    // Marks that cross parents: `batchFor` narrows to the clicked row.
    await markRows('notes.md', 'src/a.py')
    await openMenuFor('notes.md')
    expect(menuItem('Move to…').getAttribute('title')).toBe('Move this file into another folder')

    // Presence never moves with the count, and a folder row or the root row has no
    // such item at all, marked or not.
    await openMenuFor('src')
    expect(menuLabels()).not.toContain('Move to…')
    await openMenuFor('')
    expect(menuLabels()).not.toContain('Move to…')
  })

  // The subject is resolved once, at the moment of the click, so the move flow
  // never reads the marks later.
  it('routes Move to… to the batch move flow, on that row', async () => {
    const moves: unknown[] = []
    await mounted([], moves)

    await markRows('notes.md', 'todo.txt')
    await openMenuFor('notes.md')
    clickMenuItem('Move to…')
    expect(moves.at(-1)).toEqual({ paths: ['notes.md', 'todo.txt'], parent: '' })
    // The menu reads the batch, it never clears it.
    expect(useTreeStore.getState().marked).toEqual(['notes.md', 'todo.txt'])

    // A plain right-click on one file is the N=1 case of the same item.
    act(() => useTreeStore.getState().clearMarks())
    await openMenuFor('src/a.py')
    clickMenuItem('Move to…')
    expect(moves.at(-1)).toEqual({ paths: ['src/a.py'], parent: 'src' })
  })

  // The table, not a condition, decides whether a menu is opened at all —
  // `openMenu` returns early on an empty list. Search is a `scope: 'row'` item, so
  // it is part of the floor of every shape the table can be handed, and the
  // leanest one the navigator actually has (the root row: no Open, not mutable)
  // still gets a menu.
  it('a row that offers almost nothing still gets a menu, because of Search', async () => {
    await mounted()
    await openMenuFor('')
    expect(menuLabels()).toContain('Search…')
  })
})

describe('the header search button', () => {
  // The button's subject is the tree's, so the disabled state is the same answer
  // `commandTarget()` gives the chords: no focused row that exists, no button.
  it('is disabled while there is no row to search, enabled once one is', async () => {
    await mounted()
    const button = screen.getByTestId('tree-search')
    expect(button).toBeEnabled()

    act(() => useTreeStore.getState().setFocused('src'))
    expect(screen.getByTestId('tree-search')).toBeEnabled()

    // A focused row that stopped existing (a re-list dropped it) leaves the command
    // with no subject, so the button goes idle again rather than promising a search
    // of a path the tree no longer shows.
    act(() => useTreeStore.getState().setFocused('gone'))
    await waitFor(() => expect(screen.getByTestId('tree-search')).toBeDisabled())
  })

  it('a click hands the focused row to the search flow', async () => {
    const searches: CommandTarget[] = []
    await mounted(searches)
    act(() => useTreeStore.getState().setFocused('src'))
    fireEvent.click(screen.getByTestId('tree-search'))

    expect(searches.at(-1)).toMatchObject({ path: 'src', name: 'src', dir: true })
    // The tree's selection is untouched: a search is not a file open.
    expect(useTreeStore.getState().selected).toBeNull()
  })
})

// The marks as the user and a screen reader meet them: a third row state, the
// `role="tree"` selection reporting the batch rather than the pane's file, and the
// count in the footer. The state itself is the store's; what lives here is the
// rendering.
describe('the batch on screen', () => {
  it('marks a row on Ctrl+click, without opening anything new', async () => {
    await mounted()
    expect(screen.queryByTestId('tree-mark-count')).toBeNull()

    fireEvent.click(row('src/a.py'), { ctrlKey: true })
    fireEvent.click(row('notes.md'), { ctrlKey: true })
    await waitFor(() => expect(useTreeStore.getState().marked).toEqual(['src/a.py', 'notes.md']))

    expect(row('src/a.py')).toHaveAttribute('data-marked')
    expect(row('notes.md')).toHaveAttribute('data-marked')
    expect(row('src')).not.toHaveAttribute('data-marked')
    // The footer says how many, in words a scrolling tree cannot hide.
    expect(screen.getByTestId('tree-mark-count')).toHaveTextContent('2 selected')
    // A marked row is still just a row: a single click never touches the pane's file.
    expect(useTreeStore.getState().selected).toBeNull()
  })

  // A multi-selectable `role="tree"` has to report its selected set, so the marks
  // answer `aria-selected` while they last — and the pane's file does, when they
  // do not. The pane's file is what a double-click (or any non-click activation)
  // records; a single click never moves it.
  it('aria-selected follows the batch while there are marks', async () => {
    await mounted()

    // A double-click opens the file, and the pane's file is what the tree reports
    // while there is no batch.
    fireEvent.doubleClick(row('notes.md'))
    await waitFor(() => expect(useTreeStore.getState().selected?.path).toBe('notes.md'))
    expect(row('notes.md')).toHaveAttribute('aria-selected', 'true')
    expect(row('src/a.py')).toHaveAttribute('aria-selected', 'false')

    // Ctrl+click two rows, then take one back out: the batch and the pane's file
    // are now two different rows, and the tree reports the batch.
    fireEvent.click(row('src/a.py'), { ctrlKey: true })
    fireEvent.click(row('notes.md'), { ctrlKey: true })
    fireEvent.click(row('notes.md'), { ctrlKey: true })
    await waitFor(() => expect(useTreeStore.getState().marked).toEqual(['src/a.py']))
    expect(useTreeStore.getState().selected?.path).toBe('notes.md')
    expect(row('src/a.py')).toHaveAttribute('aria-selected', 'true')
    expect(row('notes.md')).toHaveAttribute('aria-selected', 'false')

    // A plain click ends the batch, and the pane's file is what the tree reports
    // again — a single click does not move it.
    fireEvent.click(row('src/a.py'))
    await waitFor(() => expect(useTreeStore.getState().marked).toEqual([]))
    expect(row('notes.md')).toHaveAttribute('aria-selected', 'true')
    expect(row('src/a.py')).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByTestId('tree-mark-count')).toBeNull()
  })

  // The keyboard reaches the marks through the tree view's own range, so a
  // Shift+ArrowDown in a real row has to show up as a mark on that row.
  it('Shift+ArrowDown marks the row the focus moved to', async () => {
    await mounted()
    fireEvent.click(row('notes.md'), { ctrlKey: true })
    await waitFor(() => expect(useTreeStore.getState().marked).toEqual(['notes.md']))

    fireEvent.keyDown(row('notes.md'), { key: 'ArrowDown', shiftKey: true })
    await waitFor(() =>
      expect(useTreeStore.getState().marked).toEqual(expect.arrayContaining(['todo.txt'])),
    )
    expect(screen.getByTestId('tree-mark-count')).toHaveTextContent('2 selected')
  })
})

// The gesture that opens a file moved from the single click to the double click.
describe('the open gesture', () => {
  it('opens a file on double-click, not on a single click', async () => {
    await mounted()

    // A single click focuses the row but never opens it.
    fireEvent.click(row('notes.md'))
    await waitFor(() => expect(useTreeStore.getState().focused).toBe('notes.md'))
    expect(useTreeStore.getState().selected).toBeNull()

    // A double-click is the pointer gesture that opens the file.
    fireEvent.doubleClick(row('notes.md'))
    await waitFor(() => expect(useTreeStore.getState().selected?.path).toBe('notes.md'))
  })

  // A folder is not something a code pane could load, and its toggle belongs to the
  // single click: a double-click must neither open it nor flip the branch.
  it('leaves a folder to its single-click toggle', async () => {
    await mounted()

    // mounted() left the branch open; the double-click must not collapse it.
    fireEvent.doubleClick(row('src'))
    expect(useTreeStore.getState().expanded.src).toBe(true)
    expect(useTreeStore.getState().selected).toBeNull()
  })
})

function listCalls(prefix: string): number {
  return callsTo(calls, prefix)
}
