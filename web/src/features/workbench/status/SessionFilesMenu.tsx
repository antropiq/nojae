// The floating panel of the session's file list: the created and the modified files
// of this working location, one line each.
//
// It is a `Menu` anchored under its own control, so it opens at the right-hand end
// of the status bar and Material clamps it to the viewport. Its rows come from the
// one answer the control's count comes from (`store/session-files`), never from a
// second read.
//
// **The room is reserved, not measured.** The list box is ten rows high whatever the
// list holds: the panel is drawn at one size when it opens and a growing list
// cannot resize it — past ten rows the list scrolls inside that box, which is the
// only scrollable thing here.
//
// A working location that is not a repository, and a read that never answered, each
// say so in one line: the panel must never read as "the session touched nothing"
// when the app simply could not ask.

import type { ReactNode } from 'react'

import { Box, Divider, Menu, Typography } from '@mui/material'

import type { FsSessionFilesPayload } from '../../../shared/api/schema/fs'
import { SESSION_FILES_TRUNCATED_NOTE } from '../../../store/session-files'
import {
  SESSION_FILE_BULLET_LABELS,
  SESSION_FILE_BULLET_ROLES,
  SESSION_FILE_BULLET_SIZE,
  SESSION_FILE_ROW_HEIGHT,
  SESSION_FILE_VISIBLE_ROWS,
} from './session-files-list'

export function SessionFilesMenu({
  anchorEl,
  body,
  error,
  onClose,
}: {
  anchorEl: HTMLElement | null
  body: FsSessionFilesPayload | undefined
  error: string | null
  onClose: () => void
}) {
  const newFiles = body?.new ?? []
  const modified = body?.modified ?? []

  return (
    <Menu
      open={anchorEl !== null}
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { elevation: 8, 'data-testid': 'session-files-panel' } }}
    >
      <Box sx={{ px: 1.5, py: 0.75 }}>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          session files
        </Typography>
      </Box>
      <Divider />
      <Box
        sx={{
          height: SESSION_FILE_VISIBLE_ROWS * SESSION_FILE_ROW_HEIGHT,
          overflowY: 'auto',
          py: 0.5,
        }}
      >
        {error ? (
          <Typography variant="caption" color="error" role="alert" sx={{ px: 1.5 }}>
            {error}
          </Typography>
        ) : null}
        {!error && !body?.repo ? <Line>this working location is not a git repository</Line> : null}
        {!error && body?.repo && !newFiles.length && !modified.length ? (
          <Line>nothing changed</Line>
        ) : null}
        {newFiles.map((entry) => (
          <SessionFileRow key={`new-${entry.path}`} path={entry.path} isNew />
        ))}
        {modified.map((entry) => (
          <SessionFileRow key={`mod-${entry.path}`} path={entry.path} isNew={false} />
        ))}
        {body?.truncated ? <Line>{SESSION_FILES_TRUNCATED_NOTE}</Line> : null}
      </Box>
    </Menu>
  )
}

/** One line the answer has to say about itself, rather than a file. */
function Line({ children }: { children: ReactNode }) {
  return (
    <Typography variant="caption" sx={{ px: 1.5, display: 'block' }} color="text.secondary">
      {children}
    </Typography>
  )
}

/** One changed file: the bullet, and the workspace-relative path. */
function SessionFileRow({ path, isNew }: { path: string; isNew: boolean }) {
  const label = isNew ? SESSION_FILE_BULLET_LABELS.isNew : SESSION_FILE_BULLET_LABELS.isModified
  return (
    <Box
      data-testid="session-file-row"
      data-bullet={isNew ? 'new' : 'modified'}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        px: 1.5,
        minHeight: SESSION_FILE_ROW_HEIGHT,
      }}
    >
      <Box
        component="span"
        role="img"
        aria-label={label}
        title={label}
        sx={{
          flex: '0 0 auto',
          width: SESSION_FILE_BULLET_SIZE,
          height: SESSION_FILE_BULLET_SIZE,
          borderRadius: '50%',
          bgcolor: isNew ? SESSION_FILE_BULLET_ROLES.isNew : SESSION_FILE_BULLET_ROLES.isModified,
        }}
      />
      <Typography
        variant="body2"
        component="span"
        title={path}
        sx={{ fontFamily: 'mono.fontFamily', overflowWrap: 'anywhere' }}
      >
        {path}
      </Typography>
    </Box>
  )
}
