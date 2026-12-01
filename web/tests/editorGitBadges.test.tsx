import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Box } from '@mui/material'

import { Providers } from '../src/app/providers'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import { queryClient } from '../src/app/query-client'
import { statusRefusal } from '../src/features/editor/git/use-git-status'
import { MARK_LABELS, buildGitMarks, type GitMarkKind } from '../src/features/editor/git/git-marks'
import { fsStatusPayload } from '../src/shared/api/schema/fs'
import { ROOT } from '../src/store/tree'
import { useEditorStore } from '../src/store/editor'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import {
  callsTo,
  cachedEntryFor,
  demoListings,
  resetTree,
  stubTreeRoutes,
  type Disk,
  type RecordedCall,
  type StubOptions,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The tree's second decoration: which files of the working location are unstaged.
//
// Three things are pinned here, and each is a rule the old code had to learn the
// hard way:
//
//   * **one request for the whole work tree** — the count of `/api/fs/status`
//     calls is what proves no row asked for its own answer;
//   * **a failure and "no entries" stay distinguishable** — a work tree that could
//     not be read says so, while a clean one and a folder that is not a repository
//     say nothing;
//   * **the marks are a decoration** — a git failure never blocks the listing, a
//     row, or opening a file.
//
// Colour is asserted through a reference painted by the role itself, so no hex
// appears in this file, and the marker's *words* are asserted beside it: colour is
// never the only signal.
// ---------------------------------------------------------------------------

// This suite runs without vitest globals, so Testing Library does not register its
// automatic cleanup: take the rendered tree back down here.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

const disk: Disk = { extra: false }
let calls: RecordedCall[] = []

function row(path: string): HTMLElement | null {
  return document.querySelector(`[data-path="${path}"]`)
}

/** The marker of one row, or null when that row is not marked. The root row's
 * qualifier is `root`, as everywhere else in the tree's testids. */
function badge(path: string): HTMLElement | null {
  return document.querySelector(`[data-testid="tree-git-badge-${path === '' ? 'root' : path}"]`)
}

function statusCalls(): number {
  return callsTo(calls, '/api/fs/status')
}

/** The computed colour of one element, for the role comparisons below. */
function paintedColor(el: Element): string {
  return getComputedStyle(el).backgroundColor
}

/** The three roles a marker can be drawn in, painted by the theme itself. */
function roleColors(): Record<'success' | 'warning' | 'error', string> {
  render(
    <Providers>
      <Box data-testid="git-role-success" sx={{ bgcolor: 'success.main' }} />
      <Box data-testid="git-role-warning" sx={{ bgcolor: 'warning.main' }} />
      <Box data-testid="git-role-error" sx={{ bgcolor: 'error.main' }} />
    </Providers>,
  )
  return {
    success: paintedColor(screen.getByTestId('git-role-success')),
    warning: paintedColor(screen.getByTestId('git-role-warning')),
    error: paintedColor(screen.getByTestId('git-role-error')),
  }
}

/** Mount the navigator over `status`, with the root and `src` both open. */
async function mounted(
  status: StubOptions['status'],
  statusFailure?: StubOptions['statusFailure'],
) {
  resetTree('/work/machine/demo')
  calls = stubTreeRoutes({ listings: demoListings(disk), status, statusFailure })
  render(
    <Providers>
      <WorkspaceNavigator />
    </Providers>,
  )
  await waitFor(() => expect(row('notes.md')).not.toBeNull())
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(row('src/a.py')).not.toBeNull())
  // The marks arrive alongside the listings, and a badge is what the cases below
  // read: wait for the answer to have landed before counting or asserting one.
  await waitFor(() => expect(statusCalls()).toBeGreaterThanOrEqual(1))
  await act(async () => {})
}

/** The changed work tree most cases share: one file of each of three kinds, one of
 * them nested, and a folder that is changed only through what it holds. */
const CHANGED: NonNullable<StubOptions['status']> = {
  repo: true,
  root: '/work/machine/demo',
  atToplevel: true,
  entries: [
    { path: 'notes.md', kind: 'modified', comparable: true },
    { path: 'todo.txt', kind: 'untracked', comparable: false },
    { path: 'src/a.py', kind: 'deleted', comparable: true },
  ],
  truncated: false,
}

/** The same tree, answered clean: no entries, and still a repository. */
const CLEAN: NonNullable<StubOptions['status']> = { ...CHANGED, entries: [] }

/** A work tree git could not answer anything about. */
const BROKEN: StubOptions['statusFailure'] = {
  status: 504,
  detail: 'git is not available, so file status cannot be reported',
}

beforeEach(() => {
  disk.extra = false
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe('one request for the whole work tree', () => {
  // The rule the whole feature is built on: the answer is for the tree, not for a
  // row. Five marked rows across two folders, and the count stays what one row
  // would cost.
  it('marks every row of a many-row tree from one status request', async () => {
    await mounted(CHANGED)

    expect(badge('notes.md')).not.toBeNull()
    expect(badge('todo.txt')).not.toBeNull()
    expect(badge('src/a.py')).not.toBeNull()
    // The folders that *hold* a change, and the workspace root: a collapsed branch
    // still hints at what it hides.
    expect(badge('src')).not.toBeNull()
    expect(badge('')).not.toBeNull()

    // One git query for all of them, however many rows are on screen.
    expect(statusCalls()).toBe(1)
  })

  // Expanding another folder costs a listing, never a second git query: the answer
  // already covers the whole work tree.
  it('expanding a folder re-lists it without asking git again', async () => {
    await mounted(CHANGED)
    const before = statusCalls()

    act(() => useTreeStore.getState().setExpanded('empty', true))
    await waitFor(() => expect(callsTo(calls, '/api/fs/tree?path=empty')).toBe(1))

    expect(statusCalls()).toBe(before)
  })

  // The refresh button's promise has two halves, and the marks are one query for
  // the whole tree whichever way the tree is shaped.
  it('the header refresh re-reads the marks once', async () => {
    await mounted(CHANGED)
    const before = statusCalls()

    fireEvent.click(screen.getByTestId('tree-refresh'))
    await waitFor(() => expect(statusCalls()).toBe(before + 1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(statusCalls()).toBe(before + 1)
  })

  // The marks are the other half of what the refresh button promises, and the view
  // switch makes the same one: the WorkBench agent writes files while the Editor is
  // hidden, and a row that changed there is what the user expects marked on the way
  // back. Still one query, however big the tree is.
  it('coming back to the Editor tab re-reads the marks once', async () => {
    await mounted(CHANGED)
    const before = statusCalls()

    act(() => useSessionStore.getState().setActiveView('workbench'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(statusCalls()).toBe(before)

    act(() => useSessionStore.getState().setActiveView('editor'))
    await waitFor(() => expect(statusCalls()).toBe(before + 1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(statusCalls()).toBe(before + 1)
  })

  // A re-read changes no row: the listings of a tree the user is typing into are
  // left alone, and the marks still come back.
  it('re-reads the marks while a name is being typed, without re-listing anything', async () => {
    await mounted(CHANGED)
    act(() => useTreeStore.getState().startCreate('src', false, cachedEntryFor))
    act(() => useTreeStore.getState().updateEditingValue('half-typ'))

    const lists = callsTo(calls, '/api/fs/tree')
    const before = statusCalls()
    act(() => useSessionStore.getState().setActiveView('workbench'))
    act(() => useSessionStore.getState().setActiveView('editor'))

    await waitFor(() => expect(statusCalls()).toBe(before + 1))
    expect(callsTo(calls, '/api/fs/tree')).toBe(lists)
  })

  // A working location that is not a repository is the *silent* case: the answer is
  // an empty list, and the tree simply looks the same.
  it('a location that is not a repository marks nothing and says nothing', async () => {
    await mounted({ repo: false, root: null, atToplevel: true, entries: [], truncated: false })

    expect(badge('notes.md')).toBeNull()
    expect(badge('src')).toBeNull()
    expect(badge('')).toBeNull()
    expect(screen.queryByTestId('tree-git-error')).toBeNull()
    expect(screen.queryByTestId('tree-git-truncated')).toBeNull()
  })
})

describe('the marker, per kind', () => {
  it('colours each kind by its role, and the three are not the same colour', async () => {
    await mounted(CHANGED)
    const roles = roleColors()

    expect(paintedColor(badge('todo.txt') as Element)).toBe(roles.success)
    expect(paintedColor(badge('notes.md') as Element)).toBe(roles.warning)
    expect(paintedColor(badge('src/a.py') as Element)).toBe(roles.error)
    expect(roles.success).not.toBe(roles.warning)
    expect(roles.warning).not.toBe(roles.error)
  })

  // The kind travels as data, so a test (and a later style) can read what a marker
  // means without reading its colour.
  it('says which kind each marker is', async () => {
    await mounted(CHANGED)
    expect(badge('notes.md')).toHaveAttribute('data-kind', 'modified')
    expect(badge('todo.txt')).toHaveAttribute('data-kind', 'untracked')
    expect(badge('src/a.py')).toHaveAttribute('data-kind', 'deleted')
    // A folder is never itself a status entry: its mark is the subtree hint.
    expect(badge('src')).toHaveAttribute('data-kind', 'below')
    expect(badge('')).toHaveAttribute('data-kind', 'below')
  })

  // Colour is never the only signal: the marker names itself, in the words a reader
  // gets and in the hint a pointer gets.
  it('names what it means, in words', async () => {
    await mounted(CHANGED)

    expect(badge('todo.txt')).toHaveAccessibleName(MARK_LABELS.untracked)
    expect(badge('notes.md')).toHaveAccessibleName(MARK_LABELS.modified)
    expect(badge('src')).toHaveAccessibleName(MARK_LABELS.below)
    expect(badge('notes.md')).toHaveAttribute('title', MARK_LABELS.modified)
  })

  // A row can be ellipsised away down to nothing; the marker cannot, because it is
  // the only thing that says *why* this row looks different.
  it('is never shrunk away by a long name', async () => {
    await mounted(CHANGED)
    expect(getComputedStyle(badge('notes.md') as Element).flexShrink).toBe('0')
  })

  // Every kind the server can answer with is drawn, not only the three above.
  it('draws every kind the server answers with', async () => {
    const kinds: { kind: GitMarkKind; path: string }[] = [
      { kind: 'added', path: 'notes.md' },
      { kind: 'renamed', path: 'todo.txt' },
      { kind: 'conflict', path: 'src/a.py' },
    ]
    await mounted({
      ...CHANGED,
      entries: kinds.map(({ kind, path }) => ({
        path,
        kind,
        comparable: kind !== 'added',
      })),
    })

    for (const { kind, path } of kinds) {
      expect(badge(path)).toHaveAttribute('data-kind', kind)
      expect(badge(path)).toHaveAccessibleName(MARK_LABELS[kind])
    }
  })
})

describe('a failure is kept apart from an empty answer', () => {
  // The 504 the route answers when git is missing, timed out or broken. "Nothing
  // changed" and "git could not run" must not blur, so the line is said — in the
  // server's own words, which are about its tooling and are not this file's to
  // re-spell.
  it('says so, in the server’s own words, and marks nothing', async () => {
    await mounted(CLEAN, BROKEN)

    const line = screen.getByTestId('tree-git-error')
    expect(line).toHaveTextContent('git is not available, so file status cannot be reported')
    expect(line).toHaveAttribute('role', 'alert')
    // A failed read marks nothing: an absent marker is honest while the answer is
    // missing, and a stale one from a previous read would not be.
    expect(badge('notes.md')).toBeNull()
    expect(badge('')).toBeNull()
  })

  // The pair, asserted together: a clean work tree draws the same picture and says
  // nothing, which is exactly how the two answers are told apart.
  it('a clean work tree says nothing, which is how it differs from a failure', async () => {
    await mounted(CLEAN)
    expect(screen.queryByTestId('tree-git-error')).toBeNull()
    expect(badge('notes.md')).toBeNull()
  })

  // The decoration rule, in the case that matters: git broke, and the tree is a
  // file browser first.
  it('a git failure never blocks the tree, and never blocks opening a file', async () => {
    await mounted(CLEAN, BROKEN)

    // Every folder still listed, every row still there.
    expect(row('notes.md')).not.toBeNull()
    expect(row('src/a.py')).not.toBeNull()
    expect(screen.getByTestId('tree-git-error')).toBeInTheDocument()

    // And the click still selects the row, and the file still opens.
    fireEvent.click(row('notes.md') as HTMLElement)
    await waitFor(() => expect(useTreeStore.getState().selected?.path).toBe('notes.md'))
    await act(async () => {
      await useEditorStore.getState().openFile('notes.md')
    })
    expect(useEditorStore.getState().recordFor('notes.md')).not.toBeNull()
  })

  // The server's cap on the status list: some changed files have no marker, and a
  // reader has to be able to tell that from a work tree that really is clean.
  it('the truncated listing is hinted, and the marks it does have are still drawn', async () => {
    await mounted({ ...CHANGED, truncated: true })
    expect(screen.getByTestId('tree-git-truncated')).toBeInTheDocument()
    expect(badge('notes.md')).not.toBeNull()
  })

  // The sentence for a failure with no body to read, and for one that has one.
  it('names a request that never answered by its status', () => {
    expect(statusRefusal({ status: 504, body: null })).toBe('Could not read the git status (504)')
    expect(statusRefusal({ body: { detail: 'git status failed: exit 128' } })).toBe(
      'git status failed: exit 128',
    )
  })
})

describe('the diff affordance the marks drive', () => {
  const menuLabels = (): string[] =>
    [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent?.trim() ?? '',
    )

  function openMenuFor(path: string) {
    fireEvent.contextMenu(row(path) as HTMLElement)
  }

  // The `comparable` flag is the server's answer to "is there a committed side?",
  // and the menu reads it as presence: an untracked or newly added file is marked
  // in the tree and has no *View diff…* item — absent, not disabled.
  it('offers View diff… only where there is a committed side', async () => {
    await mounted(CHANGED)

    openMenuFor('notes.md') // modified, comparable
    expect(menuLabels()).toContain('View diff…')

    openMenuFor('src/a.py') // deleted: the committed side is the whole answer
    expect(menuLabels()).toContain('View diff…')

    openMenuFor('todo.txt') // untracked: marked, and nothing to diff against
    expect(menuLabels()).not.toContain('View diff…')
  })

  it('offers it for nothing on a folder row or the root', async () => {
    await mounted(CHANGED)
    openMenuFor('src')
    expect(menuLabels()).not.toContain('View diff…')
    openMenuFor('')
    expect(menuLabels()).not.toContain('View diff…')
  })

  // An added file is marked like a modified one and diffed like an untracked one.
  it('withholds it for a file that is new since the last commit', async () => {
    await mounted({
      ...CHANGED,
      entries: [{ path: 'notes.md', kind: 'added', comparable: false }],
    })
    expect(badge('notes.md')).toHaveAttribute('data-kind', 'added')
    openMenuFor('notes.md')
    expect(menuLabels()).not.toContain('View diff…')
  })

  // While there is no answer there is no committed side *known*, which is the same
  // honest absence — the item is never offered on a guess.
  it('withholds it when git could not be asked', async () => {
    await mounted(CLEAN, BROKEN)
    openMenuFor('notes.md')
    expect(menuLabels()).not.toContain('View diff…')
  })

  // The item reaches the flow that owns its answer: one diff tab for the row that
  // was clicked.
  it('View diff… opens the diff tab of the row it was opened on', async () => {
    await mounted(CHANGED)
    openMenuFor('notes.md')
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === 'View diff…',
    ) as HTMLElement
    fireEvent.click(item)

    await waitFor(() => expect(useEditorStore.getState().open).toHaveLength(1))
    expect(useEditorStore.getState().open[0]).toMatchObject({ kind: 'diff', path: 'notes.md' })
  })
})

describe('the index the rows read', () => {
  const marks = (
    entries: {
      path: string
      kind: string
      comparable: boolean
      oldPath?: string
    }[],
    flags: {
      repo: boolean
      root: string | null
      atToplevel: boolean
      truncated: boolean
    } = { repo: true, root: '/work/demo', atToplevel: true, truncated: false },
  ) => {
    const parsed = fsStatusPayload.safeParse({ ...flags, entries })
    if (!parsed.success) throw new Error('fixture does not match the payload schema')
    return buildGitMarks(parsed.data.entries, {
      repo: parsed.data.repo,
      atToplevel: parsed.data.atToplevel,
      truncated: parsed.data.truncated,
    })
  }

  // Every ancestor, the workspace root included: a collapsed branch at any depth
  // hints at what it hides.
  it('marks every folder above a changed file', () => {
    const indexed = marks([{ path: 'src/core/deep/job.py', kind: 'modified', comparable: true }])
    for (const dir of ['src', 'src/core', 'src/core/deep', '']) {
      expect(indexed.hasUnstagedBelow(dir)).toBe(true)
      expect(indexed.markFor(dir, true)).toBe('below')
    }
    // A folder that is not an ancestor is not hinted — and a path that merely
    // shares a prefix is not either.
    expect(indexed.hasUnstagedBelow('src/corex')).toBe(false)
    expect(indexed.markFor('other', true)).toBeNull()
  })

  // The flag the menu keys on, and only that flag.
  it('answers the diffable question with the server’s flag', () => {
    const indexed = marks([
      { path: 'a.py', kind: 'modified', comparable: true },
      { path: 'b.py', kind: 'untracked', comparable: false },
      { path: 'c.py', kind: 'added', comparable: false },
      { path: 'd.py', kind: 'renamed', comparable: true },
    ])
    expect(indexed.isDiffable('a.py')).toBe(true)
    expect(indexed.isDiffable('d.py')).toBe(true)
    expect(indexed.isDiffable('b.py')).toBe(false)
    expect(indexed.isDiffable('c.py')).toBe(false)
    expect(indexed.isDiffable('gone.py')).toBe(false)
  })

  // The index answers a path with the entry the server spelled, `oldPath` and all —
  // a caller that needs the payload's own field reads it rather than re-deriving it.
  it('answers a path with the entry it was given', () => {
    const indexed = marks([{ path: 'b.py', kind: 'renamed', comparable: true, oldPath: 'a.py' }])
    expect(indexed.entryFor('b.py')).toMatchObject({ kind: 'renamed', oldPath: 'a.py' })
    expect(indexed.entryFor('a.py')).toBeNull()
  })

  // A git kind belongs to a file. A listing and a status answer that disagree about
  // one path leave that row unmarked rather than decorated with a claim about a
  // folder.
  it('never draws a git kind on a folder row', () => {
    const indexed = marks([{ path: 'src', kind: 'deleted', comparable: true }])
    expect(indexed.markFor('src', true)).toBeNull()
    // The same path read as a file row keeps its kind.
    expect(indexed.markFor('src', false)).toBe('deleted')
    // And the folder that merely *holds* a change gets the subtree hint instead.
    const nested = marks([{ path: 'src/a.py', kind: 'modified', comparable: true }])
    expect(nested.markFor('src', true)).toBe('below')
    expect(nested.markFor('src', false)).toBeNull()
  })

  // A kind this build does not know still parses — and is left unmarked rather than
  // guessed at, because the marks are a decoration and must not break the read.
  it('leaves an unknown kind unmarked', () => {
    const indexed = marks([{ path: 'a.py', kind: 'typechange', comparable: true }])
    expect(indexed.markFor('a.py', false)).toBeNull()
    expect(indexed.isUnstaged('a.py')).toBe(true)
  })

  // The root row belongs to no listing, but the index spells it as the folder whose
  // path is the empty string — so anything at all is below it.
  it('answers the root row from the whole work tree', () => {
    expect(marks([]).markFor(ROOT, true)).toBeNull()
    const indexed = marks([{ path: 'src/a.py', kind: 'untracked', comparable: false }])
    expect(indexed.markFor(ROOT, true)).toBe('below')
    expect(indexed.hasUnstagedBelow(ROOT)).toBe(true)
  })

  // The payload's own flags travel to the row that has to explain a short list.
  it('carries the payload’s flags about itself', () => {
    const indexed = marks([], { repo: false, root: null, atToplevel: true, truncated: false })
    expect(indexed.repo).toBe(false)
    expect(indexed.atToplevel).toBe(true)
    expect(indexed.truncated).toBe(false)
    expect(indexed.markFor('notes.md', false)).toBeNull()
  })
})
