// The lot-launch form. A thin view: every field it shows is the batch slice's
// state, and the count caption is what the select-time read fills.
//
// The lot is **chosen, not typed**: the dropdown offers one option per launchable
// documentation of the tab's workspace — `taskified`, and `in_progress` too, a
// lot a run left behind, offered so it can be restarted — so a lot that cannot
// launch is never offered and the dialog keeps no lot knowledge of its own. Both
// reads name the tab's workspace, and the dialog re-reads on open — that re-read
// is what keeps a stale lot from being launched after the tab has moved.
//
// The pool's refusal (the ceiling) lands on this dialog's message line too,
// because it is the user's to act on and the dialog is still open when it answers.

import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  NativeSelect,
  Stack,
  Typography,
} from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { canLaunchOf, runnableTasksOf, useBatchStore } from '../../../store/batch'
import { countHintOf, countLabelOf, lotLabelOf, noBatchItemsOf } from './lot-labels'

export function BatchDialog() {
  const { t } = useTranslation()
  const documentation = useBatchStore((state) => state.documentation)
  const documentations = useBatchStore((state) => state.documentations)
  const documentationsLoading = useBatchStore((state) => state.documentationsLoading)
  const lot = useBatchStore((state) => state.lot)
  const loading = useBatchStore((state) => state.loading)
  const error = useBatchStore((state) => state.error)
  const runInBackground = useBatchStore((state) => state.runInBackground)
  const active = useBatchStore((state) => state.active)
  const open = useBatchStore((state) => state.open)

  const canLaunch = canLaunchOf({ active, loading, documentation, lot })
  // The empty case is only the empty case when the read answered: the "no runnable
  // lot" sentence would be a lie about a workspace the app could not read, so it
  // stays hidden while the error line speaks.
  const noBatchItems = noBatchItemsOf({
    documentationsLoading,
    documentations,
    error,
  })
  const picture = lotLabelOf(lot)
  const hint = countHintOf(lot)

  return (
    <Dialog
      open={open}
      onClose={() => useBatchStore.getState().closeDialog({ reset: true })}
      aria-labelledby="batch-dialog-title"
      data-testid="batch-dialog"
      // The Paper *is* the form, so every Enter means Launch.
      slotProps={{
        paper: {
          component: 'form',
          onSubmit: (event: React.FormEvent) => {
            event.preventDefault()
            void useBatchStore.getState().requestLaunch()
          },
        },
      }}
    >
      <DialogTitle id="batch-dialog-title">{t('workbench.batch.mode')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ minWidth: 360 }}>
          {noBatchItems ? (
            <Typography data-testid="batch-no-items" variant="body2" color="text.secondary">
              {t('workbench.batch.noItems')}
            </Typography>
          ) : (
            <>
              <Typography component="label" variant="body2" htmlFor="batch-lot">
                {t('workbench.batch.lot')}
              </Typography>
              <NativeSelect
                id="batch-lot"
                size="small"
                fullWidth
                inputProps={{ 'aria-label': t('workbench.batch.lot') }}
                value={documentation ?? ''}
                disabled={active || documentationsLoading || loading}
                onChange={(event) => {
                  // A documentation is picked, never typed: the lot that feeds the
                  // count and the Launch decision follows the selection.
                  const chosen = Number(event.target.value)
                  useBatchStore.setState({ documentation: chosen || null })
                  void useBatchStore.getState().validate()
                }}
              >
                <option value="" disabled>
                  {documentationsLoading
                    ? t('workbench.batch.listing')
                    : t('workbench.batch.selectLot')}
                </option>
                {documentations.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} ({t('workbench.batch.taskCount', { count: item.taskCount })})
                  </option>
                ))}
              </NativeSelect>
            </>
          )}

          <Typography
            data-testid="batch-count"
            component="p"
            variant="body2"
            role="status"
            aria-live="polite"
            color="text.secondary"
          >
            {`${countLabelOf(lot)}${hint}${loading ? ` · ${t('workbench.batch.listingSuffix')}` : ''}`}
          </Typography>
          {/* Always rendered, empty or not: choosing a lot fills its line rather
              than adding one, so the dialog keeps the size it opened with. */}
          <Typography
            data-testid="batch-picture"
            component="p"
            variant="body2"
            color="text.secondary"
          >
            {picture}
          </Typography>

          {/* Part of the form's fixed content: toggling it shows nothing new. */}
          <FormControlLabel
            data-testid="batch-run-background"
            control={
              <Checkbox
                size="small"
                checked={runInBackground}
                // Disabled exactly with Launch: nothing may launch, so the
                // choice cannot be made either.
                disabled={!canLaunch}
                onChange={(event) =>
                  useBatchStore.setState({ runInBackground: event.target.checked })
                }
              />
            }
            label={t('workbench.batch.runInBackground')}
          />

          {error ? (
            <Typography
              data-testid="batch-error"
              component="p"
              variant="body2"
              role="alert"
              color="error.main"
            >
              {error}
            </Typography>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          type="button"
          color="inherit"
          data-testid="batch-cancel"
          disabled={active}
          onClick={() => useBatchStore.getState().closeDialog({ reset: true })}
        >
          {t('workbench.batch.cancel')}
        </Button>
        <Button
          type="submit"
          variant="contained"
          data-testid="batch-launch"
          disabled={!canLaunch}
          title={
            lot && runnableTasksOf(lot).length === 0
              ? t('workbench.batch.noReadyTask')
              : t('workbench.batch.launchTitle')
          }
        >
          {t('workbench.batch.launch')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
