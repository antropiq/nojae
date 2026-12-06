import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import { useEditorStore } from '../src/store/editor'
import { useTreeStore } from '../src/store/tree'
import {
  demoListings,
  resetTree,
  routeCalls,
  stubTreeRoutes,
  type Disk,
  type RecordedCall,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The chord wiring, behavioural half.
//
// The old suite proved the wiring by *mounting the pane and reaching a registry*:
// `registerCreateChord`, `registerDeleteChord`, `registerRenameChord`,
// `registerRefreshChord`. That structural half is now a lint rule — a `register*`
// function cannot be defined in `src/` at all (`local/no-app-registry`) — so what
// is left to prove is the part a registry could never prove: that a keystroke on a
// real row reaches the flow that owns the answer, with the row the keyboard is on
// as its subject.
//
// The arrows, Home/End, Enter and Space belong to `@mui/x-tree-view` and are not
// re-implemented here (DESIGN-SYSTEM §7); the two cases that touch them only check
// that the tree's own command half leaves them alone.
//
// The window-level chords (Ctrl+S, Ctrl+W, Ctrl+P) are the pane's and the search
// dialog's, and are asserted where those surfaces exist.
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

const disk: Disk = { extra: false }
let calls: RecordedCall[] = []

function row(path: string): HTMLElement {
  const el = document.querySelector(`[data-path="${path}"]`)
  if (!el) throw new Error(`no row for ${path}`)
  return el as HTMLElement
}

/** The tree container, which is what holds the roving tabindex and therefore what
 * receives a row's keystroke. */
function tree(): HTMLElement {
  return document.querySelector('[data-testid="tree"]') as HTMLElement
}

function press(key: string, over: Partial<KeyboardEventInit> = {}): void {
  fireEvent.keyDown(tree(), { key, ...over })
}

async function mounted() {
  render(
    <Providers>
      <WorkspaceNavigator />
    </Providers>,
  )
  await waitFor(() => expect(document.querySelector('[data-path="notes.md"]')).not.toBeNull())
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(document.querySelector('[data-path="src/a.py"]')).not.toBeNull())
  act(() => useTreeStore.getState().setExpanded('src/core', true))
  await waitFor(() =>
    expect(document.querySelector('[data-path="src/core/job.py"]')).not.toBeNull(),
  )
}

/** Focus a row the way a click on a *file* row does: the store's mirror of the
 * caret moves, and no branch is toggled on the way. */
async function focusRow(path: string) {
  fireEvent.click(row(path))
  await waitFor(() => expect(useTreeStore.getState().focused).toBe(path))
}

/** The root row as a subject: it cannot be clicked without collapsing the tree, so
 * the caret is placed the way the library places it — on the store's mirror. */
function focusRoot(): void {
  act(() => useTreeStore.getState().setFocused(''))
}

beforeEach(() => {
  disk.extra = false
  resetTree('/work/machine/demo')
  calls = stubTreeRoutes({ listings: (path) => LISTINGS[path] ?? demoListings(disk)(path) })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the four chords reach the flow that owns the answer', () => {
  it('n opens the create input in the folder the caret is on', async () => {
    await mounted()
    await focusRow('src')

    press('n')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({
        mode: 'create',
        parent: 'src',
        isDir: false,
      }),
    )
    // The chord consumed the key: the library's own type-ahead (a printable key
    // jumps to the next row whose label starts with it) must not also have moved the
    // caret, or the input would be about a row the user is not on.
    expect(useTreeStore.getState().focused).toBe('src')
    // The chord asked for a name; it issued no request of its own.
    expect(routeCalls(calls, '/api/fs/create')).toHaveLength(0)
  })

  it('N asks for a folder instead, on the same row', async () => {
    await mounted()
    await focusRow('src')

    press('N', { shiftKey: true })
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({
        mode: 'create',
        parent: 'src',
        isDir: true,
      }),
    )
  })

  // A file row is not a folder, so the new thing goes into the folder that lists it
  // — the same answer the context menu's item gives.
  it('n on a file row names the folder that lists it', async () => {
    await mounted()
    await focusRow('src/a.py')

    press('n')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({ mode: 'create', parent: 'src' }),
    )
  })

  it('F2 opens the rename input, prefilled, for the focused row', async () => {
    await mounted()
    await focusRow('src/a.py')

    press('F2')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({
        mode: 'rename',
        path: 'src/a.py',
        value: 'a.py',
      }),
    )
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
  })

  // Delete *asks*: the confirmation names the row the caret was on, and the trash
  // move is the dialog's.
  it('Delete raises the confirmation for the focused row', async () => {
    await mounted()
    await focusRow('src/core/job.py')

    press('Delete')
    await waitFor(() =>
      expect(useEditorStore.getState().deletePrompt?.paths).toMatchObject([
        {
          path: 'src/core/job.py',
          name: 'job.py',
          dir: false,
        },
      ]),
    )
    expect(routeCalls(calls, '/api/fs/file')).toHaveLength(0)
    expect(useEditorStore.getState().open).toHaveLength(0)
  })

  // The root is never a rename or delete candidate: the working location has no name
  // to change and is not deletable.
  it('F2 and Delete do nothing on the root row', async () => {
    await mounted()
    focusRoot()

    press('F2')
    press('Delete')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(useTreeStore.getState().editing).toBeNull()
    expect(useEditorStore.getState().deletePrompt).toBeNull()
  })

  // `r` is the header button's promise for one folder: its listing and the git marks
  // that ride on it, and nothing else. A file row's refresh means the folder that
  // lists it — the only listing that row can be wrong about.
  it('r re-lists the focused folder only', async () => {
    await mounted()
    await focusRow('src/a.py')

    const before = calls.length
    press('r')
    await waitFor(() => expect(calls.length).toBeGreaterThan(before))
    const asked = calls.slice(before)
    expect(asked.some((call) => call.url.startsWith('/api/fs/tree?path=src'))).toBe(true)
    expect(asked.some((call) => /\/api\/fs\/tree\?path=&/.test(call.url))).toBe(false)
  })

  // A modifier chord is never one of ours: Ctrl/Alt/Meta make the key the browser's
  // or another surface's, and no keystroke may add a row to a batch.
  it('a modifier chord is not a tree chord', async () => {
    await mounted()
    await focusRow('src')

    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
      press('n', { [mod]: true })
      press('F2', { [mod]: true })
      press('Delete', { [mod]: true })
      press('r', { [mod]: true })
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(useTreeStore.getState().editing).toBeNull()
    expect(useEditorStore.getState().deletePrompt).toBeNull()
    expect(useTreeStore.getState().marked).toEqual([])
  })
})

describe('the name input owns the keyboard', () => {
  // The bug the guard exists for: a chord that typed into the input instead of the
  // tree. The container sees the keydowns of everything inside it, including the
  // input's own row, so a chord that answered while the input was up would both eat
  // the keystroke and move the caret out of a half-typed name.
  it('every chord is ignored while the input is on screen', async () => {
    await mounted()
    await focusRow('src/a.py')
    press('F2')
    await waitFor(() =>
      expect(document.querySelector('[data-testid="tree-name-input"]')).not.toBeNull(),
    )

    const field = document.querySelector('[data-testid="tree-name-input"]') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'half-typ' } })

    const before = calls.length
    for (const key of ['n', 'N', 'F2', 'Delete', 'r']) press(key)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The typed name is untouched, the subject is still the row it was opened on,
    // and nothing was asked of the server.
    expect(useTreeStore.getState().editing?.value).toBe('half-typ')
    expect(useTreeStore.getState().focused).toBe('src/a.py')
    expect(calls.length).toBe(before)
  })

  // Escape reaches the input, and the input answers it: the tree's guard is what
  // lets it.
  it('Escape drops the input and leaves the tree where it was', async () => {
    await mounted()
    await focusRow('src/a.py')
    press('F2')
    await waitFor(() =>
      expect(document.querySelector('[data-testid="tree-name-input"]')).not.toBeNull(),
    )

    const field = document.querySelector('[data-testid="tree-name-input"]') as HTMLInputElement
    fireEvent.keyDown(field, { key: 'Escape' })

    await waitFor(() => expect(useTreeStore.getState().editing).toBeNull())
    expect(useTreeStore.getState().focused).toBe('src/a.py')
  })

  // The library's own navigation is untouched by the command half: a row that takes
  // the DOM focus moves the caret, and the store's mirror of it follows — which is
  // what gives the next chord its subject.
  it('the caret follows the focused row, and the next chord means that row', async () => {
    await mounted()
    await focusRow('notes.md')

    act(() => row('src').focus())
    await waitFor(() => expect(useTreeStore.getState().focused).toBe('src'))

    press('F2')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({ mode: 'rename', path: 'src' }),
    )
  })
})

describe('the keyboard and the menu agree about the subject', () => {
  // A right-click is a focus change first, so the chord after it means that row —
  // the menu and the keyboard cannot disagree about "this file".
  it('a right-click takes the focus, and the next chord acts on that row', async () => {
    await mounted()
    await focusRow('notes.md')

    fireEvent.contextMenu(row('src/core/job.py'))
    await waitFor(() => expect(useTreeStore.getState().focused).toBe('src/core/job.py'))

    press('F2')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({
        mode: 'rename',
        path: 'src/core/job.py',
      }),
    )
  })

  // …and the same for a chord issued after a menu item: the row the menu was opened
  // on is the row the key means.
  it('a menu item and a chord answer about one row', async () => {
    await mounted()
    await focusRow('notes.md')

    fireEvent.contextMenu(row('src/a.py'))
    await waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull())
    const rename = [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === 'Rename…',
    )
    if (!rename) throw new Error('no Rename… item')
    fireEvent.click(rename)
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({ mode: 'rename', path: 'src/a.py' }),
    )
    act(() => useTreeStore.getState().cancelEditing())

    press('F2')
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({ mode: 'rename', path: 'src/a.py' }),
    )
  })
})
