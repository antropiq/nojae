// The git status answer, indexed.
//
// The server (`src/core/editorfs/gitstatus.py`) decides what "unstaged" means and
// applies the connector path policy to every path it reports, so nothing here
// interprets git: it indexes what it is given. A folder is never itself a status
// entry — git reports files — so the path index and the set of touched folders
// cannot disagree about a path.
//
// The index exists to avoid the cost it is easy to accept by accident: a linear
// scan of a 5 000-entry list per row per paint.

import type { FsStatusEntry } from '../../../shared/api/schema/fs'
import { fsStatusKinds } from '../../../shared/api/schema/fs'
import { tr } from '../../../shared/i18n'

/** What a row's marker means.
 *
 * The six kinds are the server's. `below` is this module's own word for a folder
 * that *contains* an unstaged file, so a collapsed branch still hints at what it
 * hides — it is not a git kind and never comes from a payload. */
export type GitMarkKind = (typeof fsStatusKinds)[number] | 'below'

/** The words a marker means, per kind. Colour is never the only signal: these go
 * in the marker's hint and in the name a screen reader gets. A getter per kind
 * reads the catalogue at access time, so a language switch reaches the next
 * paint without anything here holding a stale sentence. */
export const MARK_LABELS: Record<GitMarkKind, string> = {
  get modified() {
    return tr('editor.tree.markModified')
  },
  get added() {
    return tr('editor.tree.markAdded')
  },
  get untracked() {
    return tr('editor.tree.markUntracked')
  },
  get deleted() {
    return tr('editor.tree.markDeleted')
  },
  get renamed() {
    return tr('editor.tree.markRenamed')
  },
  get conflict() {
    return tr('editor.tree.markConflict')
  },
  get below() {
    return tr('editor.tree.markBelow')
  },
}

/** The theme role a marker is drawn in. A role, never a hex: the palette is the
 * theme's to change. The colours read like git's — green for something new, amber
 * for a modification, red for a deletion or a conflict — and a folder's hint stays
 * quiet, because it speaks about a subtree and not about this row. */
export const MARK_ROLES: Record<GitMarkKind, string> = {
  modified: 'warning.main',
  added: 'success.main',
  untracked: 'success.main',
  deleted: 'error.main',
  conflict: 'error.main',
  renamed: 'warning.main',
  below: 'text.secondary',
}

/** Everything the tree needs to know about one work tree, as one index. */
export interface GitMarks {
  /** The unstaged file at this path, or null. */
  entryFor: (path: string) => FsStatusEntry | null
  /** Is this path marked at all? */
  isUnstaged: (path: string) => boolean
  /** Is there a committed side to diff this file against? The context menu's
   * *View diff…* item keys on this, and an untracked or newly added file has none. */
  isDiffable: (path: string) => boolean
  /** Does this folder hold an unstaged file, at any depth? */
  hasUnstagedBelow: (path: string) => boolean
  /** The marker a row draws: its own kind, or `below` for a folder that holds one.
   * The workspace root row belongs to no listing, so it is asked about as the folder
   * whose path is the empty string — which is how the index already spells it. */
  markFor: (path: string, dir: boolean) => GitMarkKind | null
  /** The answer stopped at the server's cap, so the marks are a partial set. */
  truncated: boolean
  /** The working location is a git repository. A location that is not one answers
   * with no entries and is *not* an error. */
  repo: boolean
  /** The browsed folder is the repository's own top. Carried because it is the
   * payload's other explanation for a list that looks short. */
  atToplevel: boolean
}

/** Every ancestor of one entry path, the workspace root (the empty string) included
 * — the root row is a folder like any other. */
function ancestorsOf(path: string): string[] {
  const out: string[] = []
  let index = path.indexOf('/')
  while (index !== -1) {
    out.push(path.slice(0, index))
    index = path.indexOf('/', index + 1)
  }
  out.push('')
  return out
}

/** A payload kind this build knows how to draw. A kind the server adds later still
 * parses — it is left unmarked rather than guessed at. */
function knownKind(kind: string): GitMarkKind | null {
  return (fsStatusKinds as readonly string[]).includes(kind) ? (kind as GitMarkKind) : null
}

/** Index one status answer. Called once per answer, never per row. */
export function buildGitMarks(
  entries: readonly FsStatusEntry[],
  flags: { repo: boolean; atToplevel: boolean; truncated: boolean },
): GitMarks {
  const byPath = new Map<string, FsStatusEntry>()
  const touchedDirs = new Set<string>()
  for (const entry of entries) {
    byPath.set(entry.path, entry)
    for (const ancestor of ancestorsOf(entry.path)) touchedDirs.add(ancestor)
  }

  return {
    entryFor: (path) => byPath.get(path) ?? null,
    isUnstaged: (path) => byPath.has(path),
    isDiffable: (path) => byPath.get(path)?.comparable === true,
    hasUnstagedBelow: (path) => touchedDirs.has(path),
    markFor: (path, dir) => {
      // A git kind belongs to a *file* row and the subtree hint to a folder row, so
      // the two are answered from their own set and can never be confused: a listing
      // and a status answer that disagree about one path (a file deleted and
      // re-created as a folder, still uncommitted) leaves that row unmarked rather
      // than decorated with a claim about a folder.
      if (dir) return touchedDirs.has(path) ? 'below' : null
      const entry = byPath.get(path)
      return entry ? knownKind(entry.kind) : null
    },
    truncated: flags.truncated,
    repo: flags.repo,
    atToplevel: flags.atToplevel,
  }
}

/** The marks of an answer that has not arrived, or that failed: nothing is marked.
 * A failure is a decoration, so the tree is drawn exactly as a clean one is. */
export const EMPTY_MARKS: GitMarks = buildGitMarks([], {
  repo: false,
  atToplevel: true,
  truncated: false,
})
