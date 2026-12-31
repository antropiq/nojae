// The restart confirmation: the question that stands between the bar's power
// glyph and the process replacing itself.
//
// Cancel changes nothing anywhere. Restart sends the one POST and, while it is
// in flight, its own label gives place to a spinner and the word "restarting" —
// the tab is refreshed by the caller once the restarted process answers again.
//
// The refusal line is reserved: a refused restart (the server's own sentence)
// shows here without the dialog ever resizing.

import {
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material'

import { useTranslation } from '../../shared/i18n'

export function RestartConfirmDialog({
  open,
  pending,
  refusal,
  onClose,
  onConfirm,
}: {
  open: boolean
  /** The restart write is in flight: the verbs go inert and the spinner shows. */
  pending: boolean
  /** The server's refusal sentence, or null when nothing was refused. */
  refusal: string | null
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()

  return (
    <Dialog
      open={open}
      // A restart in flight is committed: the dialog cannot be dismissed away
      // from its own spinner until the tab refreshes.
      onClose={pending ? undefined : onClose}
      aria-labelledby="restart-confirm-title"
      data-testid="restart-confirm-dialog"
    >
      <DialogTitle id="restart-confirm-title" data-testid="restart-confirm-title">
        {t('appbar.restart.confirm')}
      </DialogTitle>
      <DialogContent>
        {/* The reserved refusal line: height held whatever it holds. */}
        <Typography
          data-testid="restart-confirm-refusal"
          role="alert"
          variant="body2"
          color="error"
          sx={{ minHeight: '1.4em' }}
        >
          {refusal ?? ''}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button
          color="inherit"
          data-testid="restart-confirm-cancel"
          disabled={pending}
          onClick={onClose}
        >
          {t('appbar.restart.cancel')}
        </Button>
        <Button
          variant="contained"
          data-testid="restart-confirm-go"
          disabled={pending}
          startIcon={
            pending ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined
          }
          onClick={onConfirm}
        >
          {pending ? t('appbar.restart.busy') : t('appbar.restart.restart')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
