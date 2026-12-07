// The lot-launch form. A thin view: every field it shows is the batch slice's
// state, and the count caption is what the select-time read fills.
//
// The lot is **chosen, not typed**: the dropdown offers one option per prefix the
// folder actually holds, so a lot that cannot launch is never offered, and the
// dialog keeps no prefix knowledge of its own. Both reads name the tab's folder,
// and the dialog re-reads on open — that re-read is what keeps a stale lot from
// being launched after the tab has moved.
//
// One hint per precondition the per-task instruction depends on, so a lot does not
// fail on its first task for a reason the dialog could have stated up front. The
// pool's refusal (the ceiling) lands on this dialog's message line too, because it
// is the user's to act on and the dialog is still open when it answers.

import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  NativeSelect,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { canLaunchOf, useBatchStore } from '../../../store/batch'
import {
  DONE_FOLDER_HINT,
  TRUNCATED_HINT,
  countHintOf,
  countLabelOf,
  lotLabelOf,
  noBatchItemsOf,
  resolvedDirOf,
  skippedLabelOf,
} from './lot-labels'

export function BatchDialog() {
  const { t } = useTranslation()
  const prefix = useBatchStore((state) => state.prefix)
  const dir = useBatchStore((state) => state.dir)
  const prefixes = useBatchStore((state) => state.prefixes)
  const prefixesLoading = useBatchStore((state) => state.prefixesLoading)
  const listing = useBatchStore((state) => state.listing)
  const loading = useBatchStore((state) => state.loading)
  const error = useBatchStore((state) => state.error)
  const runInBackground = useBatchStore((state) => state.runInBackground)
  const active = useBatchStore((state) => state.active)
  const open = useBatchStore((state) => state.open)

  const canLaunch = canLaunchOf({ active, loading, prefix, listing })
  // The empty case is only the empty case when the folder could be read: the
  // "no batch items" sentence would be a lie about a folder the app could not
  // open, so it stays hidden while the error line speaks.
  const noBatchItems = noBatchItemsOf({ prefixesLoading, prefixes, error })
  const skipped = listing ? skippedLabelOf(listing.skipped) : ''

  return (
    <Dialog
      open={open}
      onClose={() => useBatchStore.getState().closeDialog({ reset: true })}
      aria-labelledby="batch-dialog-title"
      data-testid="batch-dialog"
      // The Paper *is* the form, so Enter in the folder field reaches the field's
      // own handler and every other Enter means Launch.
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
            <Box>
              <Typography component="label" variant="body2" htmlFor="batch-prefix">
                {t('workbench.batch.lot')}
              </Typography>
              <NativeSelect
                id="batch-prefix"
                size="small"
                fullWidth
                inputProps={{ 'aria-label': t('workbench.batch.lot') }}
                value={prefix}
                disabled={active || prefixesLoading}
                onChange={(event) => {
                  // A prefix is picked, never typed: the listing that feeds the
                  // count and the Launch decision follows the selection.
                  useBatchStore.setState({ prefix: event.target.value })
                  void useBatchStore.getState().validate()
                }}
              >
                <option value="" disabled>
                  {prefixesLoading ? t('workbench.batch.listing') : t('workbench.batch.selectPrefix')}
                </option>
                {prefixes.map((item) => (
                  <option key={item.prefix} value={item.prefix}>
                    {item.prefix} ({t('workbench.batch.taskCount', { count: item.tasks })})
                  </option>
                ))}
              </NativeSelect>
            </Box>
          )}

          <TextField
            label={t('workbench.batch.lotFolderLabel')}
            size="small"
            value={dir}
            spellCheck={false}
            autoComplete="off"
            disabled={prefixesLoading || loading || active}
            slotProps={{
              htmlInput: {
                'data-testid': 'batch-dir-input',
                placeholder: t('workbench.batch.dirPlaceholder'),
              },
            }}
            onChange={(event) => useBatchStore.setState({ dir: event.target.value })}
            // The folder changed: the option list is the first thing to re-read,
            // because it is what the selected prefix belongs to.
            onBlur={() => void useBatchStore.getState().refreshLot()}
            // Enter here would submit (= Launch) before the folder it depends on
            // has been re-listed, so the field owns Enter: it only re-lists.
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              void useBatchStore.getState().refreshLot()
            }}
          />

          <Typography
            data-testid="batch-count"
            component="p"
            variant="body2"
            role="status"
            aria-live="polite"
            color="text.secondary"
          >
            {`${countLabelOf(listing)}${countHintOf(listing)}${loading ? ` · ${t('workbench.batch.listingSuffix')}` : ''}`}
          </Typography>
          {skipped ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {skipped}
            </Typography>
          ) : null}
          {listing ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {lotLabelOf(listing.lot)}
            </Typography>
          ) : null}
          {resolvedDirOf(listing) ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {resolvedDirOf(listing)}
            </Typography>
          ) : null}
          {listing?.lotNote ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {listing.lotNote}
            </Typography>
          ) : null}
          {listing && listing.doneFolder === false ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {DONE_FOLDER_HINT}
            </Typography>
          ) : null}
          {listing?.truncated ? (
            <Typography component="p" variant="body2" color="text.secondary">
              {TRUNCATED_HINT(listing.tasks.length)}
            </Typography>
          ) : null}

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
            listing && listing.taskCount === 0
              ? t('workbench.batch.noTaskMatches')
              : t('workbench.batch.launchTitle')
          }
        >
          {t('workbench.batch.launch')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
