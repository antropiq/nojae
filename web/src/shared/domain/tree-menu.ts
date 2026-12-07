// The workspace tree's context menu, as data: one ordered table of items, each
// saying which rows it applies to, with the template a list over the answer.
// Adding an item is one row of data.
//
// Two rules the table keeps:
//
//   * an item is **absent rather than disabled-and-lying**: `Close` only when a
//     buffer is open for that file, `View diff…` only when git has a committed
//     side, `Rename…` / `Delete` never on the root row (the working location is
//     neither renamable nor deletable, and there is no listing above it to type
//     a new name into);
//   * a row that cannot be mutated *and* has nothing else to offer gets no menu
//     at all — an empty list is the caller's signal not to open one, because a
//     menu of one useless item is worse than no menu.
//
// Nothing here knows whether a path is *allowed* to be written: that answer is
// the server's, so there is no deny-list and no path policy in this file — only
// the flags the caller already holds.
//
// The wording lives in the catalogue (`editor.tree.menu.*`): a row holds the key
// (with its interpolation values), and `treeMenuItems` resolves it when it builds
// the answer, so the caller only ever reads strings.

import { tr } from '../i18n'

/** Which rows an item exists for at all: any row, a folder (the root counts), or a file. */
export type TreeMenuScope = 'row' | 'dir' | 'file'

/** A flag the caller must confirm before the item exists. */
export type TreeMenuNeed = 'isMarkdown' | 'diffable' | 'hasBuffer' | 'mutable'

/** The id of every item the table can offer — a caller keys its behaviour on these. */
export type TreeMenuItemId =
  | 'open'
  | 'search'
  | 'preview'
  | 'new-file'
  | 'new-folder'
  | 'view-diff'
  | 'rename'
  | 'move-batch'
  | 'delete'
  | 'close'
  | 'refresh'
  | 'copy-path'

/** What the caller knows about the row the menu is being built for. */
export type TreeMenuFlags = {
  /** The row is a folder — the root row counts as one. */
  dir: boolean
  /** The row is the workspace root itself. */
  isRoot: boolean
  /** The row's name ends in `.md`. */
  isMarkdown: boolean
  /** Git says this file has a committed side to compare. */
  diffable: boolean
  /** A tab already holds this file. */
  hasBuffer: boolean
  /** The row may be renamed/deleted — false for the root. */
  mutable: boolean
  /** Quoted in the delete item's hint. */
  trashRetentionDays: number
  /** How many rows the move item's batch covers. */
  moveCount: number
  /** How many paths the delete item covers — the marked set when the row is in it. */
  deleteCount: number
}

/** One item as the menu renders it, with the wording already read from the
 * catalogue. */
export type TreeMenuItem = {
  id: TreeMenuItemId
  label: string
  danger: boolean
  title: string
}

/** The wording of one item, as catalogue keys with their interpolation values. */
type TreeMenuText = { key: string; options?: Record<string, unknown> }

/** The hint of an item, read from the row's own flags. */
type TreeMenuTitle = TreeMenuText | ((flags: TreeMenuFlags) => TreeMenuText)

type TreeMenuItemRow = {
  id: TreeMenuItemId
  label: TreeMenuText
  scope: TreeMenuScope
  title: TreeMenuTitle
  needs?: TreeMenuNeed
  danger?: boolean
}

// The one order every row kind is built from.
const ITEMS: readonly TreeMenuItemRow[] = [
  {
    id: 'open',
    label: { key: 'editor.tree.menu.open' },
    title: { key: 'editor.tree.menu.openTitle' },
    scope: 'file',
  },
  // `scope: 'row'` covers file, folder and root, and there is no `needs` flag —
  // asking "where is this string?" is honest for every row, unlike Close (needs
  // a buffer) or View diff… (needs a committed side). So a folder or the root,
  // which have no Open, get Search as their *first* item.
  {
    id: 'search',
    label: { key: 'editor.tree.menu.search' },
    title: { key: 'editor.tree.menu.searchTitle' },
    scope: 'row',
  },
  // Preview needs its own flag rather than being read off an open record — a
  // tree row carries no language, and the menu is built before any read happens.
  {
    id: 'preview',
    label: { key: 'editor.tree.menu.preview' },
    title: { key: 'editor.tree.menu.previewTitle' },
    scope: 'file',
    needs: 'isMarkdown',
  },
  {
    id: 'new-file',
    label: { key: 'editor.tree.menu.newFile' },
    title: { key: 'editor.tree.menu.newFileTitle' },
    scope: 'dir',
  },
  {
    id: 'new-folder',
    label: { key: 'editor.tree.menu.newFolder' },
    title: { key: 'editor.tree.menu.newFolderTitle' },
    scope: 'dir',
  },
  {
    id: 'view-diff',
    label: { key: 'editor.tree.menu.viewDiff' },
    title: { key: 'editor.tree.menu.viewDiffTitle' },
    scope: 'file',
    needs: 'diffable',
  },
  {
    id: 'rename',
    label: { key: 'editor.tree.menu.rename' },
    title: { key: 'editor.tree.menu.renameTitle' },
    scope: 'row',
    needs: 'mutable',
  },
  // Directly after Rename…, the same mutation family, yet not redundant:
  // Rename… asks for the *full target path* in a field labelled as a name,
  // Move to… asks for the destination **folder** alone and lists every path it
  // is about to move.
  // There is deliberately no `needs` flag: `scope: 'file'` is exactly the set of
  // rows this item can honour, while a flag would have to answer "is this
  // writable", which is never this file's business. `moveCount` feeds the hint
  // only, never presence: a plain right-click on one unmarked file is the N=1
  // case of this same item.
  {
    id: 'move-batch',
    label: { key: 'editor.tree.menu.moveTo' },
    scope: 'file',
    title: (flags) =>
      flags.moveCount > 1
        ? { key: 'editor.tree.menu.moveManyTitle', options: { count: flags.moveCount } }
        : { key: 'editor.tree.menu.moveOneTitle' },
  },
  {
    id: 'delete',
    label: { key: 'editor.tree.menu.delete' },
    scope: 'row',
    needs: 'mutable',
    danger: true,
    title: (flags) =>
      flags.deleteCount > 1
        ? {
            key: 'editor.tree.menu.deleteManyTitle',
            options: { count: flags.deleteCount, days: flags.trashRetentionDays },
          }
        : { key: 'editor.tree.menu.deleteOneTitle', options: { days: flags.trashRetentionDays } },
  },
  {
    id: 'close',
    label: { key: 'editor.tree.menu.close' },
    title: { key: 'editor.tree.menu.closeTitle' },
    scope: 'file',
    needs: 'hasBuffer',
  },
  {
    id: 'refresh',
    label: { key: 'editor.tree.menu.refresh' },
    title: { key: 'editor.tree.menu.refreshTitle' },
    scope: 'dir',
  },
  {
    id: 'copy-path',
    label: { key: 'editor.tree.menu.copyPath' },
    title: { key: 'editor.tree.menu.copyPathTitle' },
    scope: 'row',
  },
]

// Which rows each scope covers. `row` is any row; `dir` is a folder *or* the
// synthetic root (both are folders a new name goes into); `file` is a file row.
function inScope(scope: TreeMenuScope, flags: Pick<TreeMenuFlags, 'dir' | 'isRoot'>): boolean {
  if (scope === 'row') return true
  if (scope === 'dir') return flags.dir
  return !flags.dir && !flags.isRoot
}

/**
 * The items for one row, in the table's order — or an empty list, which is the
 * caller's signal not to open a menu at all.
 */
export function treeMenuItems(flags: TreeMenuFlags): TreeMenuItem[] {
  const out: TreeMenuItem[] = []
  for (const item of ITEMS) {
    if (!inScope(item.scope, flags)) continue
    if (item.needs && !flags[item.needs]) continue
    const title = typeof item.title === 'function' ? item.title(flags) : item.title
    out.push({
      id: item.id,
      label: tr(item.label.key, item.label.options),
      danger: item.danger === true,
      title: tr(title.key, title.options),
    })
  }
  return out
}

/** The ids a row offers — for a test, or for a caller that keys behaviour on them. */
export function treeMenuItemIds(flags: TreeMenuFlags): TreeMenuItemId[] {
  return treeMenuItems(flags).map((item) => item.id)
}
