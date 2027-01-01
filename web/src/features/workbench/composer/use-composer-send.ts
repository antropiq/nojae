// The flush: what the composer holds becomes **one** turn.
//
// Every staged row, in strip order, then the draft if it has content — all of
// them consecutive user turns of one request, on one connection. A draft-only
// send is the send this always was, down to the payload.
//
// Everything that can refuse runs **first**, and a refusal moves nothing: a
// broken agent selection or a busy conversation must never eat a written brief.
// Validation is all-or-nothing for the same reason the strip's is — the server
// rejects a request carrying a blank user turn, which would discard every message
// that rode with it — so each turn is judged here before anything is posted.
//
// `agentMode` is required: the server has no default agent, so a body without it
// is the 422 naming the field rather than a turn that runs as some agent nobody
// chose. A gate reason therefore stops the send rather than picking a default.

import { useCallback } from 'react'

import { chatImageDataUrl } from '../../../shared/api/schema/chat'
import { tr } from '../../../shared/i18n'
import {
  flushGateReason,
  joinNames,
  nextMessageId,
  type UserMessage,
} from '../../../shared/domain/chat-message'
import { queryClient } from '../../../app/query-client'
import { queryKeys } from '../../../shared/api/keys'
import { useChatStore } from '../../../store/chat'
import { useComposerStore } from '../../../store/composer'
import { useWorkspaceStore } from '../../../store/workspace'

/** The composer's three answers about pressing Send. */
export interface SendGate {
  /** Something to send: the draft, an attached image, or a staged row. */
  hasContent: boolean
  /** Why Send cannot be pressed, or null when it can. */
  gateReason: string | null
  /** The composer is shut: a reply streams, or a lot owns the conversation. */
  busy: boolean
}

/** The one verdict the Send button, its title and the key handler all read. */
export function canSendNow(gate: SendGate): boolean {
  return !gate.busy && gate.gateReason === null && gate.hasContent
}

/**
 * An image the backend would refuse, named by the turn that carries it. The
 * composer refuses at attach, so this is the same rule asked a second time at the
 * one place that could post it: an image that reached the store by another path (a
 * hand-written session file, a staged row) is checked before the request, not after
 * it. One schema, two moments — never a second copy of the mime list or the cap.
 */
function unusableImage(turns: readonly UserMessage[]): string | null {
  for (const turn of turns) {
    for (const image of turn.images) {
      const parsed = chatImageDataUrl.safeParse(image.dataUrl)
      if (!parsed.success) {
        return tr('workbench.composer.unusableImage', {
          name: image.name,
          reason: parsed.error.issues[0]?.message ?? tr('workbench.composer.unusable'),
        })
      }
    }
  }
  return null
}

/**
 * The flush. `agentMode` is the row the composer's dropdown holds, resolved by
 * the caller: this module never guesses one, and an empty one is refused here
 * rather than posted to be answered with a 422.
 */
export function useComposerSend({
  busy,
  gateReason,
  agentMode,
  onSent,
}: {
  busy: boolean
  gateReason: string | null
  agentMode: string | null
  /** This tab's own accepted send: the one thing that re-reads the buffer. */
  onSent?: () => void
}) {
  const draft = useComposerStore((state) => state.draft)
  const pendingImages = useComposerStore((state) => state.pendingImages)
  const staged = useComposerStore((state) => state.staged)
  const root = useWorkspaceStore((state) => state.workspace)

  const send = useCallback(async () => {
    const composer = useComposerStore.getState()
    const trimmed = composer.draft.trim()
    const hasDraft = trimmed.length > 0 || composer.pendingImages.length > 0
    // Nothing staged and nothing typed: nothing to flush, so nothing moves.
    if ((!hasDraft && composer.staged.length === 0) || busy) return
    // An agent with no model — or a list the composer never read — cannot be sent
    // to. Nothing has been posted, so the draft survives and no stream is left
    // half-open.
    if (gateReason || !agentMode) return

    // The flush's turns, in flush order: every staged row as it stands, then the
    // draft if it has content. Every image the composer holds travels with the
    // draft's message, in attachment order.
    const turns: UserMessage[] = composer.staged.map((row) => ({
      ...row,
      images: row.images.map((image) => ({ ...image })),
    }))
    if (hasDraft) {
      turns.push({
        // The draft's turn gets an id of its own, from the transcript's counter,
        // so its card and the strip's rows can never collide.
        id: nextMessageId(),
        role: 'user',
        raw: trimmed,
        streaming: false,
        images: composer.pendingImages.map((image) => ({ ...image })),
      })
    }

    // All-or-nothing: one message the server would refuse blocks the whole flush,
    // so the good rows are not spent on a request that will not land.
    const refused: string[] = []
    turns.forEach((turn, position) => {
      const reason = flushGateReason(turn)
      if (!reason) return
      // The row's number in flush order is what the strip shows; the draft, when
      // it is the offender, is not a row.
      refused.push(
        position < composer.staged.length
          ? tr('workbench.composer.refusedRow', { number: position + 1, reason })
          : tr('workbench.composer.refusedDraft', { reason }),
      )
    })
    if (refused.length) {
      // The chat error line is where a refused send is announced, and nothing
      // moved.
      useChatStore.setState({
        error: tr('workbench.composer.nothingSent', { rows: joinNames(refused) }),
      })
      return
    }

    const unusable = unusableImage(turns)
    if (unusable) {
      useChatStore.setState({ error: unusable })
      return
    }

    // Accepted: the strip and the composer empty as part of opening the turn,
    // never before the gates. The hub toggles freeze on the accepted request
    // inside the store, so a flush that is refused freezes nothing.
    composer.clear()
    await useChatStore.getState().send({ userMessages: turns, agentMode })
    // The turn is in the buffer now, so this folder's read is worth issuing
    // again. A refused send never reaches here: every refusal returns above.
    void queryClient.invalidateQueries({ queryKey: queryKeys.sentMessages(root) })
    onSent?.()
  }, [busy, gateReason, agentMode, root, onSent])

  const hasContent = draft.trim().length > 0 || pendingImages.length > 0 || staged.length > 0

  return { send, hasContent }
}
