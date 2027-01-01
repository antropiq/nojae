// The session's file list: the files a session changed, and the two counts it draws.
//
// The WorkBench's status bar carries one control reading `(n) session files`, and
// `n` has to keep up while a turn writes to disk: a reply that creates four files is
// worth seeing without opening the Editor. So this is a **timer** read, and the rows
// behind the control come from that same answer rather than from a second one.
//
// It keeps the answer of a session that ended, like the meters do — the conversation
// it measured is still on screen, and only Restart clears it. The count is `null`
// until the first answer lands, not 0, which is what keeps the control out of the
// bar's flow at boot rather than claiming `(0)` for a folder it has not asked about.
//
// **One question, one owner.** This is the only read of `GET /api/fs/session-files`;
// the tree's git marks stay in `features/editor/git`, because they answer a
// different question about a different surface.

import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'

import { describeRefusal } from '../shared/api/client'
import { fsSessionFilesQuery } from '../shared/api/fs'
import { tr } from '../shared/i18n'
import { type FsSessionFilesPayload } from '../shared/api/schema/fs'

/** How often the list is re-asked while a session runs.
 *
 * A `git status` of one folder on a local network, so it costs nothing worth
 * measuring. The interval rides with the hook rather than with the declaration,
 * because the run flag is state this module has no business reading: two observers
 * of one key with different options would leave whichever ran last deciding
 * whether the poll runs at all. */
export const SESSION_FILES_POLL_MS = 3000

/** What the control says, or `null` while it has nothing to say: no answer yet, a
 * working location that is not a repository, or a read that never came back. */
export function sessionFileCount(body: FsSessionFilesPayload | undefined): number | null {
  if (!body || !body.repo) return null
  return body.new.length + body.modified.length
}

/** The server's own sentence, or the client's for a request that never answered. */
export function sessionFilesRefusal(exc: unknown): string {
  const detail = (exc as { body?: { detail?: unknown } } | null)?.body?.detail
  if (typeof detail === 'string' && detail) return detail
  const status = (exc as { status?: number } | null)?.status
  if (typeof status === 'number') return tr('workbench.status.sessionFilesFailed', { status })
  return describeRefusal(
    (exc as { body?: unknown } | null)?.body,
    tr('workbench.status.sessionFilesFailedNoStatus'),
  )
}

/**
 * The one read of `GET /api/fs/session-files` for `folder`.
 *
 * `running` is handed in rather than read here, so this stays the answer's owner
 * and not the app's second copy of the busy rule — the caller asks
 * `inferenceRunning`, the way the tab title and the chime do.
 *
 * Nothing is asked before the tab knows its folder: issued early, a workspace-scoped
 * read names no folder and answers about the server's own. A folder move re-keys
 * the answer away, so no registry has to clear it.
 */
export function useSessionFiles(folder: string, running: boolean) {
  const result = useQuery({
    ...fsSessionFilesQuery(folder),
    enabled: folder !== '',
    refetchInterval: running ? SESSION_FILES_POLL_MS : false,
  })

  // The poll stops the instant the session goes idle, so the last answer is the one
  // taken *before* the turn's final writes — a push that committed the tree, a file
  // the reply wrote on its last step. One catch-up read on the running→idle edge
  // brings the list in line with the tree the session left behind; the ref keeps it
  // to the transition, so an idle mount does not refetch and a still-running session
  // does not.
  const wasRunning = useRef(running)
  const refetch = result.refetch
  useEffect(() => {
    if (wasRunning.current && !running && folder !== '') void refetch()
    wasRunning.current = running
  }, [running, folder, refetch])

  return {
    body: result.data,
    count: sessionFileCount(result.data),
    error: result.error ? sessionFilesRefusal(result.error) : null,
    truncated: result.data?.truncated === true,
  }
}

/** The server's cap on the list, in words: some changed files have no row, and a
 * reader has to be able to tell that from a session that touched nothing. Read at
 * call time from the catalogue. */
export function sessionFilesTruncatedNote(): string {
  return tr('workbench.status.truncatedNote')
}
