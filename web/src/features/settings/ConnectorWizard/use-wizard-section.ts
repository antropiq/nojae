// The wizard dialog's answers, assembled from the store's state and the rules
// module's functions.
//
// The component that renders the pages reads **this**: it holds no verdict of its
// own, so a rule cannot drift from the control that shows it. Every value here is
// either the store's state or a call into `shared/domain/wizard-rules`.

import type { WizardPreparePayload } from '../../../shared/api/schema/wizard'
import {
  SET_ME_UP_LABEL,
  continueSlot,
  copySlot,
  decisionLines,
  duplicateWarning,
  headerLine,
  installLine,
  installLines,
  installSlot,
  messageLine,
  missingFileSentence,
  readinessLine,
  restartSentence,
  sentinelWarning,
  verdictLine,
  verdictNotes,
  waitingLine,
} from '../../../shared/domain/wizard-rules'
import { useWizardStore, wizardSnippet } from '../../../store/wizard'

/** Page 2's complete member — every value the model resolved, shown as part of the
 * member rather than summarised away. Page 3's block is the snippet; this is the
 * member itself. */
export function memberJson(prepared: WizardPreparePayload | null): string | null {
  return prepared?.member ? JSON.stringify(prepared.member, null, 2) : null
}

/** Everything the three pages render, from one subscription to the walk. */
export function useWizardSection() {
  const open = useWizardStore((state) => state.open)
  const family = useWizardStore((state) => state.family)
  const page = useWizardStore((state) => state.page)
  const candidates = useWizardStore((state) => state.candidates)
  const selected = useWizardStore((state) => state.selected)
  const prepared = useWizardStore((state) => state.prepared)
  const loading = useWizardStore((state) => state.loading)
  const failure = useWizardStore((state) => state.failure)
  const empty = useWizardStore((state) => state.empty)
  const declarationPath = useWizardStore((state) => state.declarationPath)
  const notes = useWizardStore((state) => state.notes)
  const copied = useWizardStore((state) => state.copied)
  const connection = useWizardStore((state) => state.connection)
  const connectionFailure = useWizardStore((state) => state.connectionFailure)

  const snippet = wizardSnippet(prepared)

  return {
    open,
    family,
    page,
    loading,
    failure,
    // The road's end: the model answered and nothing it offered fits this need. The
    // page then says the one stop sentence and offers **no** way on. It is the
    // store's flag, so this file judges nothing.
    stopped: empty === true,
    candidates,
    selected,
    prepared,
    declarationPath,
    snippet,
    member: memberJson(prepared),
    title: SET_ME_UP_LABEL,
    header: headerLine(connection),
    waiting: waitingLine({ loading, page, family }),
    message: messageLine({ failure, empty, connectionFailure, notes, declarationPath }),
    continueButton: continueSlot({
      loading,
      page,
      hasChoice: !!selected,
      hasPrepared: !!prepared,
    }),
    copyButton: copySlot({ snippet, copied }),
    installButton: installSlot(prepared?.install ?? null),
    installText: installLine(prepared?.install ?? null),
    platformLines: installLines(prepared?.install ?? null),
    readiness: readinessLine(prepared),
    valueWarning: sentinelWarning(prepared),
    duplicate: duplicateWarning(prepared),
    verdict: verdictLine(prepared),
    verdictNoteLines: verdictNotes(prepared),
    decisions: decisionLines(prepared),
    missingFile: missingFileSentence(prepared),
    restart: restartSentence(),
  }
}

export type WizardSection = ReturnType<typeof useWizardSection>

/** The verbs the pages call. They are the store's, so the dialog owns no step of
 * its own. */
export function useWizardActions() {
  const close = useWizardStore((state) => state.closeDialog)
  const goOn = useWizardStore((state) => state.goOn)
  const retry = useWizardStore((state) => state.retry)
  const copyMember = useWizardStore((state) => state.copyMember)
  const handOverInstall = useWizardStore((state) => state.handOverInstall)

  return {
    close,
    // One press, one step: page 1 → the prepare step, page 2 → page 3. Page 3
    // issues no request at all, because everything it prints came with the answer.
    next: () => void goOn(),
    // Pressing again after a named failure: one more attempt at the step that
    // failed, and nothing else.
    pressAgain: () => void retry(),
    copy: () => void copyMember(),
    // The hand-over — the install line into the composer's draft, and nothing else.
    handOver: () => void handOverInstall(),
  }
}
