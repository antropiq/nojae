// The tree's second decoration: which files of the working location are unstaged.
//
// One dot after the name, coloured by a theme role and never shrunk away by an
// ellipsised name. A folder carries one when anything below it is unstaged, so a
// collapsed branch still hints at what it hides; that mark has no git kind of its
// own and stays quiet, because it speaks about a subtree.
//
// The colour is never the only signal: the marker's meaning goes in its `title` and
// in the name a reader gets from `role="img"`, which is also what makes the row's
// accessible name say *why* it is marked.
//
// The two hints below the tree are the answer's own caveats, and they are kept
// apart on purpose: "nothing changed" (a clean work tree, or a working location
// that is not a repository at all) draws no line, while "git could not run" draws
// one. A failure is a decoration — it never blocks the tree and never blocks
// opening a file.

import { Box, Typography } from '@mui/material'

import { tr } from '../../../shared/i18n'
import { MARK_LABELS, MARK_ROLES, type GitMarks } from './git-marks'

/** The marker's size. Small enough to sit in a dense row without becoming a second
 * icon, big enough to read as a colour. */
const MARK_SIZE = 7

/** The server's own cap on the status list, read from the catalogue at render
 * time: some changed files have no marker, and a reader has to be able to tell
 * that from a work tree that really is clean. */

export interface GitRowBadgeProps {
  path: string
  dir: boolean
  marks: GitMarks
  /** The row's own testid qualifier, spelled the way the row spells it (the root
   * row is `root`, every other row its path). */
  suffix: string
}

/** The marker of one row, or nothing at all when that row is not marked. */
export function GitRowBadge({ path, dir, marks, suffix }: GitRowBadgeProps) {
  const kind = marks.markFor(path, dir)
  if (!kind) return null
  const label = MARK_LABELS[kind]
  return (
    <Box
      component="span"
      role="img"
      aria-label={label}
      title={label}
      data-testid={`tree-git-badge-${suffix}`}
      data-kind={kind}
      sx={{
        flex: '0 0 auto',
        width: MARK_SIZE,
        height: MARK_SIZE,
        borderRadius: '50%',
        bgcolor: MARK_ROLES[kind],
      }}
    />
  )
}

/** What the status answer has to say about itself, below the tree.
 *
 * The failure line comes first: it is the one that changes what the marks mean
 * (none of them is trustworthy), and it is the only git line the tree shows when
 * the work tree could not be read. */
export function GitStatusHints({ marks, error }: { marks: GitMarks; error: string | null }) {
  return (
    <>
      {error ? (
        <Typography
          variant="caption"
          color="error"
          role="alert"
          data-testid="tree-git-error"
          sx={{ display: 'block' }}
        >
          {error}
        </Typography>
      ) : null}
      {/* The server's cap on the list, in words rather than in an absent marker. */}
      {marks.truncated ? (
        <Typography
          variant="caption"
          data-testid="tree-git-truncated"
          sx={{ display: 'block', color: 'text.secondary' }}
        >
          {tr('editor.tree.truncatedGit')}
        </Typography>
      ) : null}
    </>
  )
}
