// The tree's two modals — the delete confirmation and the batch move — plus the
// wiring of the one inline name input.
//
// They sit in the tree's folder because the tree is where they are raised, and each
// is a thin view over store state: `deletePrompt` (the editor store) and
// `movePrompt` (the tree store). Nothing here decides what a delete *is*, whether a
// name is *allowed*, or which paths a move covers — the server owns the first two and
// `batchFor` owns the third.
//
// Both confirms put Cancel first, so Esc, the backdrop and Enter-on-first-focus all
// mean the non-destructive answer. A delete is destructive whatever the buffers hold,
// so one gesture is never the whole decision; and nothing is unlinked — the path is
// *moved* into the workspace's own trash folder, which is why the dialog can name it
// and the retention out loud.
//
// The unsaved-edit warning is the one case worth a second sentence: the trash brings
// a file back, not work that was never written.

import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'

import { TRASH_FOLDER, TRASH_RETENTION_DAYS, useEditorStore } from '../../../store/editor'
import { useTranslation } from '../../../shared/i18n'
import { MoveDialog } from './MoveDialog'
import { deleteScopeLabel, deleteTitleLabel, dirtyBuffersWarning } from './tree-dialog-labels'

export interface TreeDialogsProps {
  /** The batch move's request — one `POST /api/fs/move-batch` for the whole set. */
  onSubmitMove: () => Promise<{ ok: boolean }>
  /** The delete's request, and the tree bookkeeping that follows it. */
  onConfirmDelete: () => Promise<void>
  /** How many entries the tree's *cached* listing of a folder holds. A lower bound
   * only: the tree is lazy, so a collapsed branch was never listed, and the policy
   * hides entries the count cannot know about. Counting properly is the server's
   * walk, and its number comes back in the answer. */
  shownEntriesOf: (path: string) => number
}

export function TreeDialogs({ onSubmitMove, onConfirmDelete, shownEntriesOf }: TreeDialogsProps) {
  const { t } = useTranslation()
  const prompt = useEditorStore((state) => state.deletePrompt)
  const rows = prompt?.paths ?? []

  const warning = dirtyBuffersWarning(prompt?.dirtyBuffers ?? 0)
  const confirmTitle =
    rows.length === 1
      ? t('editor.tree.delete.confirmTitleOne', {
          path: rows[0]?.path ?? 'it',
          days: TRASH_RETENTION_DAYS,
        })
      : t('editor.tree.delete.confirmTitleMany', { count: rows.length, days: TRASH_RETENTION_DAYS })
  const shown =
    rows.length === 1 && rows[0]?.dir ? shownEntriesOf(rows[0].path) : 0

  return (
    <>
      <Dialog
        open={!!prompt}
        onClose={() => useEditorStore.getState().cancelDelete()}
        aria-labelledby="tree-delete-title"
        data-testid="tree-delete-dialog"
      >
        <DialogTitle id="tree-delete-title" data-testid="tree-delete-title">
          {prompt
            ? deleteTitleLabel(rows.map((row) => row.name))
            : t('editor.tree.delete.titleFallback')}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1}>
            {prompt ? (
              <Typography variant="body2" data-testid="tree-delete-scope">
                {t('editor.tree.delete.scopeLine', {
                  scope: deleteScopeLabel(rows[0]?.dir ?? false, rows.length),
                })}
              </Typography>
            ) : null}
            {/* One path per line, the subject verbatim — a set says every path it
                covers, not a count only. */}
            <Box data-testid="tree-delete-list">
              {rows.map((row) => (
                <Typography
                  key={row.path}
                  component="p"
                  variant="body2"
                  data-testid="tree-delete-path"
                  sx={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', m: 0 }}
                >
                  {row.path}
                </Typography>
              ))}
            </Box>
            {shown ? (
              <Typography variant="caption" color="text.secondary" data-testid="tree-delete-count">
                {t('editor.tree.delete.shownCount', { count: shown })}
              </Typography>
            ) : null}
            {warning ? (
              <Typography
                variant="body2"
                color="error"
                role="alert"
                data-testid="tree-delete-warning"
              >
                {warning}
              </Typography>
            ) : null}
            <Typography variant="caption" color="text.secondary" data-testid="tree-delete-keeps">
              {t('editor.tree.delete.keeps', { folder: TRASH_FOLDER, days: TRASH_RETENTION_DAYS })}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            color="inherit"
            data-testid="tree-delete-cancel"
            onClick={() => useEditorStore.getState().cancelDelete()}
          >
            {t('editor.tree.delete.cancel')}
          </Button>
          <Button
            color="error"
            variant="contained"
            data-testid="tree-delete-confirm"
            title={confirmTitle}
            onClick={() => void onConfirmDelete()}
          >
            {t('editor.tree.delete.delete')}
          </Button>
        </DialogActions>
      </Dialog>

      <MoveDialog onSubmit={onSubmitMove} />
    </>
  )
}
