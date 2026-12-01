// The shape half of "may this name be sent?" — the answers that are free before a
// request is made.
//
// The other half is the server's. Whether a name is *protected* is the workspace
// policy's rule, and it arrives as a refusal in the connector's own wording; there
// is deliberately no copy of the deny-list here, and nothing about `.env` or
// `mcp_connectors/` is known to this file.
//
// Three shapes, one per flow, because each answers a different question:
//
//   * a **create** names one thing inside one folder, so a slash is a mistake;
//   * a **rename** may spell a whole path — that is how a move is typed — so it
//     also resolves what was typed into the target the route is sent;
//   * a **move** names only the destination *folder*: the server joins each
//     basename to it, so nothing here builds a target path.
//
// `taken` is checked here because the alternative is a row appearing and then a 409
// the user could have been told about for free.

export interface NameShapeOptions {
  /** The names the listing already shows. */
  taken?: readonly string[]
  /** A rename may spell a path, because that is how a move is typed. */
  allowPath?: boolean
}

/** Null when the name may be sent, a sentence when it may not. */
export function validateTreeName(
  name: string | null | undefined,
  { taken = [], allowPath = false }: NameShapeOptions = {},
): string | null {
  const value = (name ?? '').trim()
  if (!value) return 'A name is needed'
  if (!allowPath) {
    if (value.includes('/')) return 'A name cannot contain a slash — make a folder first'
  }
  if (value.includes('\\')) return 'A name cannot contain a backslash'
  if (value.includes('\0')) return 'A name cannot contain that character'
  if (value === '.' || value === '..') return `"${value}" is not a name`
  if (taken.includes(value)) return `${value} is already in this folder`
  return null
}

/** Join a parent and a name the way the server spells a path ("" is the root). */
export function joinPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name
}

/** The target a rename's value names: a bare name stays in the row's folder, a
 * path is taken as given. */
export function renameTargetOf(value: string, parent: string): string {
  const text = value.trim()
  return text.includes('/') ? text : joinPath(parent, text)
}

/** Null when the typed target may be sent, a sentence when it may not.
 *
 * The no-ops are answered locally because the server refuses them too, and doing
 * it here saves a round trip on the most common way to type this mistake. The
 * subtree check keeps a folder from being moved inside itself; a sibling whose
 * name merely *starts with* the folder's name is not a descendant. */
export function validateRenameTarget(
  value: string | null | undefined,
  { from = '', parent = '' }: { from?: string; parent?: string } = {},
): string | null {
  const text = (value ?? '').trim()
  const shape = validateTreeName(text, { allowPath: true })
  if (shape) return shape
  if (text.startsWith('/') || text.startsWith('~')) {
    return 'The target must be relative to the working location'
  }
  if (text.split('/').some((segment) => segment === '.' || segment === '..')) {
    return 'The target cannot contain . or ..'
  }
  const target = renameTargetOf(text, parent)
  if (!target) return 'The target cannot be the working location itself'
  if (target === from) return 'That is already its name'
  if (target.startsWith(`${from}/`)) return 'A folder cannot be moved inside itself'
  return null
}

/** Null when the typed destination folder may be sent, a sentence when it may not.
 *
 * Two asymmetries against the server, both settled rather than accidental: the
 * client refuses **any** `.`/`..` segment (a field that resolved `..` would need a
 * second path model in the browser, and the prefill already hands the user a path
 * they can edit), and the value is always workspace-relative and sent verbatim —
 * the target is joined by the server.
 *
 * `parent` is the batch's shared parent, which the prefill puts straight into the
 * field, so the no-op case answers itself instead of costing a guaranteed 409. */
export function validateMoveDestination(
  value: string | null | undefined,
  { parent }: { parent?: string } = {},
): string | null {
  const text = (value ?? '').trim()
  if (!text) return 'A destination folder is needed'
  if (text.includes('\\')) return 'A folder path cannot contain a backslash'
  if (text.includes('\0')) return 'A folder path cannot contain that character'
  if (text.startsWith('/') || text.startsWith('~')) {
    return 'The destination must be relative to the working location'
  }
  if (text.split('/').some((segment) => segment === '.' || segment === '..')) {
    return 'The destination cannot contain . or ..'
  }
  if (parent !== undefined && text === parent) return 'That is where they already are'
  return null
}
