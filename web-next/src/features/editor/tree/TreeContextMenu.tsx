// The tree's context menu: a Material `Menu` whose items are the ordered table's
// answer for the row that was clicked (`shared/domain/tree-menu`), never a
// condition per item.
//
// The menu is a snapshot: the item list is built once, when it opens, because an
// item appearing or vanishing under the cursor mid-click is how a menu misfires.
// Every item acts on the row the menu was opened on — which the navigator made the
// tree's focused row before opening — so the menu has no private idea of what
// "this file" means, and a keyboard chord and a menu item answer about one row.
//
// An item the app cannot honour is *not offered*: the navigator only passes the
// actions it can carry out, and an item with no action is dropped here rather than
// rendered as a button that does nothing.

import { Menu, MenuItem } from '@mui/material'

import type { TreeMenuItem, TreeMenuItemId } from '../../../shared/domain/tree-menu'
import type { CommandTarget } from '../../../store/tree'

/** One action per item id. The navigator owns what each one does. */
export type MenuActionMap = Partial<Record<TreeMenuItemId, (target: CommandTarget) => void>>

export interface TreeContextMenuProps {
  x: number
  y: number
  /** The table's answer for the clicked row, in its order. */
  items: TreeMenuItem[]
  actions: MenuActionMap
  /** The row the menu was opened on, already re-read as the tree's subject. */
  target: CommandTarget | null
  onClose: () => void
}

export function TreeContextMenu({ x, y, items, actions, target, onClose }: TreeContextMenuProps) {
  // Only the items this app can actually carry out are rendered.
  const offered = items.filter((item) => actions[item.id])
  if (!offered.length) return null

  const run = (id: TreeMenuItemId) => {
    onClose()
    // The subject is the row the menu opened on. If it stopped existing between the
    // right-click and here, every command that needs one declines.
    if (!target) return
    actions[id]?.(target)
  }

  return (
    <Menu
      open
      onClose={onClose}
      // The menu opens at the pointer, and Material clamps it to the viewport.
      anchorReference="anchorPosition"
      anchorPosition={{ top: y, left: x }}
      slotProps={{ paper: { elevation: 8 } }}
    >
      {offered.map((item) => (
        <MenuItem
          key={item.id}
          data-testid={`tree-menu-${item.id}`}
          title={item.title}
          onClick={() => run(item.id)}
          sx={item.danger ? { color: 'error.main' } : undefined}
        >
          {item.label}
        </MenuItem>
      ))}
    </Menu>
  )
}
