// The three sentences the tree's two modals say, apart from the components that
// render them: each is the honest singular or plural of a count the dialog holds,
// and a label a test can read without mounting anything.
//
// Nothing here decides what a delete *is* or whether a destination is allowed — the
// server owns those. These are the copy choices: what the trash can bring back, and
// what `Move N files` reads like at N=1. The wording itself lives in the catalogue
// (`editor.tree.delete.*` / `editor.tree.move.*`) and is read at call time, so a
// language switch reaches the next render without a remount.

import { tr } from '../../../shared/i18n'

/** `Move 3 files`, with the honest singular at N=1. It is the move dialog's title
 * *and* its button label, because both name the action the click performs. */
export function moveCountLabel(count: number): string {
  return count === 1
    ? tr('editor.tree.move.titleOne')
    : tr('editor.tree.move.titleMany', { count })
}

/** The title of one row's question, with the honest plural for a set. */
export function deleteTitleLabel(names: readonly string[]): string {
  return names.length === 1
    ? tr('editor.tree.delete.titleOne', { name: names[0] })
    : tr('editor.tree.delete.titleMany', { count: names.length })
}

/** The scope line: a folder means everything inside it, and the honest sentence says
 * so. A set says its own count. */
export function deleteScopeLabel(dir: boolean, count = 1): string {
  if (count > 1) return tr('editor.tree.delete.scopeMany', { count })
  return dir ? tr('editor.tree.delete.scopeFolder') : tr('editor.tree.delete.scopeFile')
}

/** The one case the delete confirmation warns about: unsaved edits are the only
 * thing the trash cannot bring back. */
export function dirtyBuffersWarning(count: number): string {
  if (count <= 0) return ''
  return count === 1
    ? tr('editor.tree.delete.warningOne')
    : tr('editor.tree.delete.warningMany', { count })
}