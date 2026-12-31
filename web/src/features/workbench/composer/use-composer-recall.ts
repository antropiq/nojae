// The composer's read of the workspace's sent messages, and the one verb the
// chord reaches.
//
// All the deciding is `recall-walk.ts`'s: this module moves data and calls it.
// The buffer is read into the app's cache when the composer mounts on a resolved
// folder, and again after **this tab's** accepted send — no polling, no pushed
// event, no read on focus. A chord reads whatever the cache holds, so a read that
// has not landed is the same case as an empty buffer: the chord does nothing.
//
// The walk itself is the composer store's, so a Restart and a lot's between-task
// wipe end it without either call site knowing. The folder it began on is kept
// here, because the walk carries no folder of its own: a chord arriving on
// another folder ends the walk first and begins a new one against that folder's
// entries.
//
// The draft is written through the store's one writer, so the preview and every
// other reader stay in step, and nothing else is touched — not the strip, not the
// pending images.

import { useCallback, useEffect, useRef } from 'react'

import { queryClient } from '../../../app/query-client'
import { queryKeys } from '../../../shared/api/keys'
import type { SentMessagesPayload } from '../../../shared/api/schema/recall'
import { sentMessagesQuery } from '../../../shared/api/queries'
import { useComposerStore } from '../../../store/composer'
import { useWorkspaceStore } from '../../../store/workspace'
import { stepRecall, type RecallDirection } from './recall-walk'

export function useComposerRecall() {
  const root = useWorkspaceStore((state) => state.workspace)
  // The folder the walk began on.
  const walkedRoot = useRef('')

  /** Ask the cache for this folder's buffer. A failure leaves it as it was. */
  const read = useCallback(() => {
    if (!root) return
    void queryClient.fetchQuery(sentMessagesQuery(root)).catch(() => undefined)
  }, [root])

  useEffect(() => {
    read()
  }, [read])

  /**
   * One chord. True when the field's text changed, which is the caller's cue to
   * put the caret at the end; false at a boundary, where nothing was written.
   */
  const recall = useCallback(
    (direction: RecallDirection): boolean => {
      const composer = useComposerStore.getState()
      // A move ends the walk: the entries it was walking belong to another folder.
      const moved = walkedRoot.current !== root
      if (moved) {
        walkedRoot.current = root
        composer.endRecall()
      }
      const entries =
        queryClient.getQueryData<SentMessagesPayload>(queryKeys.sentMessages(root))?.entries ?? []
      const step = stepRecall(entries, moved ? null : composer.recall, direction, composer.draft)
      if (!step) return false
      composer.setRecall(step.walk)
      composer.setDraft(step.text)
      return true
    },
    [root],
  )

  return { recall, refresh: read }
}
