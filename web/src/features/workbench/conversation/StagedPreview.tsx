// The staged messages, drawn **in the conversation flow**, ahead of the draft.
//
// A stack of messages the composer has accepted but no turn has carried yet reads
// in the order it will be sent in, at the end of the transcript — the place its
// turn will take — rather than in the composer, which keeps its own height for the
// draft. The draft preview follows it there, so the whole set is seen as one run
// of user turns.
//
// This component renders that state and decides nothing of its own: the number is
// the row's place in flush order (a removal renumbers the rest), the sentence on a
// row is the flush's own verdict (`flushGateReason`, the same one a refused send
// quotes), and the two verbs are the staging module's. Nothing here opens a
// request, writes to storage or builds wire content — a row is composer input, and
// nothing that reads `messages` ever sees one.
//
// Rows are keyed by their **id** and the verbs act on that id; the ordinal is only
// ever a label. A position stops being a handle as soon as a row can be dropped.
//
// While the composer is shut the rows stay on screen at full text and both verbs
// go inert *with the reason in their title*, rather than disappearing: a control
// that vanishes says nothing about when it comes back. And they look like nothing
// in flight — no spinner, no badge, no stream marker — because a staged message is
// uncommitted input, never part of the reply that is running.

import { useCallback, useState } from 'react'
import { Box, IconButton, Paper, Stack, Typography } from '@mui/material'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined'
import UndoOutlinedIcon from '@mui/icons-material/UndoOutlined'

import { useTranslation } from '../../../shared/i18n'
import { flushGateReason, type ChatImage } from '../../../shared/domain/chat-message'
import { useChatStore } from '../../../store/chat'
import { useComposerStore, type StagedRow } from '../../../store/composer'
import {
  dropStagedRow,
  pullStagedRowBack,
  stagingLockedTitle,
} from '../composer/use-composer-staging'
import { ImageLightbox } from './ImageLightbox'
import { MarkdownStream } from './MarkdownStream'

export function StagedPreview() {
  const { t } = useTranslation()
  const rows = useComposerStore((state) => state.staged)
  // The composer's own busy answer, read from the slice that owns it, so a row's
  // verbs and the Send button can never disagree about when they are inert.
  const locked = useChatStore((state) => state.busy())
  // Which staged image is open full-size is view state: it never leaves here.
  const [preview, setPreview] = useState<ChatImage | null>(null)
  const openPreview = useCallback((image: ChatImage) => setPreview(image), [])

  // Nothing at all until the first stage: no box, no border, no reserved space.
  if (rows.length === 0) return null

  return (
    <>
      <Box
        component="ol"
        data-testid="composer-staged-strip"
        aria-label={t('workbench.conversation.stagedStripLabel')}
        sx={{ m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1 }}
      >
        {rows.map((row, index) => (
          <StagedRowCard
            key={row.id}
            row={row}
            number={index + 1}
            locked={locked}
            onPreview={openPreview}
          />
        ))}
      </Box>
      <ImageLightbox image={preview} onClose={() => setPreview(null)} />
    </>
  )
}

function StagedRowCard({
  row,
  number,
  locked,
  onPreview,
}: {
  row: StagedRow
  number: number
  locked: boolean
  onPreview: (image: ChatImage) => void
}) {
  const { t } = useTranslation()
  // The flush's own verdict, asked per row, so a row and a refused send can never
  // disagree about which message is the problem.
  const refusal = flushGateReason(row)

  return (
    <Paper
      component="li"
      variant="outlined"
      data-testid={`staged-message-${number}`}
      sx={{
        p: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        bgcolor: 'background.default',
        border: '1px solid',
        borderColor: 'divider',
        // A staged row is not a turn yet: the dashed edge says so without adding a
        // second sentence to the card.
        borderStyle: 'dashed',
        // A refused row is marked by more than colour: a heavier edge travels with
        // the glyph, so the marking survives a reader who cannot tell the two apart.
        ...(refusal
          ? { borderLeftWidth: 4, borderLeftStyle: 'solid', borderLeftColor: 'error.main' }
          : {}),
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography
          variant="body2"
          sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}
        >
          {number}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <IconButton
          size="small"
          disabled={locked}
          aria-label={t('workbench.conversation.stagedPullAria', { number })}
          title={
            locked ? stagingLockedTitle() : t('workbench.conversation.stagedPullTitle', { number })
          }
          onClick={() => pullStagedRowBack(row.id, locked)}
        >
          <UndoOutlinedIcon fontSize="small" />
        </IconButton>
        <IconButton
          size="small"
          disabled={locked}
          aria-label={t('workbench.conversation.stagedRemoveAria', { number })}
          title={
            locked
              ? stagingLockedTitle()
              : t('workbench.conversation.stagedRemoveTitle', { number })
          }
          onClick={() => dropStagedRow(row.id, locked)}
        >
          <CloseOutlinedIcon fontSize="small" />
        </IconButton>
      </Stack>

      {/* One thumbnail per image, in travel order; each opens the same lightbox a
          sent turn's thumbnails open. */}
      {row.images.length > 0 ? (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
          {row.images.map((image, index) => (
            <IconButton
              key={`${image.name}-${index}`}
              size="small"
              aria-label={t('workbench.conversation.viewImage', { name: image.name })}
              title={t('workbench.conversation.viewImage', { name: image.name })}
              onClick={() => onPreview(image)}
              sx={{ p: 0.25 }}
            >
              <Box
                component="img"
                src={image.dataUrl}
                alt={image.name}
                loading="lazy"
                sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }}
              />
            </IconButton>
          ))}
        </Stack>
      ) : null}

      {row.raw ? <MarkdownStream raw={row.raw} sx={{ '& p': { m: 0 } }} /> : null}

      {/* The verdict's own sentence, announced: a flush is all-or-nothing, so a row
          that would arrive empty is why nothing is sent. */}
      {refusal ? (
        <Stack direction="row" spacing={0.5} role="alert" sx={{ alignItems: 'center' }}>
          <ErrorOutlineOutlinedIcon fontSize="small" sx={{ color: 'error.main' }} />
          <Typography variant="body2" sx={{ color: 'error.main' }}>
            {refusal}
          </Typography>
        </Stack>
      ) : null}
    </Paper>
  )
}
