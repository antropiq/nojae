// The pane's confirmation that stands between a close gesture and lost work.
//
// A dirty buffer's edits live in this page and nowhere else: there is no trash can
// behind a closed tab, so this prompt is the last line of defence. `requestCloseTab`
// raises it and nothing else does — a clean buffer and any view tab close on the
// gesture itself.
//
// Three answers, and Cancel is the default: a destructive default in a confirm is a
// bug, so Esc, the backdrop and the first button all mean Cancel. Discard names its
// own consequence because there is no undo. *Save and close* closes only when the
// write actually landed — a refusal ends the dialog, not the buffer, because closing
// after a refusal would be the destructive answer to a question that was never
// answered.

import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material'

import { useEditorStore } from '../../../store/editor'
import { useTranslation } from '../../../shared/i18n'

export function CloseTabDialog() {
  const { t } = useTranslation()
  const prompt = useEditorStore((state) => state.closePrompt)
  const [busy, setBusy] = useState(false)

  const cancel = () => useEditorStore.getState().cancelClose()

  return (
    <Dialog
      open={!!prompt}
      onClose={cancel}
      aria-labelledby="editor-close-title"
      data-testid="editor-close-dialog"
    >
      <DialogTitle id="editor-close-title" data-testid="editor-close-title">
        {prompt
          ? t('editor.area.closeTitleNamed', { name: prompt.name })
          : t('editor.area.closeTitle')}
      </DialogTitle>
      <DialogContent>
        <Typography
          variant="caption"
          sx={{ fontFamily: 'var(--mui-font-family-monospace)', color: 'text.secondary' }}
          data-testid="editor-close-path"
        >
          {prompt?.key ?? ''}
        </Typography>
        <Typography variant="body2" data-testid="editor-close-body">
          {t('editor.area.closeBody')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" data-testid="editor-close-cancel" disabled={busy} onClick={cancel}>
          {t('editor.area.cancel')}
        </Button>
        <Button
          color="inherit"
          data-testid="editor-close-discard"
          disabled={busy}
          title={t('editor.area.discardTitle')}
          onClick={() => useEditorStore.getState().discardClose()}
        >
          {t('editor.area.discard')}
        </Button>
        <Button
          variant="contained"
          data-testid="editor-close-save"
          disabled={busy}
          title={t('editor.area.saveAndCloseTitle')}
          onClick={() => {
            setBusy(true)
            void useEditorStore
              .getState()
              .saveAndClose()
              .finally(() => setBusy(false))
          }}
        >
          {t('editor.area.saveAndClose')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
