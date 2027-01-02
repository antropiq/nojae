// The Planner's one write: the archive confirmation.
//
// It holds the question the toolbar raised and nothing else. The move is the server's
// — this component only hands the specification to `archiveSpecification`, which hands
// it to the planner connector, and a refusal comes back as the connector's own
// sentence, which is painted verbatim instead of being re-worded or swallowed.
//
// No comes first, so Escape, the backdrop and Enter-on-first-focus all answer no. Yes
// is disarmed while its write is in flight, so a second click cannot send a second
// move. The refusal line keeps its place whether or not it holds a sentence, so the
// dialog never changes size once open.

import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { archiveSpecification } from '../../shared/api/planner'
import { queryKeys } from '../../shared/api/keys'
import { useTranslation } from '../../shared/i18n'
import { usePlannerStore, type PlannerPrompt } from '../../store/planner'
import { useWorkspaceStore } from '../../store/workspace'

/** The refusal line's reserved height, so a sentence landing never resizes the dialog. */
const REFUSAL_SLOT = { minHeight: '3.5rem', whiteSpace: 'pre-wrap' }

/** One attempt at the move, and the question it was raised on: a refusal is only ever
 * painted beside the question that earned it. */
interface Attempt {
  prompt: PlannerPrompt | null
  busy: boolean
  refusal: string | null
}

export function PlannerArchiveDialog() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const prompt = usePlannerStore((state) => state.archivePrompt)
  const closeArchivePrompt = usePlannerStore((state) => state.closeArchivePrompt)
  const selected = usePlannerStore((state) => state.selected)
  const queryClient = useQueryClient()

  const [attempt, setAttempt] = useState<Attempt>({ prompt: null, busy: false, refusal: null })

  // A question opened anew carries neither the previous write nor its refusal.
  const busy = attempt.busy && attempt.prompt === prompt
  const refusal = attempt.prompt === prompt ? attempt.refusal : null

  /** The move, then the two reads whose answer it changes. The selection is not
   * touched: the write moves a status, not a chosen row. */
  const archive = async () => {
    if (prompt === null || busy) return
    setAttempt({ prompt, busy: true, refusal: null })
    try {
      await archiveSpecification(folder, prompt.documentation)
    } catch (exc) {
      // The server's sentence when there is one, the client's own otherwise.
      setAttempt({ prompt, busy: false, refusal: exc instanceof Error ? exc.message : String(exc) })
      return
    }
    setAttempt({ prompt, busy: false, refusal: null })
    closeArchivePrompt()
    void queryClient.invalidateQueries({ queryKey: queryKeys.plannerTree(folder) })
    if (selected) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.plannerNode(folder, selected.kind, selected.id),
      })
    }
  }

  return (
    <Dialog
      open={!!prompt}
      onClose={() => closeArchivePrompt()}
      aria-labelledby="planner-archive-title"
      data-testid="planner-archive-dialog"
    >
      <DialogTitle id="planner-archive-title" data-testid="planner-archive-title">
        {t('planner.archiveDialog.title')}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={1}>
          <Typography variant="body2" data-testid="planner-archive-question">
            {t('planner.archiveDialog.question', { title: prompt?.title ?? '' })}
          </Typography>
          <Typography
            variant="body2"
            color="error"
            role="alert"
            data-testid="planner-archive-refusal"
            sx={REFUSAL_SLOT}
          >
            {refusal ?? ''}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" data-testid="planner-archive-no" onClick={closeArchivePrompt}>
          {t('planner.archiveDialog.no')}
        </Button>
        <Button
          color="primary"
          variant="contained"
          disabled={busy}
          data-testid="planner-archive-yes"
          onClick={() => void archive()}
        >
          {t('planner.archiveDialog.yes')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
