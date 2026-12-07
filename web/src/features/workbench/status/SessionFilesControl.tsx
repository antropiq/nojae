// The control that opens the session's file list: `(n) session files`, at the far
// right of the status strip.
//
// The count and the panel read the one answer `store/session-files` holds, so they
// are always the same list, and that answer is re-asked on a timer while a session
// runs. The count is what this draws and nothing else: a working location that is
// not a repository, and a read that never answered, leave the figure out — the panel
// is where the reason is stated, because `(0)` would read as "the session touched
// nothing" and neither of those means that.
//
// The room is reserved at the widest the label reads, so the figures beside it never
// walk while the count changes or the list appears.
//
// A row asked for hands the panel's answer up: what to open, and how. It becomes one
// pending request in `store/session-file-open` and the shell switches to the Editor,
// which takes the request when it is able. Nothing of the work tree is written.

import { useState } from 'react'

import { Box, Button, Typography } from '@mui/material'

import type { FsSessionFilesPayload } from '../../../shared/api/schema/fs'
import { useTranslation } from '../../../shared/i18n'
import { useSessionStore } from '../../../store/session'
import { useSessionFileOpenStore } from '../../../store/session-file-open'
import type { SessionFileDestination } from './session-file-destination'
import { SessionFilesMenu } from './SessionFilesMenu'

/** The widest the label reads, `(9999) session files`. */
const RESERVED_WIDTH = '18ch'

export function SessionFilesControl({
  body,
  count,
  batchActive = false,
  error,
}: {
  body: FsSessionFilesPayload | undefined
  count: number | null
  /** A running lot puts the panel's rows out of reach — the tab's own foreground
   * one, which is the flag that also takes the Editor screen out of reach. A
   * background lot writes to the tree from the server and locks nothing here. */
  batchActive?: boolean
  error: string | null
}) {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)

  // The click asks the Editor to open the file and switches the screen; the panel is
  // a popover closing, and the list's own state is not touched.
  function openInEditor(destination: SessionFileDestination, path: string) {
    useSessionFileOpenStore.getState().requestOpen(path, destination)
    useSessionStore.getState().setActiveView('editor')
  }

  return (
    <>
      <Button
        size="small"
        data-testid="session-files-control"
        aria-expanded={anchor !== null}
        aria-haspopup="menu"
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
        sx={{
          flex: '0 0 auto',
          minWidth: RESERVED_WIDTH,
          justifyContent: 'flex-start',
          gap: 0.5,
          color: 'text.secondary',
        }}
      >
        {count === null ? null : (
          <Box
            component="span"
            data-testid="session-files-count"
            // The count and the label share one line box: the span would otherwise
            // inherit the button's own font size, whose line box is taller than the
            // caption's, and the strip would grow the moment the first answer lands
            // and shift every column under it.
            sx={{
              fontFamily: 'mono.fontFamily',
              fontVariantNumeric: 'tabular-nums',
              fontSize: (theme) => theme.typography.caption.fontSize,
              lineHeight: (theme) => theme.typography.caption.lineHeight,
            }}
          >
            ({count})
          </Box>
        )}
        <Typography
          component="span"
          variant="caption"
          sx={{
            letterSpacing: '0.08em',
            color: error ? 'error.main' : 'text.secondary',
          }}
        >
          {t('workbench.status.sessionFiles')}
        </Typography>
      </Button>

      <SessionFilesMenu
        anchorEl={anchor}
        body={body}
        batchActive={batchActive}
        error={error}
        onOpen={openInEditor}
        onClose={() => setAnchor(null)}
      />
    </>
  )
}
