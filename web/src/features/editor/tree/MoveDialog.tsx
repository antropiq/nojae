// The batch move's modal: what is about to move, the destination folder, and two
// buttons.
//
// Every value on screen is the tree store's `movePrompt` (raised by `startMove`
// with the subject already settled by `batchFor`), and every rule that enables the
// Move button is `validateMoveDestination`. Nothing here re-derives the batch, joins
// a target path, or knows whether a folder is allowed: the list is rendered
// verbatim, the server joins the destination with each basename, and a protected
// destination comes back as a refusal in the policy's own words.
//
// Cancel is the **first** button, so Esc, the backdrop and Enter-on-first-focus all
// mean the non-destructive answer; Enter inside the field is the explicit submit. A
// refusal leaves the dialog open with what was typed and the server's sentence under
// the field. While the request is in flight nothing here is clickable and nothing
// closes: a second Enter for one batch would make the second answer a 409 about the
// first.
//
// The batch itself is built by the tree — `Ctrl`+click marks rows, a right-click
// opens *Move to…* on one of them — and the paths arrive already narrowed to what
// the click could honour, so the dialog shows the truth rather than the highlight.

import { useCallback, useEffect, useRef } from 'react'
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

import { validateMoveDestination } from '../../../shared/domain/tree-names'
import { useTranslation } from '../../../shared/i18n'
import { usePaneEditable } from '../../../store/editor-mode'
import { useTreeStore } from '../../../store/tree'
import { moveCountLabel } from './tree-dialog-labels'

export interface MoveDialogProps {
  /** The flow's request. Resolves with whether the batch landed. */
  onSubmit: () => Promise<{ ok: boolean }>
}

export function MoveDialog({ onSubmit }: MoveDialogProps) {
  const { t } = useTranslation()
  const prompt = useTreeStore((state) => state.movePrompt)
  const updateMoveDestination = useTreeStore((state) => state.updateMoveDestination)
  const cancelMove = useTreeStore((state) => state.cancelMove)
  // The writability answer belongs to the pane mode, and the button has to move with
  // it: a reply that starts while the dialog is open shuts the submit, and one that
  // ends lets it go back. This hook subscribes to the two stores that own the verdict.
  const editable = usePaneEditable()

  // The prefill arrives *selected*: editing the folder that is already there is the
  // common case, and it should cost a keystroke rather than a select-all. The caret
  // is placed by the ref itself, because a modal's content reaches the document in a
  // portal that mounts after this component's effect would have run. The ref is
  // **stable**, so it runs once on mount and once on unmount — an inline one would
  // re-select the field on every keystroke.
  const destination = useRef<HTMLInputElement | null>(null)
  const takeCaret = useCallback((input: HTMLInputElement | null) => {
    destination.current = input
    if (!input) return
    input.focus()
    input.select()
  }, [])

  const busy = !!prompt?.busy
  const open = !!prompt

  // A browser blurs a control it disables, and every control here is disabled while
  // the request runs. The answer to a refusal would otherwise leave the caret on
  // `body` — outside the modal, where neither `Escape` nor `Enter` belongs to this
  // dialog any more. The refusal keeps the dialog open by design, so the caret goes
  // back to the field the fix is typed into.
  useEffect(() => {
    if (open && !busy) destination.current?.focus()
  }, [open, busy])
  const paths = prompt?.paths ?? []

  if (!prompt) return null

  // The field's answer, computed from what is in it rather than from what was last
  // written to it: the prefill puts the sources' parent straight in, so the dialog
  // opens with the no-op sentence showing and the Move button disabled — the edit
  // *is* the enable. `prompt.error` is the server's sentence instead.
  const shapeError = validateMoveDestination(prompt.value, { parent: prompt.parent })
  const errorLine = shapeError ?? prompt.error ?? ''
  const label = moveCountLabel(paths.length)

  // The mode badge is the only client-side claim about writability: whether *this*
  // path is writable stays the server's rule, so a too-large batch, a hidden
  // destination and a taken target name all arrive as a refusal to show.
  const canSubmit = !shapeError && !busy && editable
  const submitTitle = !editable
    ? t('editor.tree.move.readOnlyTitle')
    : errorLine || t('editor.tree.move.submit')

  const submit = async () => {
    if (!canSubmit) return
    // Nothing is closed here: the success path clears the prompt and this component
    // stops rendering, while a refusal leaves both where they are so the fix is an
    // edit and not a restart.
    await onSubmit()
  }

  return (
    <Dialog
      open
      onClose={() => {
        // While a request is in flight the dialog may not disappear on its own — the
        // answer belongs under the field that typed it.
        if (!busy) cancelMove()
      }}
      aria-labelledby="tree-move-title"
      data-testid="tree-move-dialog"
      slotProps={{
        paper: {
          component: 'form',
          onSubmit: (event: React.FormEvent) => {
            event.preventDefault()
            void submit()
          },
        },
      }}
    >
      <DialogTitle id="tree-move-title" data-testid="tree-move-title">
        {label}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {/* The subject, verbatim and one path per line, so what is about to happen
              is visible before a request is sent. Plain text: a path from the user's
              own tree is a string, never rendered as markup. */}
          <Box data-testid="tree-move-list">
            {paths.map((path) => (
              <Typography
                key={path}
                component="p"
                variant="body2"
                data-testid="tree-move-path"
                sx={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', m: 0 }}
              >
                {path}
              </Typography>
            ))}
          </Box>

          {/* One text field, never a textarea: the value is one folder path, and a
              newline inside it would be a character only the server could answer. The
              value is workspace-relative and sent as typed — the *server* joins the
              target, so nothing here builds a path out of it. */}
          <TextField
            inputRef={takeCaret}
            slotProps={{
              htmlInput: {
                'data-testid': 'tree-move-destination',
                'aria-label': t('editor.tree.move.destination'),
              },
            }}
            label={t('editor.tree.move.destination')}
            size="small"
            fullWidth
            value={prompt.value}
            placeholder={t('editor.tree.move.placeholder')}
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
            onChange={(event) => updateMoveDestination(event.target.value)}
            // Enter inside the field is the explicit submit: the Paper is the form,
            // but a text field's Enter is the browser's implicit submission, which a
            // form with a disabled submit button does not answer at all.
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              void submit()
            }}
          />

          {/* Said before the refusal that proves it: no folder is created here, and
              the server's sentence names the one it looked for. There is deliberately
              no folder picker — the tree is lazy, so a complete list does not exist in
              the browser, and a partial one would hide policy-denied folders. */}
          <Typography
            variant="caption"
            color="text.secondary"
            data-testid="tree-move-hint"
            sx={{ mt: -0.5 }}
          >
            {t('editor.tree.move.hint')}
          </Typography>

          {errorLine ? (
            <Typography variant="caption" color="error" role="alert" data-testid="tree-move-error">
              {errorLine}
            </Typography>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button
          data-testid="tree-move-cancel"
          color="inherit"
          disabled={busy}
          onClick={() => cancelMove()}
        >
          {t('editor.tree.move.cancel')}
        </Button>
        <Button
          type="submit"
          variant="contained"
          data-testid="tree-move-confirm"
          disabled={!canSubmit}
          title={submitTitle}
        >
          {label}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
