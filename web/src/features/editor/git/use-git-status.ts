// The one read of `GET /api/fs/status`, and the answer as the tree uses it.
//
// One request for the whole work tree, never one per row: the query is declared
// once, here, and every row of the tree reads the index it produces. The key is the
// workspace-scoped `queryKeys.fsStatus(folder)` (invariant 5), so a new working
// location re-keys the answer away — the marks of the folder that was left decorate
// nothing here, and no registry has to remember to clear them.
//
// The answer is *server state*, so it lives in the Query cache and is copied into no
// store. What is decided here:
//
//   * that a **failed** query is kept apart from the empty answer — "nothing
//     changed" and "git could not run" must not blur — while a working location
//     that is not a repository is the second, not an error;
//   * that a failure is a decoration: the tree is listed, drawn and clickable
//     exactly as it is when git answers.
//
// Nothing re-reads git on a timer. Every change to the work tree arrives through an
// invalidation of this key: a write (create, rename, move, save, delete), the
// refresh button, the `r` chord, and coming back to the Editor tab.

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { describeRefusal } from '../../../shared/api/client'
import { fsStatusQuery } from '../../../shared/api/fs'
import { tr } from '../../../shared/i18n'
import { EMPTY_MARKS, buildGitMarks, type GitMarks } from './git-marks'

/** The marks are asked for once per working location, like the tree's listings.
 *
 * A cache the app never lets go stale on its own would be a lie about a work tree
 * that changes on disk, so the invalidations above are what make this a cache: the
 * rows and their markers go stale only when something *knows* they did. */
export const GIT_MARKS_STALE_TIME_MS = Infinity

/** The marks of one working location, and what the read has to say about itself. */
export interface GitStatus {
  marks: GitMarks
  /** The server's own sentence, or the client's for a request that never answered.
   * Null when the answer arrived, whatever it said — a working location that is not
   * a repository answers with no entries and no sentence. */
  error: string | null
}

/** The sentence this read gives for a failure. The server's words travel verbatim:
 * "git is not available", "git timed out", "git status failed: …" are its answers
 * about its own tooling, and re-spelling them here would be a second opinion. */
export function statusRefusal(exc: unknown): string {
  const detail = (exc as { body?: { detail?: unknown } } | null)?.body?.detail
  if (typeof detail === 'string' && detail) return detail
  const status = (exc as { status?: number } | null)?.status
  if (typeof status === 'number') return tr('editor.notices.gitStatusRefused', { status })
  return describeRefusal(
    (exc as { body?: unknown } | null)?.body,
    tr('editor.notices.gitStatusUnreachable'),
  )
}

/** Ask for the marks of `folder`. Called once, by the navigator. */
export function useGitStatus(folder: string): GitStatus {
  const result = useQuery({
    ...fsStatusQuery(folder),
    // Nothing is asked before the tab knows its folder: issued early, a
    // workspace-scoped read names no folder and answers about the server's own.
    enabled: folder !== '',
    staleTime: GIT_MARKS_STALE_TIME_MS,
  })

  const body = result.data
  // The index is built once per answer, not once per render: a tree of thousands of
  // rows repaints on every focus change, and rebuilding a 5 000-entry map each time
  // is the cost this index exists to avoid.
  const marks = useMemo(
    () =>
      body
        ? buildGitMarks(body.entries, {
            repo: body.repo,
            atToplevel: body.atToplevel,
            truncated: body.truncated,
          })
        : EMPTY_MARKS,
    [body],
  )

  return {
    marks,
    error: result.error ? statusRefusal(result.error) : null,
  }
}
