// The one rule for naming a folder in a surface: its last path segment. The tree's
// root row, the editor's empty pane and the browser tab all say *which* folder they
// are about, and none of them spells the whole path.
//
// Both separators are honoured because a path reaches the client as the server
// spelled it, and a trailing one (`/a/b/`) is not a segment.

export const NO_WORKSPACE_LABEL = 'workspace'

/** The folder's own name: the last segment of its path. */
export function workspaceLabel(workspace: string): string {
  if (!workspace) return NO_WORKSPACE_LABEL
  const trimmed = workspace.replace(/[/\\]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}
