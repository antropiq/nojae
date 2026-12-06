// The three sentences the tree's two modals say, apart from the components that
// render them: each is the honest singular or plural of a count the dialog holds,
// and a label a test can read without mounting anything.
//
// Nothing here decides what a delete *is* or whether a destination is allowed — the
// server owns those. These are the copy choices: what the trash can bring back, and
// what `Move N files` reads like at N=1.

/** `Move 3 files`, with the honest singular at N=1. It is the move dialog's title
 * *and* its button label, because both name the action the click performs. */
export function moveCountLabel(count: number): string {
  return count === 1 ? 'Move 1 file' : `Move ${count} files`
}

/** The title of one row's question, with the honest plural for a set. */
export function deleteTitleLabel(names: readonly string[]): string {
  return names.length === 1 ? `Delete ${names[0]}` : `Delete ${names.length} paths`
}

/** The scope line: a folder means everything inside it, and the honest sentence says
 * so. A set says its own count. */
export function deleteScopeLabel(dir: boolean, count = 1): string {
  if (count > 1) return `these ${count} paths`
  return dir ? 'this folder and everything inside it' : 'this file'
}

/** The one case the delete confirmation warns about: unsaved edits are the only
 * thing the trash cannot bring back. */
export function dirtyBuffersWarning(count: number): string {
  if (count <= 0) return ''
  return count === 1
    ? 'An open buffer of this file has changes that are not on disk, and they will be lost.'
    : `${count} open buffers under these paths have changes that are not on disk, and they will be lost.`
}
