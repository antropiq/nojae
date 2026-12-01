// One row of the tree -> the scope the search dialog names and asks the server
// for. `target` is the shape of the tree's `commandTarget()` (the row the
// gesture was made on); `rootLabel` is the tree's own label for the root row.
//
// It lives in `shared/` so the menu row, the dialog's label and the request
// share one rule, testable without mounting either side.
//
// Returns { kind, label, path, isFile }, or null when there is no row to search:
// a scope invented for an absent row would be a guess.
//
// The root check comes *before* the `dir` one, and that order is the logic: the
// root row answers `dir: true`, so asking about `dir` first reads "the whole
// workspace" as "a folder" and the search covers less than the label promises.

/** The workspace-relative path of the root row — the tree has no path for it. */
export const ROOT = ''

/** A row of the tree, as the context menu and the keyboard model hold it. */
export type TreeRow = {
  path?: string
  name?: string
  dir?: boolean
  parent?: string
}

/** What the dialog searches: one file, one folder, or everything. */
export type ScopeKind = 'file' | 'folder' | 'workspace'

export type SearchScope = {
  kind: ScopeKind
  label: string
  path: string
  isFile: boolean
}

export function scopeFor(
  target: TreeRow | null | undefined,
  rootLabel: () => string,
): SearchScope | null {
  if (!target || typeof target.path !== 'string') return null

  let kind: ScopeKind = 'file'
  let label = target.path
  // The root row has no relative path — it *is* ROOT — so it cannot render as an
  // empty label; it names the workspace itself, as the tree's root row does.
  if (target.path === ROOT) {
    kind = 'workspace'
    label = rootLabel()
  } else if (target.dir) {
    kind = 'folder'
  }
  // `isFile` is read off `kind` rather than set per branch: one answer to "is the
  // scope one file's content?".
  return { kind, label, path: target.path, isFile: kind === 'file' }
}
