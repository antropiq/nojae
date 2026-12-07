// The quick-open popup: a Material `Dialog` over the quick-open store and the candidate
// list that lives in the Query cache.
//
// Nothing here is a second store: the query and where the selection sits are the store's,
// and the candidate paths are the cache's, so closing and re-opening shows the previous
// filter. The dialog is mounted and hidden rather than unmounted (`keepMounted`) because
// unmounting throws away the caret in the field and the list's scroll position, which is
// what makes re-opening pleasant.
//
// What this component *does* own is the presentation, and three rules live only here:
//
//   * **the filtering is client-side**: `rankMatches` runs over the fetched list on every
//     keystroke and never asks the server again — one bounded walk per open is the whole
//     server cost;
//   * **a path is never markup**: the matched spans are `<span>` slices of the path
//     string — no renderer, nothing that parses the path;
//   * **the footer sentence is the payload's**: it is composed from the `truncated` flag,
//     because the count it names is the cap the server already applied.
//
// The Ctrl+P chord raises this dialog through the pane (the window-level listener and
// Monaco's own command), so this component owns no chord of its own. A row click calls
// `pick`, and the close belongs to that same handler.
//
// A failed fetch is said here, next to the field that asked: the notice stack is for
// writes, and this dialog read nothing.

import { useEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

import { fsFilesQuery } from '../../../shared/api/fs'
import { rankMatches, type RankedMatch } from '../../../shared/domain/fuzzy-match'
import { useTranslation } from '../../../shared/i18n'
import { useQuickOpenStore } from '../../../store/quick-open'
import { useWorkspaceStore } from '../../../store/workspace'

export interface QuickOpenDialogProps {
  /** Whether the popup is up — the pane's view state, not the store's. */
  open: boolean
  /** Escape and the backdrop both end here. Only the dialog goes away: closing a popup
   * is not a forget. */
  onClose: () => void
  /** Where the caret goes after a pick. The pane owns its own surface, so it hands this
   * in rather than the store reaching for it. */
  onPicked: () => void
}

/** One row's highlight: the spans are `[start, end)` slices of the path, so the row is
 * the slices and the gaps between them — plain text and `<span>` elements, never markup
 * built from the path. */
function slicesOf(row: RankedMatch): { text: string; mark: boolean }[] {
  const parts: { text: string; mark: boolean }[] = []
  let at = 0
  for (const [start, end] of row.spans) {
    if (start > at) parts.push({ text: row.path.slice(at, start), mark: false })
    parts.push({ text: row.path.slice(start, end), mark: true })
    at = end
  }
  if (at < row.path.length) parts.push({ text: row.path.slice(at), mark: false })
  return parts
}

export function QuickOpenDialog({ open, onClose, onPicked }: QuickOpenDialogProps) {
  const { t } = useTranslation()
  const query = useQuickOpenStore((state) => state.query)
  const selected = useQuickOpenStore((state) => state.selected)
  const status = useQuickOpenStore((state) => state.status)
  const error = useQuickOpenStore((state) => state.error)
  const setQuery = useQuickOpenStore((state) => state.setQuery)
  const setSelected = useQuickOpenStore((state) => state.setSelected)
  const pick = useQuickOpenStore((state) => state.pick)

  const folder = useWorkspaceStore((state) => state.workspace)
  const field = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)

  // The candidates are the cache entry of `GET /api/fs/files` for this folder. The read
  // is *declared* here so the rows re-render when an answer lands, and is never fetched
  // by this hook: raising the dialog is what asks (`load()`), through the same key and the
  // same fetcher. One spelling of the read, two halves of it.
  const candidates = useQuery({ ...fsFilesQuery(folder), enabled: false })
  const body = candidates.data
  const truncated = body?.truncated === true

  // An empty query matches everything with score 0, in the server's tree order — which
  // for the root listing *is* the top-level entries, so the empty-dialog case needs no
  // branch of its own.
  const rows = useMemo(() => rankMatches(query, body?.files ?? []), [query, body])

  // The selection is an index into `rows`, clamped whenever the filtered list shrinks:
  // typing past the selected row must not leave the highlight on a row that is no longer
  // there, and ↑/↓ must never move past either end.
  const last = Math.max(rows.length - 1, 0)
  const at = Math.min(Math.max(selected, 0), last)

  const choose = (path: string) => {
    if (!pick(path)) return
    // The pick is what closes the dialog, and the caret goes back to the buffer it just
    // opened — the pane owns that surface, so it says how.
    onClose()
    onPicked()
  }

  // The element is not re-mounted per open, so the browser's own autofocus only runs on
  // insertion: the caret is placed here instead.
  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])

  // A working-location switch empties the store's half and re-keys the candidate list
  // through the folder; the popup is the pane's, and a finder over a root that does not
  // contain its own rows is the same lie in a louder form. The ref tells a move apart
  // from a mount.
  const lastFolder = useRef(folder)
  useEffect(() => {
    if (lastFolder.current === folder) return
    lastFolder.current = folder
    onClose()
  }, [folder, onClose])

  // The selected row is scrolled into view whenever it moves — including when typing
  // shrinks the list and the clamp above moves the selection.
  useEffect(() => {
    list.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [at, rows])

  // ↑/↓ move the selection and Enter opens it, both on the dialog, so the field never
  // needs its own handler. Enter belongs to the *field*: a row is a real button, and its
  // own Enter is a click on that row, which must not also be read as "open the
  // highlighted one". Escape needs no entry: the Dialog answers it with `onClose`.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setSelected(at + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelected(at - 1)
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      event.preventDefault()
      const row = rows[at]
      if (row) choose(row.path)
    }
  }

  // Only when the payload said the walk was capped: the count it names is the cap the
  // server applied, not a client-side count.
  const footerLine = truncated ? t('editor.quickOpen.footerTruncated') : ''

  // The busy marker and the failure line are the store's reading of its own request, so
  // the dialog cannot disagree with the state machine that made it.
  const loading = status === 'loading'
  const shownError = status === 'error' ? error : null

  return (
    <Dialog
      open={open}
      keepMounted
      onClose={onClose}
      aria-labelledby="quick-open-title"
      data-testid="quick-open"
      slotProps={{ paper: { onKeyDown, sx: { minWidth: 'min(620px, 92vw)' } } }}
    >
      <DialogTitle id="quick-open-title">{t('editor.quickOpen.title')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {/* One field, autofocused. No `<form>` anywhere in this dialog, so Enter cannot
              navigate — it is handled on the dialog above. */}
          <TextField
            inputRef={field}
            slotProps={{
              htmlInput: {
                'data-testid': 'quick-open-query',
                spellCheck: false,
                autoComplete: 'off',
              },
            }}
            label={t('editor.quickOpen.label')}
            placeholder={t('editor.quickOpen.placeholder')}
            size="small"
            fullWidth
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />

          {shownError ? (
            <Typography variant="body2" color="error" role="alert" data-testid="quick-open-error">
              {shownError.detail}
            </Typography>
          ) : null}
          {loading ? (
            <Typography
              variant="caption"
              color="text.secondary"
              role="status"
              aria-live="polite"
              data-testid="quick-open-busy"
            >
              {t('editor.quickOpen.busy')}
            </Typography>
          ) : null}

          {/* The list, re-filtered on every keystroke. Rows are buttons, the selected one
              highlighted and scrolled into view; the path is rendered as text and span
              slices, never markup. */}
          <Box
            ref={list}
            data-testid="quick-open-results"
            sx={{ maxHeight: '40vh', overflow: 'auto', display: 'flex', flexDirection: 'column' }}
          >
            {rows.map((row, index) => (
              <Box
                key={row.path}
                component="button"
                type="button"
                data-testid="quick-open-row"
                data-selected={index === at}
                title={t('editor.quickOpen.openRow', { path: row.path })}
                onClick={() => choose(row.path)}
                onMouseMove={() => setSelected(index)}
                sx={{
                  appearance: 'none',
                  border: 0,
                  textAlign: 'left',
                  px: 1,
                  py: 0.5,
                  cursor: 'pointer',
                  bgcolor: index === at ? 'action.selected' : 'transparent',
                  color: 'text.primary',
                  fontFamily: 'var(--mui-font-family-monospace)',
                  fontSize: '0.85rem',
                }}
              >
                {slicesOf(row).map((part, position) =>
                  part.mark ? (
                    <Box
                      key={position}
                      component="span"
                      data-testid="quick-open-mark"
                      sx={{ fontWeight: 700, color: 'primary.main' }}
                    >
                      {part.text}
                    </Box>
                  ) : (
                    part.text
                  ),
                )}
              </Box>
            ))}
            {!rows.length && !loading && !shownError ? (
              <Typography variant="caption" color="text.secondary" data-testid="quick-open-empty">
                {t('editor.quickOpen.noMatches')}
              </Typography>
            ) : null}
          </Box>

          {footerLine ? (
            <Typography
              variant="caption"
              color="text.secondary"
              data-testid="quick-open-footer"
              component="footer"
            >
              {footerLine}
            </Typography>
          ) : null}
        </Stack>
      </DialogContent>
    </Dialog>
  )
}
