// The shape half of "may this name be sent?" — the answers that are free before a
// request is made.
//
// The other half is the server's. Whether a name is *protected* is the workspace
// policy's rule, and it arrives as a refusal in the connector's own wording; there
// is deliberately no copy of the deny-list here, and nothing about `.env` or
// `mcp_connectors/` is known to this file.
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
