// The inline name row, *inside* the folder that will hold the new thing — which is
// why it is a row of the tree rather than a modal form. One widget serves both modes
// off the tree store's `editing`: `create` names a new file or folder in `parent`,
// `rename` gives the row at `path` a new name (possibly a whole path, which is how a
// move is typed).
//
// The row owns the *shape* half of the answer (`shared/domain/tree-names`), so the
// input replies at once. Whether a name is *allowed* is the server's rule and arrives
// as a refusal through `onSubmit` — there is no deny-list here to argue with.
//
// `onSubmit` is the flow's request. The tree's read model never issues a write, so a
// caller that has not wired one gets the shape check and nothing else.

import { useEffect, useRef } from 'react'
import { Box, IconButton, InputBase, Typography } from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'

import { density } from '../../../app/theme/density'
import { useTranslation } from '../../../shared/i18n'
import { useTreeStore, type TreeEditing } from '../../../store/tree'
import { FileIconMarkView } from './FileIconMark'
import { validateTreeName } from '../../../shared/domain/tree-names'

export interface TreeNameInputProps {
  /** The names the listing this input sits in already shows. */
  taken?: readonly string[]
  /** The flow's request. Resolves with whether the change landed. */
  onSubmit?: (pending: TreeEditing) => Promise<{ ok: boolean }>
  /** Where the caret goes when the row leaves: the tree's focused row. */
  onSettled?: () => void
}

export function TreeNameInput({ taken = [], onSubmit, onSettled }: TreeNameInputProps) {
  const { t } = useTranslation()
  const editing = useTreeStore((state) => state.editing)
  const updateEditingValue = useTreeStore((state) => state.updateEditingValue)
  const setEditingError = useTreeStore((state) => state.setEditingError)
  const cancelEditing = useTreeStore((state) => state.cancelEditing)
  const field = useRef<HTMLInputElement | null>(null)

  // Focus once per mount, not once per keystroke: the row is keyed by its parent,
  // kind and mode, so working elsewhere re-mounts it and gets the caret again. A
  // rename preselects the stem and leaves the extension out of the selection.
  useEffect(() => {
    const input = field.current
    if (!input) return
    input.focus()
    if (editing?.mode !== 'rename') return
    const value = editing.value
    const dot = value.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : value.length)
    // The call site keys this row by mode/parent/path/isDir, so a New… or Rename…
    // elsewhere re-mounts it and this runs again. `editing.value` is deliberately
    // *not* a dependency: re-running on every keystroke would move the caret the
    // user is typing with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.mode, editing?.parent, editing?.path, editing?.isDir])

  if (!editing) return null

  const isRename = editing.mode === 'rename'

  const submit = async () => {
    // A rename may spell a path — that is how a move is typed — where a create may
    // not.
    const problem = validateTreeName(editing.value, {
      taken,
      allowPath: isRename,
    })
    if (problem) {
      setEditingError(problem)
      field.current?.focus()
      return
    }
    // A second Enter while a request is in flight is the flow's to join, not the
    // row's to guard. The input stays open on a refusal; the flow clears the state
    // itself when the change lands.
    const result = onSubmit ? await onSubmit(editing) : { ok: false }
    if (result.ok) onSettled?.()
    else field.current?.focus()
  }

  return (
    <>
      {/* Not a `role="treeitem"`: this row is not a file, and inventing one would
          put a nameless entry in the tree's count and reading order. */}
      <Box
        data-testid="tree-name-input-row"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          minHeight: density.rowHeight,
          pl: 3,
        }}
      >
        <FileIconMarkView name={editing.value} dir={editing.isDir} testid="tree-name-input-icon" />
        <InputBase
          inputRef={field}
          inputProps={{ 'data-testid': 'tree-name-input' }}
          data-testid="tree-name-input-field"
          value={editing.value}
          aria-label={
            isRename
              ? t('editor.tree.renameAria')
              : editing.isDir
                ? t('editor.tree.folderNameAria')
                : t('editor.tree.fileNameAria')
          }
          placeholder={
            isRename
              ? t('editor.tree.renamePlaceholder')
              : editing.isDir
                ? t('editor.tree.folderPlaceholder')
                : t('editor.tree.filePlaceholder')
          }
          spellCheck={false}
          onChange={(event) => updateEditingValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void submit()
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              cancelEditing()
              onSettled?.()
            }
          }}
          sx={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem', flex: 1 }}
        />
        <IconButton
          size="small"
          data-testid="tree-name-input-submit"
          aria-label={t(isRename ? 'editor.tree.renameSubmitAria' : 'editor.tree.createSubmitAria')}
          title={t(isRename ? 'editor.tree.renameSubmitTitle' : 'editor.tree.createSubmitTitle')}
          onClick={() => void submit()}
        >
          <CheckOutlinedIcon sx={{ fontSize: density.iconSize }} />
        </IconButton>
        <IconButton
          size="small"
          data-testid="tree-name-input-cancel"
          aria-label={
            isRename
              ? t('editor.tree.cancelRenameAria', { path: editing.path ?? '' })
              : t('editor.tree.cancelCreateAria', {
                  parent: editing.parent || t('editor.tree.cancelCreateParent'),
                })
          }
          title={t('editor.tree.cancelTitle')}
          onClick={() => {
            cancelEditing()
            onSettled?.()
          }}
        >
          <CloseOutlinedIcon sx={{ fontSize: density.iconSize }} />
        </IconButton>
      </Box>
      {/* The refusal of the typed value, under the caret rather than elsewhere: the
          fix is to edit what is already there. */}
      {editing.error ? (
        <Typography
          variant="caption"
          color="error"
          role="alert"
          data-testid="tree-name-input-error"
          sx={{ pl: 3 }}
        >
          {editing.error}
        </Typography>
      ) : null}
    </>
  )
}
