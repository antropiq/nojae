// The tree's four commands — create, rename, delete, refresh — as one slice: a key
// says which command, one dispatch carries it out.
//
// There is no registry here on purpose. The previous shape had four `register*Chord`
// slots so the tree could stay a read model and never import the write halves. A
// store can read those halves through a selector, so the wiring layer has no reason
// to exist — and a slot that nobody filled in is a key that silently does nothing.
//
// The key handler itself lives with the tree view (the component owns the DOM focus
// the arrows move), and it does exactly two things with this module: ask which
// command a keystroke means, and hand that command the row `commandTarget()` names.
// The command never reads `selected`.
//
// The three *requests* are not here: a create, a rename and a move answer into the
// tree's listings and the open buffers, so they are Query mutations owned by the
// dialogs that ask for them (`features/editor/tree/`). What this slice does is the
// part that is pure state — open the name input, raise the delete question,
// re-list one folder.

import { queryClient } from '../app/query-client'
import { queryKeys } from '../shared/api/keys'
import { useEditorStore } from './editor'
import { useTreeStore, type CommandTarget, type Lookup } from './tree'
import { useWorkspaceStore } from './workspace'

/** The commands the tree's keyboard owns. */
export type TreeCommandName = 'new-file' | 'new-folder' | 'rename' | 'delete' | 'refresh'

/** The modifiers and the key, as the listener hands them over. */
export interface TreeKeyEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** What the tree looks like at the moment of the keystroke. */
export interface TreeCommandContext {
  /** The focused row's path ("" is the workspace root). */
  focused: string
  /** The focused row is a folder — the root row counts as one. */
  dir: boolean
  /** The inline name input is on screen. */
  editing: boolean
}

/** Which command this keystroke means, or null when the tree does not own it.
 *
 * The null matters as much as the name: the tree's container sees the keydowns of
 * everything inside it, including the name input, and it may only move the caret to
 * the focused row for a key it acted on. Otherwise a typed character throws the
 * caret out of a half-typed name.
 *
 * The guards, in order:
 *
 *   * while the name input is up it owns the keyboard — a chord that typed into
 *     itself is the bug this stops;
 *   * a modifier chord is never one of ours: `Ctrl`/`Alt`/`Meta` make the key the
 *     browser's or another surface's;
 *   * the workspace root is never a rename or delete candidate — it has no name to
 *     change, no folder above it to type one into, and it is not deletable. */
export function treeCommand(
  event: TreeKeyEvent,
  context: TreeCommandContext,
): TreeCommandName | null {
  if (context.editing) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null

  if (event.key === 'n' || event.key === 'N') {
    // "here" means the focused folder, or the folder that lists the focused file.
    return event.shiftKey ? 'new-folder' : 'new-file'
  }
  // The working location is neither renamable nor deletable: it has no name to
  // change, no folder above it to type one into, and it is not deletable. A rename
  // asked for it would open an input in a listing that does not exist.
  if (event.key === 'F2') return context.focused ? 'rename' : null
  if (event.key === 'Delete') return context.focused ? 'delete' : null
  if (event.key === 'r' || event.key === 'R') return 'refresh'
  return null
}

/** The folder a new thing goes into, or the listing a refresh can be wrong about:
 * a folder row is itself, a file row is the folder that lists it. */
function holdingFolder(target: CommandTarget): string {
  return target.dir ? target.path : target.parent
}

/** The git marks are part of what "refresh" promises: a re-listed row whose marker is
 * stale is only half refreshed. They are one query for the whole work tree, so one
 * folder's refresh costs what the whole tree's costs. The navigator calls this too,
 * so the chord, the menu item and the header button cannot drift apart. */
export function invalidateGitMarks(): void {
  void queryClient.invalidateQueries({
    queryKey: queryKeys.fsStatus(useWorkspaceStore.getState().workspace),
  })
}

/** Carries one command out on the row `commandTarget()` named.
 *
 * A command that needs a row the tree no longer shows is declined by its caller —
 * `commandTarget()` answers null for a focused row a re-list dropped — which is why
 * the target arrives already resolved rather than being looked up again here. */
export function dispatchTreeCommand(
  name: TreeCommandName,
  target: CommandTarget,
  entryFor: Lookup,
): void {
  const tree = useTreeStore.getState()
  switch (name) {
    case 'new-file':
      tree.startCreate(holdingFolder(target), false, entryFor)
      return
    case 'new-folder':
      tree.startCreate(holdingFolder(target), true, entryFor)
      return
    case 'rename':
      tree.startRename(target.path, entryFor)
      return
    case 'delete': {
      // Asks; the trash move happens in the dialog. The focused row is the anchor,
      // and the marks widen the question: when the row is part of a marked set the
      // whole set travels, so Delete is one gesture over the selection.
      const paths = useTreeStore.getState().deleteBatchFor(target.path)
      useEditorStore
        .getState()
        .requestDelete(
          paths.map((path) => {
            const entry = entryFor(path)
            return { path, name: entry?.name ?? path, dir: entry?.dir ?? false }
          }),
        )
      return
    }
    case 'refresh': {
      // The same promise the header's refresh button makes, for one folder.
      void queryClient.invalidateQueries({
        queryKey: queryKeys.fsTree(useWorkspaceStore.getState().workspace, holdingFolder(target)),
      })
      invalidateGitMarks()
      return
    }
  }
}

/** The row a keystroke would act on, or null when the tree has no subject. Kept
 * next to the command so the key handler is three lines and cannot invent its own
 * idea of "this row". */
export function treeCommandSubject(
  event: TreeKeyEvent,
  entryFor: Lookup,
): { name: TreeCommandName; target: CommandTarget } | null {
  const tree = useTreeStore.getState()
  const name = treeCommand(event, {
    focused: tree.focused,
    dir: tree.focused === '' || !!entryFor(tree.focused)?.dir,
    editing: !!tree.editing,
  })
  if (!name) return null
  const target = tree.commandTarget(entryFor)
  // A command with no row to act on is declined, and the keystroke stays the
  // browser's.
  if (!target) return null
  return { name, target }
}
