// The question a reply asked, drawn **inside** that reply's own card.
//
// Not a dialog, not a toast, never an overlay: it holds the place in the reply's own
// flow where the question was asked, and its own surface says the agent is asking
// rather than carrying on. This module draws an `InteractionEntry` and decides
// nothing: the request, the entry's new state and the composer's focus are the
// conversation's own.
//
// Clicking an option **is** the answer — no radio button, no Confirm, no free-text
// field, since the composer is the app's one place to type a reply. What the entry
// holds decides what is drawn:
//
//   pending    the options are clickable, nothing is marked;
//   answered   the chosen label is marked, every option stays on screen, inert;
//   dismissed  nothing at all — the only removal in this feature;
//   record     a question nothing can answer any more: it, its answer if it had one
//              or the line saying there was none, and its options still inert.

import {
  Box,
  IconButton,
  Link,
  Paper,
  Stack,
  Typography,
  type IconButtonProps,
} from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'

import { useTranslation } from '../../../shared/i18n'
import type { InteractionEntry } from '../../../shared/domain/chat-message'
import { MarkdownStream } from './MarkdownStream'

/** A small icon button's own footprint plus a gap, so the X sits immediately left of
 * the copy chip without either of them being measured. */
export const CORNER_CHIP_STEP = 36

/** The room every option line reserves for the answer mark, so marking one shifts
 * nothing on its own line or on any line below it. */
const MARK_COLUMN = 24

export interface InteractionPanelProps {
  entry: InteractionEntry
  /** The clicked option's label, verbatim — the answer the model is offered back. */
  onAnswer: (label: string) => void
}

export function InteractionPanel({ entry, onAnswer }: InteractionPanelProps) {
  const { t } = useTranslation()
  // A dismissal is the one removal here: the user asked for the surface to go away,
  // where an answer is part of the conversation and stays as its record.
  if (entry.state === 'dismissed') return null

  const settled = entry.state !== 'pending'

  return (
    // The block's own surface: the question is the agent asking, not more of the
    // reply's prose, and the border is what says so at a glance.
    <Paper
      variant="outlined"
      sx={{ mt: 1, p: 1, bgcolor: 'background.default', borderColor: 'divider' }}
    >
      <Stack spacing={0.75}>
        {/* The question is drawn by the reply's own renderer, so the agent can
            emphasise a word in it. */}
        <MarkdownStream raw={entry.question} sx={{ '& p': { m: 0 } }} />

        {entry.state === 'record' ? (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {entry.answer
              ? t('workbench.interaction.answerLine', { label: entry.answer })
              : t('workbench.interaction.neverAnswered')}
          </Typography>
        ) : null}

        {/* Named by the question, so what is reached from here reads as an answer to
            it rather than as loose controls. */}
        <Box
          role="group"
          aria-label={entry.question}
          sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}
        >
          {entry.options.map((option) => {
            const chosen = entry.answer === option
            return (
              // One line per option: the mark's column then the option itself. The
              // column is on every line, chosen or not, so marking shifts nothing.
              <Box key={option} sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
                <Box sx={{ display: 'flex', flex: 'none', width: MARK_COLUMN }}>
                  {chosen ? (
                    <Box
                      component="span"
                      role="img"
                      aria-label={t('workbench.interaction.answerMarker')}
                    >
                      <CheckOutlinedIcon fontSize="small" />
                    </Box>
                  ) : null}
                </Box>

                {settled ? (
                  <Typography
                    variant="body2"
                    sx={{
                      overflowWrap: 'anywhere',
                      color: chosen ? 'text.primary' : 'text.secondary',
                    }}
                  >
                    {option}
                  </Typography>
                ) : (
                  // The option is a link, so a long label wraps as text and the
                  // agent's own words are drawn as written.
                  <Link
                    component="a"
                    href="#"
                    variant="body2"
                    underline="always"
                    sx={{ overflowWrap: 'anywhere' }}
                    onClick={(event) => {
                      event.preventDefault()
                      onAnswer(option)
                    }}
                  >
                    {option}
                  </Link>
                )}
              </Box>
            )
          })}
        </Box>
      </Stack>
    </Paper>
  )
}

export interface InteractionDismissChipProps extends Omit<IconButtonProps, 'onClick' | 'children'> {
  /** The reply's question this X acts on. Absent when the reply asked nothing, or
   * when its question was dismissed and there is nothing left to dismiss. */
  entry?: InteractionEntry | undefined
  onDismiss: () => void
}

/** The X beside a reply's copy chip: it takes the reply's pending question out of
 * the flow, and stays on screen — inert — once that question is settled. */
export function InteractionDismissChip({
  entry,
  onDismiss,
  ...iconButton
}: InteractionDismissChipProps) {
  const { t } = useTranslation()
  if (!entry) return null

  return (
    <IconButton
      size="small"
      className="message-copy"
      data-testid="message-interaction-dismiss"
      disabled={entry.state !== 'pending'}
      aria-label={t('workbench.interaction.dismissAria')}
      title={t('workbench.interaction.dismissTitle')}
      onClick={onDismiss}
      // The copy chip's own rest and pointer behaviour, so the two read as one
      // cluster in the corner.
      sx={{ position: 'absolute', top: 0.5, right: CORNER_CHIP_STEP, opacity: 0.4 }}
      {...iconButton}
    >
      <CloseOutlinedIcon fontSize="small" />
    </IconButton>
  )
}
