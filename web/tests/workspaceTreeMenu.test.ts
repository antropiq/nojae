import { describe, expect, it } from 'vitest'

import { treeMenuItemIds, treeMenuItems, type TreeMenuFlags } from '../src/shared/domain/tree-menu'

// ---------------------------------------------------------------------------
// The menu as data: one ordered table, and the two rules it keeps — an item is
// absent rather than disabled-and-lying, and a row with nothing honest to offer
// answers an empty list, which is the caller's signal not to open a menu.
//
// What is asserted here is the table's own answer for each row kind, built from
// the flags the navigator holds (the row's shape, git's answer, the open
// buffers). That the navigator reads a row into those flags, and that each item
// reaches the flow that owns its answer, is the navigator's test.
// ---------------------------------------------------------------------------

// A caller that holds only some of the flags still answers every field, so the
// three shapes below are complete rather than partial.
const root: TreeMenuFlags = {
  dir: true,
  isRoot: true,
  isMarkdown: false,
  diffable: false,
  hasBuffer: false,
  mutable: false,
  trashRetentionDays: 30,
  moveCount: 0,
  deleteCount: 1,
}
const folder: TreeMenuFlags = { ...root, isRoot: false, mutable: true }
const file: TreeMenuFlags = { ...root, dir: false, isRoot: false, mutable: true }

describe('the menu table: exactly the items a row kind can honour', () => {
  it('the root offers creating, listing and its own path — never mutating itself', () => {
    expect(treeMenuItemIds(root)).toEqual([
      'search',
      'new-file',
      'new-folder',
      'refresh',
      'copy-path',
    ])
  })

  it('a folder offers creating, mutating, listing and its path', () => {
    expect(treeMenuItemIds(folder)).toEqual([
      'search',
      'new-file',
      'new-folder',
      'rename',
      'delete',
      'refresh',
      'copy-path',
    ])
  })

  it('a file offers opening and its path, and nothing it cannot do', () => {
    expect(treeMenuItemIds(file)).toEqual([
      'open',
      'search',
      'rename',
      'move-batch',
      'delete',
      'copy-path',
    ])
  })

  it('Preview only for a markdown row, between Open and View diff…', () => {
    // The flag is the row's name, answered before any read happens; without it
    // the item is absent, not disabled-and-lying.
    expect(treeMenuItemIds(file)).not.toContain('preview')
    expect(treeMenuItemIds({ ...file, isMarkdown: true })).toEqual([
      'open',
      'search',
      'preview',
      'rename',
      'move-batch',
      'delete',
      'copy-path',
    ])
  })

  it('View diff… only with a committed side, Close only with an open buffer', () => {
    expect(treeMenuItemIds({ ...file, diffable: true })).toContain('view-diff')
    expect(treeMenuItemIds({ ...file, hasBuffer: true })).toContain('close')
    expect(treeMenuItemIds({ ...file, diffable: true, hasBuffer: true })).toEqual([
      'open',
      'search',
      'view-diff',
      'rename',
      'move-batch',
      'delete',
      'close',
      'copy-path',
    ])
    expect(treeMenuItemIds({ ...file, diffable: true, hasBuffer: true, isMarkdown: true })).toEqual(
      [
        'open',
        'search',
        'preview',
        'view-diff',
        'rename',
        'move-batch',
        'delete',
        'close',
        'copy-path',
      ],
    )
    // None of these flags is ever read on a folder or the root: they describe a
    // file, so `scope: 'file'` must exclude them even when a caller sets them.
    expect(
      treeMenuItemIds({ ...folder, diffable: true, hasBuffer: true, isMarkdown: true }),
    ).toEqual(treeMenuItemIds(folder))
    expect(treeMenuItemIds({ ...root, diffable: true, hasBuffer: true, isMarkdown: true })).toEqual(
      treeMenuItemIds(root),
    )
  })

  // The caller opens *no* menu when this answers with nothing (a menu of one
  // useless item is worse than no menu). No row of a real tree is in that case —
  // every kind has an honest minimum — but the table decides that, not the
  // caller, so a caller can always ask. This shape (not a folder, but the root,
  // so not mutable and with no Open) is the leanest one the table can be handed,
  // and even it gets a menu: Search and Copy relative path are both honest for
  // it — and Move to… is deliberately absent, because `scope: 'file'` excludes
  // the root row (a batch is files only), which cannot raise this floor.
  it('always has a floor, so no real row is left menu-less', () => {
    expect(treeMenuItemIds({ ...root, dir: false })).toEqual(['search', 'copy-path'])
  })

  it('every item carries a label and a hint that says what it does', () => {
    for (const flags of [root, folder, file]) {
      for (const item of treeMenuItems(flags)) {
        expect(item.label).toBeTruthy()
        expect(item.title).toBeTruthy()
      }
    }
    const items = treeMenuItems({ ...folder, trashRetentionDays: 45 })
    expect(items.find((item) => item.id === 'delete')?.title).toContain('45 days')
    expect(items.find((item) => item.id === 'delete')?.danger).toBe(true)
    expect(items.find((item) => item.id === 'refresh')?.danger).toBe(false)
    // Delete is the only `danger` row: Move to… refuses rather than destroys, and
    // the destination is chosen in a modal that lists the paths first.
    for (const item of treeMenuItems({ ...file, moveCount: 3 })) {
      expect(item.danger).toBe(item.id === 'delete')
    }
    // `moveCount` is a count of rows for the hint, never a claim about
    // writability and never anything else's flag: a file row has the item at 0.
    expect(treeMenuItemIds({ ...file, moveCount: 0 })).toContain('move-batch')
    expect(treeMenuItemIds({ ...file, moveCount: 7 })).toContain('move-batch')
  })
})

describe('the hints an item writes for its row', () => {
  // The one place the singular/plural copy of the move item is pinned: presence
  // never moves with the count, only the wording does.
  it('the Move item counts the batch this row would move', () => {
    const title = (flags: TreeMenuFlags): string | undefined =>
      treeMenuItems(flags).find((item) => item.id === 'move-batch')?.title

    expect(title(file)).toBe('Move this file into another folder')
    expect(title({ ...file, moveCount: 2 })).toBe('Move these 2 files into another folder')
    // A folder row and the root row have no such item at all, marked or not.
    expect(title(folder)).toBeUndefined()
    expect(title(root)).toBeUndefined()
  })

  it('the Delete hint quotes the retention the caller holds', () => {
    const flags: TreeMenuFlags = { ...file, trashRetentionDays: 30 }
    expect(treeMenuItems(flags).find((item) => item.id === 'delete')?.title).toBe(
      'Move this to the trash — it stays there for 30 days',
    )
  })

  it('the Search hint names all three scopes, on every row kind', () => {
    for (const flags of [root, folder, file]) {
      expect(treeMenuItems(flags).find((item) => item.id === 'search')?.title).toBe(
        'Search inside this folder, this file, or the whole workspace',
      )
    }
  })
})
