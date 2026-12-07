// The background lot's status dialog: the lot that is running, its progress, and a
// Stop. It is its own dialog, never the launch form — a background lot locks
// nothing in this tab, so nothing here gates and nothing here launches.
//
// The content is fixed: the prefix and the folder, the bar, the counter/status
// line, and the Stop. An ending replaces the status line in place and takes the
// Stop's life from it, so the dialog never resizes and never loses a control.
//
// The slice owns the poll (raised with the dialog, taken down with it), so this is
// a thin view over one answer and the Stop write.

import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { useBackgroundStore } from '../../../store/background'
import type { BatchBackgroundLotStatus } from '../../../shared/api/schema/batch'

// Catalogue keys: the line the status takes when the lot ends.
const ENDING_LABEL: Record<Exclude<BatchBackgroundLotStatus, 'running'>, string> = {
  stopped: 'workbench.batchEnding.stopped',
  failed: 'workbench.batchEnding.failed',
  aborted: 'workbench.batchEnding.aborted',
  finished: 'workbench.batchEnding.finished',
}

export function BatchBackgroundDialog() {
  const { t } = useTranslation()
  const open = useBackgroundStore((state) => state.statusOpen)
  const workspace = useBackgroundStore((state) => state.statusWorkspace)
  const lot = useBackgroundStore((state) => state.progress)
  const stopping = useBackgroundStore((state) => state.stopping)

  // Nothing to stop once the lot left the running arm of the answer.
  const ended = !lot || lot.status !== 'running'
  const total = lot?.taskTotal ?? 0
  const shown = Math.min(lot?.currentTaskNumber ?? 0, total)

  // One line only, so the ending replaces it in place and the dialog never
  // resizes: the progress while the lot runs, the ending once it does not, and
  // the workspace when nothing runs on it.
  const statusLine = !lot
    ? workspace
      ? t('workbench.batchEnding.noneOn', { workspace })
      : t('workbench.batchEnding.none')
    : lot.status === 'running'
      ? `${shown}/${total} ${t('workbench.batch.task')}${lot.currentTask ? t('workbench.batch.taskColon', { task: lot.currentTask }) : ''}`
      : t(ENDING_LABEL[lot.status])

  return (
    <Dialog
      open={open}
      onClose={() => useBackgroundStore.getState().closeStatusDialog()}
      aria-labelledby="batch-background-dialog-title"
      data-testid="batch-background-dialog"
    >
      <DialogTitle id="batch-background-dialog-title">{t('workbench.batchEnding.title')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ minWidth: 360 }}>
          <Typography data-testid="batch-background-lot" component="p" variant="body2">
            {lot ? `${lot.prefix} · ${lot.folder}` : '—'}
          </Typography>

          <Box
            data-testid="batch-background-bar"
            role="meter"
            aria-label={t('workbench.batch.progress')}
            aria-valuenow={shown}
            aria-valuemax={total}
          >
            <LinearProgress variant="determinate" value={total > 0 ? (shown / total) * 100 : 0} />
          </Box>

          <Typography
            data-testid="batch-background-status"
            component="p"
            variant="body2"
            role="status"
            aria-live="polite"
            color="text.secondary"
          >
            {statusLine}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          type="button"
          color="inherit"
          data-testid="batch-background-close"
          onClick={() => useBackgroundStore.getState().closeStatusDialog()}
        >
          {t('workbench.batchEnding.close')}
        </Button>
        <Button
          type="button"
          variant="contained"
          data-testid="batch-background-stop"
          disabled={ended || stopping}
          title={ended ? t('workbench.batchEnding.none') : t('workbench.batchEnding.endTitle')}
          onClick={() => {
            if (workspace) void useBackgroundStore.getState().stopBackground(workspace)
          }}
        >
          {t('workbench.batchEnding.stop')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
