// The workspace tree's icon per entry: an SVG mark chosen to match what the
// file is. The marks themselves are generated — `file-icons.generated.ts` comes
// from `tools/file-icons-generate.mjs`, which reads the `material-icon-theme`
// manifest and inlines only the icons this lookup can answer with. What is here
// is the resolver: the three tables, the order they are read in, and the guard
// that makes a miss a miss.
//
// Keyed on the *name* the tree already has, never on the server's language id:
// `LANGUAGE_BY_EXTENSION` on the backend says which grammar Monaco gets and is
// deliberately coarse (no grammar for a Dockerfile). An icon answers a
// different question — "what is this?" — so it needs the finer set, and the two
// must stay independent: a new grammar is not a new icon.
//
// A mark is markup plus the viewBox it was drawn in, not a font glyph: it needs
// no face to be installed, it carries its own colours, and it inherits its size
// from the row. It is decoration, so the element that draws it stays
// `aria-hidden`, and it reaches the DOM through the sanitiser like any other
// markup.

import { BY_EXTENSION, BY_NAME, BY_STEM, ICONS, type FileIconMark } from './file-icons.generated'

export type { FileIconMark }

// The name before its first dot (`LICENSE.md` -> `LICENSE`); a dotfile keeps
// its leading dot, so `.github` is not read as the stem `github`.
function stemOf(name: string): string {
  const index = name.indexOf('.')
  return index > 0 ? name.slice(0, index) : name
}

// Plain lookups on an object literal would answer for `constructor` and the
// rest of Object.prototype, painting a real file with an inherited icon; the
// hasOwn guard is what makes a miss a miss.
function own(table: Record<string, FileIconMark>, key: string): FileIconMark | null {
  return Object.hasOwn(table, key) ? (table[key] ?? null) : null
}

/** The state a row is in: a folder, and whether its branch is open. */
export type FileIconState = { dir?: boolean; open?: boolean }

/**
 * One lookup per row, in the order a reader would expect it: exact name, then
 * stem, then extension. A folder answers with its own state, because an open
 * branch with a closed-folder icon is a small lie the eye notices.
 */
export function fileIcon(
  name: string | null | undefined,
  { dir = false, open = false }: FileIconState = {},
): FileIconMark {
  if (dir) return open ? ICONS.folderOpen : ICONS.folder
  const lower = String(name ?? '').toLowerCase()
  const byName = own(BY_NAME, lower) ?? own(BY_STEM, stemOf(lower))
  if (byName) return byName
  const dot = lower.lastIndexOf('.')
  if (dot > 0) {
    const byExtension = own(BY_EXTENSION, lower.slice(dot + 1))
    if (byExtension) return byExtension
  }
  return ICONS.file
}
