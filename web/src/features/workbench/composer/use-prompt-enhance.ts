// The magic stick: one ask, one rewrite of the draft, and the button's three states.
//
// What it does is exactly what the user watched happen — the draft is handed to the
// **active agent's** model, the answer replaces it, and the button is a wand again.
// Held with Shift over the click, the ask answers in English whatever language the
// draft is written in.
//
// Four things this owns and nothing else does:
//
// * **the gate is the composer's**, not the request's: an inert button never posts,
//   so a busy composer, an agent that cannot run, an empty field and an ask already
//   in flight all refuse here, with the reason in the button's title. A refusal moves
//   nothing — the draft is the user's, and only an answer replaces it.
// * **the draft is replaced only by an answer.** A `failed` outcome carries the
//   server's sentence, which lands on the composer's one error line and leaves the
//   field holding what the user wrote. Nothing is ever half-written.
// * **the answer is written with the store's own setter**, so the markdown mirror and
//   the caret follow it exactly as they do after a bullet append.
// * **the ask is a post, not a read**: one attempt, no retry budget, no cache — it is
//   not a Query, and `shared/api/keys.ts` has no key for it.

import { useCallback, useState } from 'react'

import { apiSend, EndpointRefusal, parseResponse } from '../../../shared/api/client'
import { promptEnhancePayload } from '../../../shared/api/schema/promptEnhance'
import { i18n, tr } from '../../../shared/i18n'
import { useChatStore } from '../../../store/chat'
import { useComposerStore } from '../../../store/composer'

/** Everything the wand's enablement and its click are asked about. */
export interface EnhanceGate {
  /** A reply streams, or a lot owns the conversation. */
  busy: boolean
  /** The active agent's own "can it run" answer, or null when it can. */
  gateReason: string | null
  /** The id the composer's dropdown holds, or null while no agent is selected. */
  agentMode: string | null
  /** What the draft field holds. */
  draft: string
}

/**
 * Why the wand refuses, or null when it would ask.
 *
 * The order is the order the reasons matter in: a locked composer comes first
 * whatever else is wrong with it, and an agent that cannot run speaks in the
 * sentence the warning icon and Send already carry rather than a second one of its
 * own.
 */
export function enhanceRefusal(gate: EnhanceGate): string | null {
  if (gate.busy) return tr('workbench.composer.enhanceLocked')
  if (gate.gateReason) return gate.gateReason
  if (!gate.agentMode) return tr('workbench.composer.enhanceNoAgent')
  if (!gate.draft.trim()) return tr('workbench.composer.enhanceEmptyDraft')
  return null
}

/**
 * The ask. Resolves to the sentence to put on the composer's error line, or null
 * when the draft was rewritten — the caller has nothing more to say than that.
 */
export async function enhanceDraft({
  agentMode,
  draft,
  translate,
}: {
  agentMode: string
  draft: string
  translate: boolean
}): Promise<string | null> {
  const answer = parseResponse(
    promptEnhancePayload,
    await apiSend<unknown>('/api/prompt-enhance', { agentMode, draft, translate }),
  )
  if (answer.outcome !== 'ok') {
    return answer.sentence ?? tr('workbench.composer.enhanceFailed')
  }
  useComposerStore.getState().setDraft(answer.text)
  return null
}

/** A request that never got an answer, in the sentence the app already uses. */
function transportSentence(error: unknown): string {
  return error instanceof EndpointRefusal
    ? error.message
    : `${i18n.t('shared.networkUnavailable')} [${
        error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      }]`
}

export interface PromptEnhance {
  /** One gated ask. Never throws: every failure is a sentence on the error line. */
  enhance: (translate: boolean) => void
  /** An ask is in flight, so the button draws its spinner instead of the wand. */
  busy: boolean
  /** Why the button is inert, or null when it would ask. */
  refusal: string | null
}

export function usePromptEnhance({
  busy,
  gateReason,
  agentMode,
}: Omit<EnhanceGate, 'draft'>): PromptEnhance {
  const draft = useComposerStore((state) => state.draft)
  // In flight is view state: it belongs to the button that pressed and dies with it.
  // Nothing else in the app can start one, so the refusal below is the whole of the
  // "never two at once" rule. The spinner is not the composer's locked sentence, so
  // the in-flight branch gets a title of its own.
  const [inFlight, setInFlight] = useState(false)

  const refusal =
    enhanceRefusal({ busy, gateReason, agentMode, draft }) ??
    (inFlight ? tr('workbench.composer.enhanceWorking') : null)

  const enhance = useCallback(
    (translate: boolean) => {
      // Re-read from the store, not from this closure: what a gate lets through must
      // be the text the field holds at the click.
      const message = useComposerStore.getState().trimmedDraft()
      if (refusal || !message || !agentMode) return
      setInFlight(true)
      void enhanceDraft({ agentMode, draft: message, translate })
        .then((sentence) => {
          if (sentence) useChatStore.setState({ error: sentence })
        })
        .catch((error: unknown) => useChatStore.setState({ error: transportSentence(error) }))
        .finally(() => setInFlight(false))
    },
    [refusal, agentMode],
  )

  return { enhance, busy: inFlight, refusal }
}
