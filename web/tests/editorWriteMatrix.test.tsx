import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import { TreeDialogs } from '../src/features/editor/tree/TreeDialogs'
import { useTreeMutations } from '../src/features/editor/tree/use-tree-mutations'
import { useTreeReads } from '../src/features/editor/tree/use-tree-reads'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import { useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useSessionStore } from '../src/store/session'
import { useChatStore } from '../src/store/chat'
import { ROOT, useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import { jsonResponse, resetTree, stubTreeRoutes, type RecordedCall } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The combinations that belong to no single route's suite.
//
// Each write flow has its own file (save, create, rename, notices). What lives
// here is what only appears when two of them are strung together, or when one of
// them meets the layer that is *not* its own: the token's life across a rename, a
// folder rename with a dirty buffer inside it, a delete that swallows one, the
// freshness probe landing on a save in flight, and the tree's chords while a
// dialog holds the keyboard. Those are the shapes a user actually performs, and
// each of them is a bug a per-route suite would pass right over.
//
// The route rules themselves (the gate, the 409s, the streaming refusal) stay the
// server's and are asserted in tests/test_editorfs_write.py; nothing here
// re-litigates them, and nothing here knows the deny-list.
// ---------------------------------------------------------------------------

const store = () => useEditorStore.getState()

// A fake disk, because these tests are about a *sequence*: a listing that never
// changed after a create or a rename would let the next step pass on state the
// previous step never produced. One entry per path, kept by the route stub below,
// so the tree re-lists what the mutation claims it wrote.
const SEED: FsTreeEntry[] = [
  { name: 'src', path: 'src', dir: true, children: true, mtime: 1000 },
  { name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 },
  { name: 'b.py', path: 'src/b.py', dir: false, size: 4, mtime: 1000 },
]

function parentOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

interface DiskEntry {
  path: string
  dir: boolean
  size: number | null
  mtime: number
}

// Each write answers a *later* mtime than the one before it (the clock the fake disk
// keeps), and a rename answers the moved entry's own — that asymmetry is the thing
// the loop test is about: the save token survives a move untouched and moves on only
// when bytes are written.
function stubDisk(overrides: DiskEntry[] = []): RecordedCall[] {
  const disk = new Map<string, DiskEntry>(
    SEED.map((entry) => [
      entry.path,
      {
        path: entry.path,
        dir: entry.dir,
        size: entry.dir ? null : (entry.size ?? 4),
        mtime: entry.mtime,
      },
    ]),
  )
  for (const extra of overrides) {
    disk.set(extra.path, { ...extra })
  }
  let clock = 1000
  const later = () => {
    clock += 1000
    return clock
  }

  const listingFor = (folder: string): FsTreeEntry[] =>
    [...disk.values()]
      .filter((entry) => parentOf(entry.path) === folder)
      .map((entry) => ({
        name: nameOf(entry.path),
        path: entry.path,
        dir: entry.dir,
        mtime: entry.mtime,
        ...(entry.dir ? { children: true } : { size: entry.size ?? 0 }),
      }))

  return stubTreeRoutes({
    listings: listingFor,
    file: (path) => ({
      text: disk.get(path)?.dir ? '' : 'one\n',
      mtime: disk.get(path)?.mtime ?? 1000,
    }),
    write: (url, init) => {
      const route = url.split('?')[0]
      if (route === '/api/fs/rename' && init?.method === 'POST') {
        const { from, to } = JSON.parse(String(init.body)) as { from: string; to: string }
        const entry = disk.get(from)
        const isDir = entry?.dir ?? false
        // The whole subtree travels, as it does on a real filesystem.
        for (const [path, value] of [...disk.entries()]) {
          if (path !== from && !path.startsWith(`${from}/`)) continue
          const moved = to + path.slice(from.length)
          disk.delete(path)
          disk.set(moved, { ...value, path: moved })
        }
        return jsonResponse({
          from,
          to,
          dir: isDir,
          size: entry?.size ?? 4,
          // The moved entry's own mtime: a rename writes no bytes, so an open
          // buffer of it stays fresh and its save token stays valid.
          mtime: disk.get(to)?.mtime ?? 1000,
        })
      }
      if (route === '/api/fs/create' && init?.method === 'POST') {
        const { path, dir } = JSON.parse(String(init.body)) as { path: string; dir: boolean }
        const mtime = later()
        disk.set(path, { path, dir, size: dir ? null : 0, mtime })
        return jsonResponse({ path, dir, size: 0, mtime })
      }
      if (route === '/api/fs/file' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { path: string }
        const mtime = later()
        const entry = disk.get(body.path)
        if (entry) entry.mtime = mtime
        return jsonResponse({ path: body.path, size: 6, mtime })
      }
      if (route === '/api/fs/file' && init?.method === 'DELETE') {
        const path = new URL(url, 'http://local').searchParams.get('path') ?? ''
        const entry = disk.get(path)
        for (const candidate of [...disk.keys()]) {
          if (candidate === path || candidate.startsWith(`${path}/`)) disk.delete(candidate)
        }
        return jsonResponse({
          path,
          dir: !!entry?.dir,
          entries: 0,
          trashedTo: `.nojae/trash/abc-${nameOf(path)}`,
        })
      }
      return null
    },
  })
}

function calls(mock: RecordedCall[], prefix: string): RecordedCall[] {
  return mock.filter((call) => call.url.split('?')[0] === prefix)
}

function writes(mock: RecordedCall[]): RecordedCall[] {
  return calls(mock, '/api/fs/file').filter((call) => call.method === 'PUT')
}

beforeEach(() => {
  resetTree('/w')
  stubDisk()
  useSessionStore.getState().setActiveView('editor')
  useChatStore.setState({ phase: 'idle' })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

/** The tree's reads and its three writes, over the store's opened branches — the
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

async function seed(view: Flow): Promise<void> {
  await view.result.current.reads.load(ROOT)
  await view.result.current.reads.load('src')
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(view.result.current.reads.entryFor('src/a.py')).not.toBeNull())
}

function pending() {
  const editing = useTreeStore.getState().editing
  if (!editing) throw new Error('no name input is open')
  return editing
}

describe('a buffer the whole way round: create, type, save, rename, save', () => {
  // One stub for the whole loop, so the fake clock is continuous and every step reads
  // a disk the previous step actually wrote. The claim is about the save *token*: the
  // create answers one, a save re-baselines on its payload, a rename leaves it alone
  // (no bytes were written), and the next save is accepted *because* of that. A step
  // that re-stamped the number on its own would make the last save look stale.
  it('the token survives a rename, and the second save sends it', async () => {
    const view = flow()
    const disk = stubDisk()
    await seed(view)

    // Create, through the flow the menu items and the n/N chords both use.
    act(() => useTreeStore.getState().startCreate('src', false, view.result.current.reads.entryFor))
    act(() => useTreeStore.getState().updateEditingValue('new.py'))
    expect((await view.result.current.mutations.submitCreate(pending())).ok).toBe(true)

    const record = store().recordFor('src/new.py')
    expect(record).not.toBeNull()
    expect(record?.dirty).toBe(false)
    const createdToken = record?.mtime ?? 0

    store().updateText('src/new.py', 'mine\n')
    expect(store().recordFor('src/new.py')?.dirty).toBe(true)
    expect((await store().saveFile('src/new.py')).ok).toBe(true)
    expect(store().recordFor('src/new.py')?.dirty).toBe(false)
    const savedToken = store().recordFor('src/new.py')?.mtime ?? 0
    expect(savedToken).toBeGreaterThan(createdToken)

    // The rename, through the flow the menu and F2 both use.
    act(() => useTreeStore.getState().startRename('src/new.py', view.result.current.reads.entryFor))
    act(() => useTreeStore.getState().updateEditingValue('moved.py'))
    expect((await view.result.current.mutations.submitRename(pending())).ok).toBe(true)

    const moved = store().recordFor('src/moved.py')
    expect(moved).not.toBeNull()
    expect(moved?.mtime).toBe(savedToken) // the move wrote no bytes
    expect(moved?.dirty).toBe(false)
    expect(moved?.text).toBe('mine\n')

    store().updateText('src/moved.py', 'more\n')
    const result = await store().saveFile('src/moved.py')
    const puts = writes(disk).map(
      (call) => JSON.parse(String(call.body)) as Record<string, unknown>,
    )

    expect(result.ok).toBe(true)
    expect(puts).toHaveLength(2)
    expect(puts[1]?.path).toBe('src/moved.py')
    expect(puts[1]?.ifUnmodifiedSince).toBe(savedToken)
    expect(store().open.filter((item) => item.kind === 'file' && item.dirty)).toHaveLength(0)
    // The row exists under its new name in the re-listed folder, which is what the
    // second rename step of the loop would need.
    await waitFor(() => expect(view.result.current.reads.entryFor('src/moved.py')).not.toBeNull())
  })

  // A folder rename is the same promise multiplied: every buffer under it moves
  // whether or not the user was looking at it, and each keeps its own edits.
  it('a renamed folder repoints every buffer under it, still dirty, saving to the new path', async () => {
    const view = flow()
    const disk = stubDisk()
    await seed(view)
    await store().openFile('src/a.py')
    await store().openFile('src/b.py')
    const tokens = store().open.map((item) => (item.kind === 'file' ? item.mtime : null))
    store().updateText('src/a.py', 'dirty a\n')
    store().updateText('src/b.py', 'dirty b\n')

    act(() => useTreeStore.getState().startRename('src', view.result.current.reads.entryFor))
    act(() => useTreeStore.getState().updateEditingValue('renamed'))
    expect((await view.result.current.mutations.submitRename(pending())).ok).toBe(true)

    expect(store().open.map((item) => item.path)).toEqual(['renamed/a.py', 'renamed/b.py'])
    store().open.forEach((item, index) => {
      const file = item.kind === 'file' ? item : null
      expect(file?.dirty).toBe(true)
      expect(file?.stale).toBe(false)
      expect(file?.deleted).toBe(false)
      expect(file?.mtime).toBe(tokens[index])
      expect(file?.text).toContain('dirty')
    })

    const saved = await store().saveAllDirty()
    expect(saved.saved).toEqual(['renamed/a.py', 'renamed/b.py'])
    expect(store().open.filter((item) => item.kind === 'file' && item.dirty)).toHaveLength(0)
    expect(writes(disk).map((call) => JSON.parse(String(call.body)).path)).toEqual([
      'renamed/a.py',
      'renamed/b.py',
    ])
  })
})

describe('a mutation meeting the layer that is not its own', () => {
  // The probe and the save are both readers/writers of one record, and the order of
  // their awaits is not fixed. The `saving` guard has to win: a stat taken before the
  // write landed must not put another writer's text into the buffer and call it the
  // baseline.
  it('a probe landing while a save is in flight leaves the buffer alone', async () => {
    stubDisk()
    const opened = await store().openFile('src/a.py')
    store().updateText('src/a.py', 'mine\n')
    expect(opened?.kind === 'file' ? opened.mtime : null).toBe(1000)

    let resolveSave: (value: Response) => void = () => {}
    const savePending = new Promise<Response>((resolve) => {
      resolveSave = resolve
    })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      const route = String(url).split('?')[0]
      if (init?.method === 'PUT') return savePending
      // A stat saying the disk moved to a *different* mtime, which is what a silent
      // reload would follow.
      if (route === '/api/fs/stat') {
        return Promise.resolve(
          jsonResponse({
            paths: [{ path: 'src/a.py', exists: true, mtime: 9999, size: 6, dir: false }],
          }),
        )
      }
      if (route === '/api/fs/file') {
        return Promise.resolve(
          jsonResponse({ path: 'src/a.py', text: 'written elsewhere\n', mtime: 9999, size: 18 }),
        )
      }
      return Promise.resolve(jsonResponse({}))
    })

    const saving = store().saveFile('src/a.py')
    expect(store().recordFor('src/a.py')?.saving).toBe(true)
    // The read that opened the buffer is not part of what the probe costs.
    const openReads = fetchMock.mock.calls.length

    await store().probeOpenFiles()
    // Nothing moved: the buffer keeps its text and its old token, and no file read was
    // issued for it (the read below the probe would be a reload).
    expect(store().recordFor('src/a.py')?.text).toBe('mine\n')
    expect(store().recordFor('src/a.py')?.mtime).toBe(1000)
    expect(store().recordFor('src/a.py')?.stale).toBe(false)
    const asked = fetchMock.mock.calls.slice(openReads).map(([url, init]) => ({
      url: String(url).split('?')[0],
      method: String(init?.method ?? 'GET'),
    }))
    expect(asked.filter((call) => call.url === '/api/fs/stat')).toHaveLength(1)
    expect(
      asked.filter((call) => call.url === '/api/fs/file' && call.method === 'GET'),
    ).toHaveLength(0)

    // The save then lands, and its own answer is what the record takes.
    resolveSave(jsonResponse({ path: 'src/a.py', size: 5, mtime: 5000 }))
    expect((await saving).ok).toBe(true)
    const after = store().recordFor('src/a.py')
    expect(after?.text).toBe('mine\n')
    expect(after?.baseline).toBe('mine\n')
    expect(after?.dirty).toBe(false)
    expect(after?.mtime).toBe(5000)
  })

  // The delete's promise is that unsaved work is *named* before it goes, once: one
  // dialog for one action, not a confirm per buffer.
  it('deleting a folder with dirty buffers warns once and closes every buffer under it', async () => {
    const view = flow()
    stubDisk()
    await seed(view)
    await store().openFile('src/a.py')
    await store().openFile('src/b.py')
    store().updateText('src/a.py', 'unsaved a\n')
    store().updateText('src/b.py', 'unsaved b\n')

    store().requestDelete({ path: 'src', name: 'src', dir: true })
    expect(store().deletePrompt).toMatchObject({
      paths: [{ path: 'src', dir: true }],
      dirtyBuffers: 2,
    })

    const disk = stubDisk()
    const result = await store().confirmDelete()
    expect(result.ok).toBe(true)
    expect(store().open).toHaveLength(0)
    // One confirmation about the folder, not one per buffer.
    expect(useNoticesStore.getState().notices.map((item) => item.tone)).toEqual(['ok'])
    // The notice quotes the *route's* batch, not a client-side guess: the server named
    // `.nojae/trash/abc-src`, and that is the word of record the confirmation shows
    // (the reserved folder is not listable in the tree).
    expect(useNoticesStore.getState().notices[0]?.text).toContain('.nojae/trash/abc-src')
    // And the work is gone, which is why the dialog asked first.
    expect(store().open.filter((item) => item.kind === 'file' && item.dirty)).toHaveLength(0)
    expect(writes(disk)).toHaveLength(0)
  })

  // A marked set deletes as a set: the prompt names every path, and the confirm sends
  // one request per path — the whole point of the multi-selection.
  it('a multi-path prompt deletes every path it names, and counts a dirty buffer once', async () => {
    const view = flow()
    const disk = stubDisk()
    await seed(view)
    await store().openFile('src/a.py')
    store().updateText('src/a.py', 'unsaved\n')

    store().requestDelete([
      { path: 'src/a.py', name: 'a.py', dir: false },
      { path: 'src/b.py', name: 'b.py', dir: false },
    ])
    expect(store().deletePrompt?.paths.map((row) => row.path)).toEqual(['src/a.py', 'src/b.py'])
    // One buffer under one of the two paths: counted once, not per path.
    expect(store().deletePrompt?.dirtyBuffers).toBe(1)

    const result = await store().confirmDelete()
    expect(result.ok).toBe(true)
    expect(result.paths).toEqual(['src/a.py', 'src/b.py'])
    // One DELETE request per path of the set.
    const deletes = calls(disk, '/api/fs/file').filter((call) => call.method === 'DELETE')
    expect(deletes).toHaveLength(2)
    expect(store().open).toHaveLength(0)
  })

  // A refusal stops the set at the path that was refused: nothing is deleted behind
  // an answer the user has not seen, and the paths that landed are named in the answer.
  it('a refusal in the middle of the set stops the rest and names what landed', async () => {
    const disk = stubTreeRoutes({
      listings: () => [],
      write: (url, init) => {
        const path = new URL(url, 'http://local').searchParams.get('path') ?? ''
        if (init?.method === 'DELETE') {
          if (path === 'src/blocked.py') {
            return jsonResponse({ detail: 'this file is protected' }, false, 403)
          }
          return jsonResponse({ path, dir: false, entries: 0, trashedTo: '.nojae/trash/abc/x' })
        }
        return null
      },
    })

    const result = await useEditorStore.getState().trashPaths([
      'src/a.py',
      'src/blocked.py',
      'src/c.py',
    ])
    expect(result.ok).toBe(false)
    expect(result.trashed).toEqual(['src/a.py'])
    // The refusal stopped the set at the path that was refused: the first was
    // deleted, the second was requested and refused, and the third was never asked.
    const asked = calls(disk, '/api/fs/file').map((call) => call.url)
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('src%2Fa.py')
    expect(asked[1]).toContain('src%2Fblocked.py')
  })
})

describe('the tree and the dialogs, side by side', () => {
  // The keyboard model needs no "a dialog is open" test in the key handler, and this
  // says why: the dialogs are not inside the tree container, and a modal keeps the
  // caret inside itself. So a key pressed while a dialog is on screen is never seen
  // by the tree at all — asserted on the mounted DOM rather than reasoned about.
  it('a key pressed while a dialog is open reaches neither the tree nor a chord', async () => {
    Element.prototype.scrollIntoView = () => {}
    stubDisk()
    const host = document.createElement('div')
    document.body.appendChild(host)
    render(
      <Providers>
        <WorkspaceNavigator />
        <TreeDialogs
          onSubmitMove={async () => ({ ok: true })}
          onConfirmDelete={async () => {
            await store().confirmDelete()
          }}
          shownEntriesOf={() => 0}
        />
      </Providers>,
    )
    await waitFor(() => expect(document.querySelector('[data-path="src"]')).not.toBeNull())
    act(() => useTreeStore.getState().setExpanded('src', true))
    await waitFor(() => expect(document.querySelector('[data-path="src/a.py"]')).not.toBeNull())

    // A folder row has the focus, and the delete confirm is open for it.
    act(() => useTreeStore.getState().setFocused('src'))
    store().requestDelete({ path: 'src', name: 'src', dir: true })
    const dialog = await waitFor(() => {
      const node = document.querySelector('[data-testid="tree-delete-dialog"]')
      expect(node).not.toBeNull()
      return node as HTMLElement
    })

    // The promise the confirmation makes *before* the request exists: the workspace's
    // reserved trash folder, spelled like the server's, and said to be a place the pane
    // cannot open. The exact batch belongs to the route's `trashedTo`, quoted by the
    // notice once the delete answers.
    const keeps = document.querySelector('[data-testid="tree-delete-keeps"]')
    expect(keeps?.textContent).toContain('.nojae/trash')
    expect(keeps?.textContent).toContain('reserved')
    expect(keeps?.textContent).not.toContain('logs/trash')

    for (const key of ['n', 'N', 'F2', 'Delete', 'r', 'ArrowDown']) {
      fireEvent.keyDown(dialog, { key, bubbles: true, cancelable: true })
    }
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(useTreeStore.getState().editing).toBeNull()
    expect(useTreeStore.getState().focused).toBe('src')
    expect(store().deletePrompt?.paths[0]?.path).toBe('src') // still being answered

    // Control: the same key *does* reach the tree from inside the tree, so the silence
    // above is the DOM, not a chord that stopped working.
    const tree = document.querySelector('[data-testid="tree"]') as HTMLElement
    fireEvent.keyDown(tree, { key: 'F2', bubbles: true, cancelable: true })
    await waitFor(() =>
      expect(useTreeStore.getState().editing).toMatchObject({ mode: 'rename', path: 'src' }),
    )

    act(() => useTreeStore.getState().cancelEditing())
    store().cancelDelete()
    host.remove()
  })
})
