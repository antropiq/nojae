// The Editor's status bar: one full-width strip at the very bottom of the screen,
// under the file tree as well as under the code pane and the terminal. It exists
// because diagnostics have three states — nothing analysed yet, analysed and clean,
// N problems — and without a bar the first two look the same: an editor showing no
// squiggles on a file nobody has analysed is an editor lying about that file.
//
// It is chrome, not a pane: no splitter, not resizable, not collapsible, not
// draggable, and nothing is ever placed below it. Its fields — which server answers
// for the buffer on screen, then the problem counts, then `analysing…`, then the one
// control — are read from the stores, left to right, in one row that never wraps.
// Everything it shows comes from a store, never from state kept here: this component
// renders and owns nothing.
//
// The **Server** field, first of the row: the language server answering for the buffer
// on screen, by id, as text and never a control. Its wording is one function in
// `store/editor-status.ts` rather than a chain of render branches — the quiet answers
// included: a file no server claims gets the hub's own shortened sentence, a server
// switched off or errored gets its reason, and a diff tab, a preview tab and the empty
// pane say that no buffer applies rather than showing the last file's answer. This is
// the one place in the app that explains why `Ctrl`+click and diagnostics do nothing.
//
// The **Problems** field, second of the row: the error and warning counts for the
// buffer on screen, or the word that says it was analysed and found clean. Three rules
// hold it honest:
//
//   * **The counts come from one place.** `countsOf` is the mapping module's one
//     counting function over the accepted answer's items, so the number here and the
//     underlines in the pane are one rule's two renderings and cannot disagree.
//     Nothing is counted in this component, and nothing comes from a second source:
//     hints and information are counted (as `other`) while only errors and warnings
//     are underlined, so a hint-only buffer shows a count and no squiggle.
//   * **A verdict is never an empty space.** An analysis with no items says *no
//     problems*; silence is only allowed where the field is *absent*, which is before
//     an analysis exists.
//   * **It describes the buffer on screen.** The readouts are keyed by the active
//     path: an answer about any other path is not an answer about this one, so the
//     field reads absent rather than the previous buffer's numbers.
//   * **A count is never presented as a total it is not.** The hub caps what one
//     server may report and says how many it cut; the bar shows that figure as
//     `+N more` beside the counts, so a truncated answer admits it is truncated.
//
// It is text, never a control: a second control here would turn chrome into a toolbar,
// so even a per-chip count is refused. An empty pane, a diff tab and a preview tab have
// no buffer and no server, so they show neither this field nor the state below.
//
// The **context** fields, last of the row and aligned to its right edge: what the
// buffer on screen *is*, in the four answers an editor's own status bar gives — the
// caret's line and column, the indentation the model resolved, the line ending, and the
// file's kind by the grammar's own name. They describe the buffer rather than judging
// it, which is why they sit apart from the verdict fields and why they are muted.
//
// **They come from `store/editor-facts.ts`, never from this component.** None of the
// four can be answered without the Monaco instance, so the surface that owns it reports
// them and the store holds them; the bar reads and formats nothing. That is what lets a
// fact be absent: no code surface on screen means no facts, not the previous buffer's
// numbers.
//
// Encoding is deliberately not among them. The bundled Monaco has no text-encoding
// concept at all, so the honest source would be the server's read payload — a different
// feature, not a field of this one.

import { useEffect } from 'react'
import { Box, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined'

import { density } from '../../../app/theme/density'
import { useTranslation } from '../../../shared/i18n'
import {
  analysingOf,
  recheckEnabledOf,
  recheckLabelOf,
  statusOf,
  useDiagnosticsStore,
  type DiagnosticsSnapshot,
} from '../../../store/diagnostics'
import { activeBufferPathOf, useEditorStore } from '../../../store/editor'
import {
  armEditorStatusWatch,
  serverLabelOf,
  useEditorStatusStore,
  type EditorStatusSnapshot,
} from '../../../store/editor-status'
import { useEditorFactsStore, type EditorFactsSnapshot } from '../../../store/editor-facts'
import { useDiagnosticsReadout } from './diagnostics-readout'

/** The strip's height: one row of dense text. The bar is one of the four dense
 * surfaces, and its height is fixed because the shell leaves it exactly the room it
 * asks for — a bar that grew on a keystroke would move the pane under the caret. */
export const STATUS_BAR_HEIGHT = density.rowHeight + 4

export function DiagnosticsStrip() {
  const { t } = useTranslation()
  const bufferPath = useEditorStore((state) => activeBufferPathOf(state))
  const diagnostics = useDiagnosticsStore()
  const server = useEditorStatusStore()
  const facts = useEditorFactsStore()
  // One readout of the accepted answer, shared with the code pane's marker feed: the
  // number in the strip and the underlines beside it are the same derivation.
  const { counts, suppressed } = useDiagnosticsReadout()

  // The Server field's read belongs to the store and not to this component — the Editor
  // is a lazy subtree that mounts once and stays mounted, and a second reader must not
  // arm a second watcher. The bar only says when the field is wanted.
  useEffect(() => armEditorStatusWatch(), [])

  return (
    <Stack
      component="footer"
      direction="row"
      aria-label={t('editor.status.ariaLabel')}
      aria-live="polite"
      data-testid="editor-status-bar"
      sx={{
        alignItems: 'center',
        // Space, not boxes: the fields are the row's gap, not their own borders.
        gap: 0.75,
        px: 0.75,
        height: STATUS_BAR_HEIGHT,
        flex: '0 0 auto',
        // One row of text, never wrapping, and the terminal's full-bleed finish: no
        // side margin, no rounded corner, a single hairline on top.
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        borderTop: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        fontSize: 11,
        lineHeight: 1,
      }}
    >
      <ServerField server={server} bufferPath={bufferPath} />
      <ProblemsField
        counts={counts}
        suppressed={suppressed}
        verdict={statusOf(diagnostics, bufferPath) === 'analysed'}
      />
      <StateField diagnostics={diagnostics} bufferPath={bufferPath} />
      <RecheckButton diagnostics={diagnostics} bufferPath={bufferPath} />
      <FactsGroup facts={facts} />
    </Stack>
  )
}

/** The Server field. It ellipsises: it is the only one of the five whose text can be a
 * whole sentence, and the short fields beside it must never be the ones pushed off. */
function ServerField({
  server,
  bufferPath,
}: {
  server: EditorStatusSnapshot
  bufferPath: string | null
}) {
  return (
    <Typography
      component="span"
      variant="caption"
      data-testid="editor-status-server"
      data-field="server"
      noWrap
      sx={{ minWidth: 0, color: 'text.secondary' }}
    >
      {serverLabelOf(server, bufferPath)}
    </Typography>
  )
}

/** The Problems field: a verdict, or the words that say the analysis found nothing.
 *
 * Absent unless the state is `analysed` — `'unknown'` and `'no_server'` are both "no
 * verdict", so neither may show a number or the word clean. The counts are the feature's
 * one readout of the answer, which is also what builds the Monaco markers, so this
 * component counts nothing.
 *
 * `suppressed` is how many items the server's cap hid from that answer. It is shown
 * beside the counts, because a number the bar cannot vouch for as a total is not the
 * whole truth, and this field's promise is that it is. */
function ProblemsField({
  counts,
  suppressed,
  verdict,
}: {
  counts: ReturnType<typeof useDiagnosticsReadout>['counts']
  suppressed: number
  verdict: boolean
}) {
  const { t } = useTranslation()
  if (!verdict) return null

  const { errors, warnings, total } = counts
  const parts: { key: string; text: string; color: string }[] = []
  if (errors > 0)
    parts.push({
      key: 'errors',
      text: t('editor.status.errors', { count: errors }),
      color: 'error.main',
    })
  if (warnings > 0)
    parts.push({
      key: 'warnings',
      text: t('editor.status.warnings', { count: warnings }),
      color: 'warning.main',
    })
  // What is counted but not underlined — hints and information. Named in the field
  // because the split between "counted" and "underlined" is what a reader wonders about
  // at a file with a number and no squiggle. It is the total *minus* the two severities
  // above, so a hint cannot be counted twice or missed.
  const other = total - errors - warnings
  if (other > 0) {
    parts.push({
      key: 'other',
      text: t('editor.status.others', { count: other }),
      color: 'text.secondary',
    })
  }
  // What the cap hid, last of the row and muted: it qualifies the numbers before it
  // rather than naming a severity, and it is what stops a truncated answer from
  // reading as a total. Pushed before the clean check below, so an answer whose every
  // item was cut can never be called clean.
  if (suppressed > 0) {
    parts.push({
      key: 'more',
      text: t('editor.status.more', { count: suppressed }),
      color: 'text.secondary',
    })
  }

  return (
    <Stack
      component="span"
      direction="row"
      data-testid="editor-status-problems"
      data-field="problems"
      sx={{ flex: '0 0 auto' }}
    >
      {/* A clean file is a verdict, and a verdict is never an empty space. */}
      {parts.length === 0 ? (
        <Typography component="span" variant="caption">
          {t('editor.status.noProblems')}
        </Typography>
      ) : (
        parts.map((part, index) => (
          <Typography
            key={part.key}
            component="span"
            variant="caption"
            data-testid={`editor-status-problems-${part.key}`}
            data-field={part.key}
            sx={{ color: part.color }}
          >
            {index > 0 ? ', ' : ''}
            {part.text}
          </Typography>
        ))
      )}
    </Stack>
  )
}

/** The State field: `analysing…` while an answer is awaited or one was dropped as
 * stale, and nothing at all otherwise. Never a spinner and never an animation that
 * outlives its cause — the word is the whole affordance. */
function StateField({
  diagnostics,
  bufferPath,
}: {
  diagnostics: DiagnosticsSnapshot
  bufferPath: string | null
}) {
  const { t } = useTranslation()
  if (!analysingOf(diagnostics, bufferPath)) return null
  return (
    <Typography
      component="span"
      variant="caption"
      data-testid="editor-status-state"
      data-field="state"
      sx={{ flex: '0 0 auto', color: 'text.secondary' }}
    >
      {t('editor.status.analysing')}
    </Typography>
  )
}

/** The strip's **one** control: a manual re-check of the buffer on screen. It is
 * disabled, never hidden, when there is nothing to re-check, and its accessible name
 * and its tooltip are the one computed string, so the two cannot disagree. */
function RecheckButton({
  diagnostics,
  bufferPath,
}: {
  diagnostics: DiagnosticsSnapshot
  bufferPath: string | null
}) {
  const label = recheckLabelOf(diagnostics, bufferPath)
  return (
    <Tooltip title={label} placement="top">
      <span data-testid="editor-status-recheck-slot" style={{ flex: '0 0 auto' }}>
        <IconButton
          size="small"
          disabled={!recheckEnabledOf(diagnostics, bufferPath)}
          aria-label={label}
          title={label}
          data-testid="editor-status-recheck"
          onClick={() => void useDiagnosticsStore.getState().recheck()}
          sx={{ padding: 0.25 }}
        >
          <RefreshOutlinedIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </span>
    </Tooltip>
  )
}

/** The context fields, pushed to the strip's right edge and dropped entirely when no
 * code surface answered them.
 *
 * `aria-live="off"` because the strip is a polite live region: the caret field changes
 * on every keystroke, and announcing "Ln 12, Col 3" after each character would bury the
 * verdicts this bar exists to speak. The facts are read on demand, not announced. */
function FactsGroup({ facts }: { facts: EditorFactsSnapshot }) {
  const fields = [
    { key: 'cursor', text: facts.cursor },
    { key: 'indentation', text: facts.indentation },
    { key: 'eol', text: facts.eol },
    { key: 'language', text: facts.language },
  ].filter((field) => field.text)

  if (fields.length === 0) return null

  return (
    <Box
      component="div"
      aria-live="off"
      data-testid="editor-status-facts"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        // The group is what is pushed right; the fields above keep the space in
        // between, and the server field is what ellipsises.
        marginLeft: 'auto',
        flex: '0 0 auto',
      }}
    >
      {fields.map((field) => (
        <Typography
          key={field.key}
          component="span"
          variant="caption"
          data-testid={`editor-status-fact-${field.key}`}
          data-field={field.key}
          // Muted by role: context, quieter than the verdicts beside it.
          sx={{ flex: '0 0 auto', color: 'text.secondary' }}
        >
          {field.text}
        </Typography>
      ))}
    </Box>
  )
}

// The count phrasing (`1 error` / `2 errors`) is the catalogue's plurals: a bare
// number in a field named Problems would not say what it counts.
