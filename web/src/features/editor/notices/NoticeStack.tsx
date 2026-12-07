// The Editor's write-feedback stack: up to three dismissible lines at the bottom-centre,
// answering "what happened to that write?".
//
// The queue, the dedupe window, the cap and which tones expire are the notices store's
// (`store/notices.ts`); this component only renders them. It is mounted by the Editor
// layout and gates itself on the active view: Editor feedback has no business floating
// over the WorkBench, while the notices themselves survive the switch because the store
// owns them.
//
// It sits in a portal rather than inside the layout: the panes it reports on are scroll
// containers with their own stacking, so a notice inside one is clipped or buried.
//
// `aria-live="polite"` makes a refusal heard when focus is in the tree. It is deliberately
// a *second* element from the pane's `role="alert"` line, since one element cannot serve
// both a refused open and a refused write.
//
// The stack stays reserved for writes: a read that failed (a search, the quick-open
// listing, a diagnostics poll) says so beside the control that asked, and never pushes a
// notice here.

import { CloseOutlined } from '@mui/icons-material'
import { Box, IconButton, Paper, Stack, Typography, type Theme } from '@mui/material'

import { useNoticesStore, type Notice, type NoticeTone } from '../../../store/notices'
import { useSessionStore } from '../../../store/session'
import { useTranslation } from '../../../shared/i18n'

/** Tone to role: a refusal is asserted, a confirmation is not. */
function roleOf(tone: NoticeTone): 'alert' | 'status' {
  return tone === 'ok' ? 'status' : 'alert'
}

/** Colour reached through a *role*, never a literal: the palette is the theme's to
 * refine, and this is the only place the three tones name one. */
function toneBorder(theme: Theme, tone: NoticeTone): string {
  if (tone === 'error') return theme.palette.error.main
  if (tone === 'warn') return theme.palette.warning.main
  return theme.palette.success.main
}

export function NoticeStack() {
  const { t } = useTranslation()
  const notices = useNoticesStore((state) => state.notices)
  const dismiss = useNoticesStore((state) => state.dismiss)
  const activeView = useSessionStore((state) => state.activeView)

  // The gate is the view, not the notices: the store keeps them across a switch, and
  // coming back shows what was never read.
  if (activeView !== 'editor' || notices.length === 0) return null

  return (
    <Box
      sx={{
        position: 'fixed',
        left: '50%',
        bottom: 16,
        transform: 'translateX(-50%)',
        zIndex: (t) => t.zIndex.snackbar,
      }}
      data-testid="notice-stack"
      aria-live="polite"
      aria-label={t('editor.notices.ariaLabel')}
    >
      <Stack spacing={0.75}>
        {notices.map((item: Notice) => (
          <Paper
            key={item.id}
            elevation={6}
            data-testid={`notice-${item.tone}`}
            // `data-notice-path`, not `data-path`: the tree's rows and the code surface
            // already answer to `data-path`, and a spec that reaches a row by it must not
            // start matching a toast.
            data-notice-path={item.path ?? ''}
            role={roleOf(item.tone)}
            sx={{
              px: 1.5,
              py: 0.75,
              borderLeft: (t) => `3px solid ${toneBorder(t, item.tone)}`,
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography variant="body2">{item.text}</Typography>
              <IconButton
                size="small"
                aria-label={t('editor.notices.dismissAria')}
                title={t('editor.notices.dismiss')}
                data-testid="notice-dismiss"
                onClick={() => dismiss(item.id)}
                sx={{ ml: 'auto' }}
              >
                <CloseOutlined fontSize="small" />
              </IconButton>
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Box>
  )
}
