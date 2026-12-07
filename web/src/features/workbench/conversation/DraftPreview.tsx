// The draft, mirrored as rendered markdown **in the conversation flow**.
//
// It sits at the end of the transcript — where the next turn will land — rather
// than under the field that holds it: the preview is the message the user is
// writing, so it belongs where messages are read, and it costs the composer no
// height of its own. With no conversation yet, it is simply the first thing in
// the pane.
//
// What is previewed is exactly what is sent: the same renderer, the same
// sanitizer and the same trimmed text a sent turn would carry. The text itself is
// the composer store's `previewRaw`, written on the preview's own debounce, so a
// keystroke does not re-cut markdown.
//
// It is not part of the transcript: nothing that reads `messages` sees it, and it
// carries no card testid, so counting messages never counts it by mistake.

import { Box, Paper, Stack } from '@mui/material'
import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined'

import { useTranslation } from '../../../shared/i18n'
import { useComposerStore } from '../../../store/composer'
import { MarkdownStream } from './MarkdownStream'

export function DraftPreview() {
  const { t } = useTranslation()
  const raw = useComposerStore((state) => state.previewRaw)

  // An empty draft is nothing to preview, and it occupies no space at all.
  if (!raw) return null

  return (
    <Paper
      variant="outlined"
      data-testid="composer-draft-preview"
      aria-label={t('workbench.conversation.draftPreviewLabel')}
      sx={{
        p: 1,
        bgcolor: 'background.default',
        borderColor: 'divider',
        borderStyle: 'dashed',
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
        <Box sx={{ pt: 0.25, color: 'text.secondary' }} aria-hidden="true">
          <AccountCircleOutlinedIcon fontSize="small" />
        </Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <MarkdownStream raw={raw} sx={{ '& p': { m: 0 } }} />
        </Box>
      </Stack>
    </Paper>
  )
}
