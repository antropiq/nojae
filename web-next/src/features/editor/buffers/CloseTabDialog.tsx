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

export function CloseTabDialog() {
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
        {prompt ? `Close ${prompt.name}?` : 'Close this tab?'}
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
          This buffer has changes that are not on disk, and nothing else holds a copy of them —
          closing the tab throws them away.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button color="inherit" data-testid="editor-close-cancel" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <Button
          color="inherit"
          data-testid="editor-close-discard"
          disabled={busy}
          title="Close the tab and lose the changes — there is no undo and no trash for a closed buffer"
          onClick={() => useEditorStore.getState().discardClose()}
        >
          Discard — the changes are lost
        </Button>
        <Button
          variant="contained"
          data-testid="editor-close-save"
          disabled={busy}
          title="Write the buffer to disk, then close the tab"
          onClick={() => {
            setBusy(true)
            void useEditorStore
              .getState()
              .saveAndClose()
              .finally(() => setBusy(false))
          }}
        >
          Save and close
        </Button>
      </DialogActions>
    </Dialog>
  )
}
