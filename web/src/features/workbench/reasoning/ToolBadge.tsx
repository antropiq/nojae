// One tool-call badge in the reasoning timeline.
//
// The badge says which failure it is: `state: 'error'` is a connector's call that
// went wrong, and `bad: true` is a call the model wrote out as text instead of
// submitting it — nothing was dispatched, so that one is red all over and names
// itself, and the two must never read alike. Colour by role only.
//
// The copy button puts the whole call and its whole result on the clipboard —
// not the hover's cut — so the full text is readable outside the badge's width.

import { memo } from 'react'
import { Box, Typography, IconButton } from '@mui/material'
import { useTranslation } from '../../../shared/i18n'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined'
import MoreHorizOutlinedIcon from '@mui/icons-material/MoreHorizOutlined'

import type { ToolCallEntry } from '../../../store/chat'
import { copyText } from '../../../shared/domain/clipboard'
import { toolCopy, toolDetail, toolLabel } from './timeline'

export const ToolBadge = memo(function ToolBadge({ tool }: { tool: ToolCallEntry }) {
  // Subscribed, not just read: the badge is memoized on `tool`, which a language
  // switch leaves untouched, so without this the label would stay in the old
  // language.
  const { t } = useTranslation()
  const mark =
    tool.state === 'running' ? (
      <MoreHorizOutlinedIcon fontSize="inherit" />
    ) : tool.state === 'ok' ? (
      <CheckOutlinedIcon fontSize="inherit" />
    ) : (
      <CloseOutlinedIcon fontSize="inherit" />
    )

  return (
    <Box
      component="li"
      data-testid="reasoning-tool-badge"
      data-state={tool.state}
      data-bad={tool.bad ? 'true' : 'false'}
      title={toolDetail(tool)}
      sx={{
        m: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        px: 0.5,
        border: '1px solid',
        borderColor: tool.bad ? 'error.main' : 'divider',
        borderRadius: 0.5,
        color: tool.bad ? 'error.main' : 'text.primary',
      }}
    >
      <Box
        aria-hidden="true"
        sx={{
          display: 'flex',
          color: tool.bad
            ? 'error.main'
            : tool.state === 'ok'
              ? 'success.main'
              : tool.state === 'error'
                ? 'warning.main'
                : 'text.secondary',
        }}
      >
        {mark}
      </Box>
      <Typography
        variant="inherit"
        component="span"
        noWrap
        sx={{ flex: 1, minWidth: 0, color: 'inherit' }}
      >
        {toolLabel(tool, t)}
      </Typography>
      <IconButton
        size="small"
        data-testid="tool-badge-copy"
        aria-label={t('workbench.reasoning.copyCall')}
        title={t('workbench.reasoning.copyCall')}
        onClick={() => void copyText(toolCopy(tool))}
        sx={{ p: 0.25, color: 'inherit' }}
      >
        <ContentCopyOutlinedIcon sx={{ fontSize: '1em' }} />
      </IconButton>
    </Box>
  )
})
