// The search popup: a Material `Dialog` over the search store's state and the payload
// that lives in the Query cache.
//
// Nothing here is a second store: the query, the scope, the flags and the busy marker are
// the store's, and the answer is the cache's, so closing the popup, switching to the
// WorkBench tab and back, or re-raising the dialog shows the *same* table without another
// request. The dialog is mounted and hidden rather than unmounted (`keepMounted`) for the
// same reason the old `<dialog>` carried no `v-if`: unmounting throws away the caret in
// the field and the results' scroll position, which is what makes re-opening pleasant.
//
// What this component *does* own is the presentation of the payload, and two rules live
// only here:
//
//   * **a snippet is a string, never markup**. It is a line of somebody's file, so it
//     reaches the DOM as text and nothing else — no renderer, no `dangerouslySetInnerHTML`,
//     no trip through the markdown layer (that one renders *rendered* HTML, and piping
//     file bytes through a sanitiser here would satisfy a rule about something else). The
//     matched span is a `<span>` around a *slice* of the string, so three text nodes carry
//     it;
//   * **the footer sentence is the server's**, read from the payload exactly once. That
//     sentence is written once in the backend, from its own caps; composing a count here
//     would have to know those numbers a second time, and the two would drift.
//
// A refusal is said here rather than in the notice stack: the fix is in the field just
// above, and a bottom-centre toast is nowhere near the caret that typed it. The stack
// stays reserved for writes.
//
// The dialog's visibility is the Editor layout's own view state; everything else travels
// through the store.

import { useEffect, useRef } from 'react'
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import type { FsSearchMatch } from '../../../shared/api/schema/fs'
import { footerNoteOf, searchResultOf, useSearchStore } from '../../../store/search'
import { useWorkspaceStore } from '../../../store/workspace'

/** The kind is part of the sentence, because the same path as a folder and as a file are
 * two different searches — and the label is read-only in both cases. */
const SCOPE_KIND_LABEL: Record<string, string> = {
  folder: 'editor.search.kindFolder',
  file: 'editor.search.kindFile',
  workspace: 'editor.search.kindWorkspace',
}

export interface SearchDialogProps {
  /** Whether the popup is up — the layout's view state, not the store's. */
  open: boolean
  /** Escape and the backdrop both end here. Only the dialog goes away: closing a popup
   * is not a search. */
  onClose: () => void
}

/** One row of the payload, with the slice bounds the highlight needs.
 *
 * `column` is 1-based and names the *start of the match*; the snippet is that line
 * trimmed at the server's byte cap, so the offset of the match inside the snippet is
 * `column - 1` — clamped to the snippet's length, because a trimmed line can end *before*
 * the match begins. The end is clamped too, and `matchLength: 0` is legal (a zero-width
 * regex match, or that same trim): the highlight span is then empty rather than the whole
 * line. A wrong slice puts the highlight on the wrong text, which is worse than no
 * highlight at all. */
function highlightOf(hit: FsSearchMatch): { before: string; mark: string; after: string } {
  const snippet = typeof hit.snippet === 'string' ? hit.snippet : ''
  const width = Number.isFinite(hit.matchLength) ? Math.max(hit.matchLength, 0) : 0
  const start = clampIndex(hit.column - 1, snippet.length)
  const end = clampIndex(start + width, snippet.length)
  return {
    before: snippet.slice(0, start),
    mark: snippet.slice(start, end),
    after: snippet.slice(end),
  }
}

function clampIndex(value: number, length: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(Math.max(value, 0), length)
}

export function SearchDialog({ open, onClose }: SearchDialogProps) {
  const { t } = useTranslation()
  const query = useSearchStore((state) => state.query)
  const caseSensitive = useSearchStore((state) => state.caseSensitive)
  const regex = useSearchStore((state) => state.regex)
  const scope = useSearchStore((state) => state.scope)
  const status = useSearchStore((state) => state.status)
  const error = useSearchStore((state) => state.error)
  const asked = useSearchStore((state) => state.asked)
  const setQuery = useSearchStore((state) => state.setQuery)
  const setCaseSensitive = useSearchStore((state) => state.setCaseSensitive)
  const setRegex = useSearchStore((state) => state.setRegex)
  const run = useSearchStore((state) => state.run)
  const openHit = useSearchStore((state) => state.openHit)

  const folder = useWorkspaceStore((state) => state.workspace)
  const field = useRef<HTMLInputElement | null>(null)

  // The table is the cache entry of the request that last succeeded, so a re-search
  // leaves the previous answer standing while the new one runs.
  const result = searchResultOf({ asked })
  const matches = result?.matches ?? []
  const running = status === 'running'
  // `error` is only the *current* answer while the status says so: a later search clears
  // it, and a stale error line over a fresh table would be a lie.
  const shownError = status === 'error' ? error : null
  const footerLine = footerNoteOf(result)
  // "no matches" is an answer, so it belongs to a *finished* search. Before the first one
  // the results area is simply empty, and while one runs the previous table (or nothing)
  // stays where it was.
  const noMatches = status === 'done' && matches.length === 0

  // The element is not re-mounted per open, so the browser's own autofocus only runs on
  // insertion: the caret is placed here instead.
  useEffect(() => {
    if (open) field.current?.focus()
  }, [open])

  // A working-location switch empties the store's half through its own subscriber; the
  // popup is the layout's, and a dialog over a root that does not contain its own rows is
  // the same lie in a louder form. The ref is what tells a move apart from a mount.
  const lastFolder = useRef(folder)
  useEffect(() => {
    if (lastFolder.current === folder) return
    lastFolder.current = folder
    onClose()
  }, [folder, onClose])

  const submit = () => {
    void run()
  }

  return (
    <Dialog
      open={open}
      // Mounted and hidden rather than unmounted: the field's caret and the results'
      // scroll position survive a close.
      keepMounted
      onClose={onClose}
      aria-labelledby="search-title"
      data-testid="search-dialog"
      slotProps={{ paper: { sx: { minWidth: 'min(760px, 92vw)' } } }}
    >
      <DialogTitle id="search-title">{t('editor.search.title')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {/* The scope, read-only and before the field: it is derived from the row the
              gesture was made on, so a typed scope would name a search the tree never
              offered. The `{' '}` is text rather than CSS: a screen reader would otherwise
              run the path and the kind together. */}
          <Typography variant="body2" color="text.secondary" data-testid="search-scope">
            {t('editor.search.searchIn')}{' '}
            <span data-testid="search-scope-path">{scope?.label ?? ''}</span>{' '}
            <span data-testid="search-scope-kind">
              ({SCOPE_KIND_LABEL[scope?.kind ?? '']
                ? t(SCOPE_KIND_LABEL[scope?.kind ?? ''] ?? '')
                : ''})
            </span>
          </Typography>

          {/* The query, and the one button that asks for it. Enter in the field submits
              through the keydown below; there is no `<form>` anywhere in this dialog, so
              nothing can navigate. The field stays *editable* while a search runs — the
              button is what goes idle-disabled, so the next query can be typed before the
              current one has answered. */}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              inputRef={field}
              slotProps={{
                htmlInput: {
                  'data-testid': 'search-query',
                  spellCheck: false,
                  autoComplete: 'off',
                  'aria-describedby': running ? 'search-busy' : undefined,
                },
              }}
              label={t('editor.search.query')}
              placeholder={t('editor.search.placeholder')}
              size="small"
              fullWidth
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                submit()
              }}
            />
            <Button
              variant="contained"
              size="small"
              data-testid="search-submit"
              disabled={running}
              title={t('editor.search.submitTitle')}
              onClick={submit}
            >
              {t('editor.search.submit')}
            </Button>
          </Stack>

          {/* The two switches, both default off, and neither one disabled while a search
              runs: the answer to a *different* combination may be the next thing typed,
              and the store's generation token already discards a late reply. The regex one
              names the engine the pattern runs in — the answer did not come from a JS
              `RegExp`, and promising parity with one would be a lie about `\d`, `$1` and
              named groups. The title sits on the label, because that is what is visible and
              hoverable. */}
          <Stack direction="row" spacing={2} data-testid="search-switches">
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  data-testid="search-switch-case"
                  checked={caseSensitive}
                  onChange={(event) => setCaseSensitive(event.target.checked)}
                />
              }
              label={t('editor.search.caseSensitive')}
            />
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  data-testid="search-switch-regex"
                  checked={regex}
                  onChange={(event) => setRegex(event.target.checked)}
                />
              }
              label={
                <span title={t('editor.search.regexTitle')}>{t('editor.search.regex')}</span>
              }
            />
          </Stack>

          {/* A 400 for an invalid pattern is the server's own message, caret position and
              all — the payload's `detail`, not a sentence invented here. */}
          {shownError ? (
            <Typography variant="body2" color="error" role="alert" data-testid="search-error">
              {shownError.detail}
            </Typography>
          ) : null}
          {running ? (
            <Typography
              variant="caption"
              color="text.secondary"
              role="status"
              aria-live="polite"
              data-testid="search-busy"
            >
              {t('editor.search.busy')}
            </Typography>
          ) : null}

          {/* The results stay on screen through both an error and a re-search: the previous
              answer is the thing the new one is compared against, so blanking it would
              destroy the only context the query has. */}
          <Box data-testid="search-results" sx={{ maxHeight: '40vh', overflow: 'auto' }}>
            {matches.length ? (
              <Box component="table" sx={{ borderCollapse: 'collapse', width: '100%' }}>
                <Box component="thead">
                  <Box component="tr">
                    <Box component="th" sx={{ textAlign: 'left' }}>
                      {t('editor.search.columnPath')}
                    </Box>
                    <Box component="th" sx={{ textAlign: 'left' }}>
                      {t('editor.search.columnLine')}
                    </Box>
                    <Box component="th" sx={{ textAlign: 'left' }}>
                      {t('editor.search.columnSnippet')}
                    </Box>
                  </Box>
                </Box>
                <Box component="tbody">
                  {matches.map((hit, index) => {
                    const mark = highlightOf(hit)
                    return (
                      <Box
                        key={`${hit.path}:${hit.line}:${hit.column}:${index}`}
                        component="tr"
                        data-testid="search-row"
                      >
                        <Box component="td">
                          {/* A real button, like the tab strip's chips: keyboard-reachable,
                              and it carries the path in `title` with no handler needed. */}
                          <Button
                            size="small"
                            data-testid="search-hit"
                            title={t('editor.search.openHit', { path: hit.path, line: hit.line })}
                            onClick={() => {
                              // Taking the hit is what closes the dialog, and this is the
                              // one place that closes it.
                              openHit(hit)
                              onClose()
                            }}
                          >
                            {hit.path}
                          </Button>
                        </Box>
                        <Box component="td" data-testid="search-line">
                          {hit.line}
                        </Box>
                        {/* Three text nodes, never markup built from the file's bytes. The
                            cell's `title` holds the same string, and a `title` is an
                            attribute, not a subtree, so it cannot inject either. */}
                        <Box component="td" title={hit.snippet}>
                          <Box
                            component="code"
                            data-testid="search-snippet"
                            sx={{
                              fontFamily: 'var(--mui-font-family-monospace)',
                              fontSize: '0.8rem',
                            }}
                          >
                            {mark.before}
                            <Box
                              component="span"
                              data-testid="search-mark"
                              sx={{ bgcolor: 'action.selected' }}
                            >
                              {mark.mark}
                            </Box>
                            {mark.after}
                          </Box>
                        </Box>
                      </Box>
                    )
                  })}
                </Box>
              </Box>
            ) : null}
            {noMatches ? (
              <Typography variant="caption" color="text.secondary" data-testid="search-empty">
                {t('editor.search.noMatches')}
              </Typography>
            ) : null}
          </Box>

          {/* The footer belongs to the last *successful* search — so when an error line is
              up, this sentence describes the table that is still on screen, not that error.
              The pairing looks like a bug and is not one: answer and footer came from the
              same request. */}
          {footerLine ? (
            <Typography
              variant="caption"
              color="text.secondary"
              data-testid="search-footer"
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
