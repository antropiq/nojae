// The strip's three verbs, and the one verdict that says whether each is live.
//
// A stage moves the draft — with every image it holds — to the **end** of the
// strip, and opens nothing: no request, no stream, no clock (a stage is not a
// turn). The rows the strip then holds are what the flush sends, in that order, and
// the composer is empty again.
//
// All three refuse while the composer is shut — a reply streams, or a lot owns the
// conversation — and a refusal moves nothing: work typed mid-reply stays exactly
// where it was typed. The affordance that calls these is disabled in the same
// window, so a stray keypress answers silently rather than eating a draft.
//
// `busy` is the composer's own answer, passed in rather than re-derived here: it is
// the same value the Send button and the strip's rows are gated on, so a control and
// the verb it reaches cannot disagree. Nothing here touches the network: staging is
// input state, and the strip is never part of the conversation.

import { useCallback } from 'react'

import { i18n } from '../../../shared/i18n'
import { useChatStore } from '../../../store/chat'
import { useComposerStore } from '../../../store/composer'
import type { ChatImage } from '../../../shared/domain/chat-message'

/** The one sentence the row verbs give when they are inert. */
export function stagingLockedTitle(): string {
  return i18n.t('workbench.composer.stagingLocked')
}

/** Why the stage verb refuses, or null when it would accept. */
export function stageRefusal({
  busy,
  draft,
  pendingImages,
}: {
  busy: boolean
  draft: string
  pendingImages: readonly ChatImage[]
}): string | null {
  if (busy) return stagingLockedTitle()
  if (!draft.trim() && pendingImages.length === 0) return i18n.t('workbench.composer.stageRefusal')
  return null
}

/**
 * The stage verb. Returns whether a row was added, so a caller (a key handler, a
 * test) can tell a refusal from a move.
 */
export function stageDraft(busy: boolean): boolean {
  const composer = useComposerStore.getState()
  if (stageRefusal({ busy, draft: composer.draft, pendingImages: composer.pendingImages })) {
    return false
  }
  const images = composer.pendingImages.map((image) => ({ ...image }))
  composer.addStagedRow(composer.draft.trim(), images)
  composer.clearDraftAndImages()
  return true
}

/** Drops one row by its id. An id the strip no longer holds touches nothing. */
export function dropStagedRow(id: string, busy: boolean): boolean {
  if (busy) return false
  const composer = useComposerStore.getState()
  if (!composer.staged.some((row) => row.id === id)) return false
  composer.removeStagedRow(id)
  return true
}

/** Puts one row back into the composer: its text becomes the draft, its images join the list. */
export function pullStagedRowBack(id: string, busy: boolean): boolean {
  if (busy) return false
  const composer = useComposerStore.getState()
  if (!composer.staged.some((row) => row.id === id)) return false
  composer.pullBackStagedRow(id)
  return true
}

/**
 * The group gesture: pull the last unanswered run of user turns out of the thread
 * and back to the front of the strip.
 *
 * The whole group, never one message — a flush opens one turn carrying several user
 * turns, so the group is what "unanswered" means, and a partial reply the model left
 * after the last of them goes with it. The chat slice owns the verdict and the drop;
 * this only moves the rows, with every image travelling on the message it was
 * attached to. The image budget is not re-checked: these are the same images changing
 * hands.
 */
export function editLastGroup(busy: boolean): boolean {
  if (busy) return false
  const group = useChatStore.getState().dropLastUserGroup()
  if (group.length === 0) return false
  useComposerStore
    .getState()
    .prependStagedRows(group.map((row) => ({ raw: row.raw, images: row.images })))
  return true
}

export interface ComposerStaging {
  stage: () => void
  canStage: boolean
  /** The Stage button's title: the reason it is inert, or the chord it mirrors. */
  stageTitle: string
}

/** The composer's own view of the staging verbs, for the button and the chord. */
export function useComposerStaging({ busy }: { busy: boolean }): ComposerStaging {
  const draft = useComposerStore((state) => state.draft)
  const pendingImages = useComposerStore((state) => state.pendingImages)

  const refusal = stageRefusal({ busy, draft, pendingImages })
  const stage = useCallback(() => {
    stageDraft(busy)
  }, [busy])

  return {
    stage,
    canStage: refusal === null,
    stageTitle: refusal ?? i18n.t('workbench.composer.stageTitle'),
  }
}
