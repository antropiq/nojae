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
// only scrollable thing here. What a row means adds nothing to that height.
//
// A row the destination rule calls openable is a **control**: link-shaped, focusable,
// operable by Enter and by Space, with the arrow keys moving between rows. A row it
// does not call openable — a deleted file, a kind this build does not know, or any
// row at all while a lot runs — is plainly not one: not focusable, no action, and
// its reason on the row as a hint, shown rather than hidden.
//
// A working location that is not a repository, and a read that never answered, each
// say so in one line: the panel must never read as "the session touched nothing"
// when the app simply could not ask.

import type { ReactNode } from 'react'

import { Box, Divider, Link, Menu, MenuItem, Typography } from '@mui/material'

import { i18n } from '../../../shared/i18n'
import type { FsSessionFilesPayload } from '../../../shared/api/schema/fs'
import { useTranslation } from '../../../shared/i18n'
import { sessionFilesTruncatedNote } from '../../../store/session-files'
import type { SessionFileDestination } from './session-file-destination'
import {
  sessionFileRows,
  SESSION_FILE_BULLET_ROLES,
  SESSION_FILE_BULLET_SIZE,
  SESSION_FILE_LOT_HINT,
  SESSION_FILE_ROW_HEIGHT,
  SESSION_FILE_VISIBLE_ROWS,
  type SessionFileRowLine,
} from './session-files-list'

export function SessionFilesMenu({
  anchorEl,
  body,
  batchActive = false,
  error,
  onOpen,
  onClose,
}: {
  anchorEl: HTMLElement | null
  body: FsSessionFilesPayload | undefined
  /** A running lot puts every row out of reach, exactly as it puts the Editor tab. */
  batchActive?: boolean
  error: string | null
  /** One row was asked for: the file, or its diff. The panel shuts with the click. */
  onOpen: (destination: SessionFileDestination, path: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const newFiles = body?.new ?? []
  const modified = body?.modified ?? []
  const rows = sessionFileRows(body)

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
          {t('workbench.status.sessionFiles')}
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
        {!error && !body?.repo ? <Line>{t('workbench.status.notARepository')}</Line> : null}
        {!error && body?.repo && !newFiles.length && !modified.length ? (
          <Line>{t('workbench.status.nothingChanged')}</Line>
        ) : null}
        {rows.map((line) => (
          <SessionFileRow
            key={`${line.group}-${line.path}`}
            line={line}
            disabled={batchActive}
            onActivate={(destination) => {
              onOpen(destination, line.path)
              onClose()
            }}
          />
        ))}
        {body?.truncated ? <Line>{sessionFilesTruncatedNote()}</Line> : null}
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

/** One changed file: the bullet, and the workspace-relative path.
 *
 * The row is a link only when the rule gives it a destination and no lot runs; any
 * other way it is a line that is not a control, and its hint is on the line itself
 * rather than in a hover a keyboard never reaches. */
function SessionFileRow({
  line,
  disabled,
  onActivate,
}: {
  line: SessionFileRowLine
  disabled: boolean
  onActivate: (destination: SessionFileDestination) => void
}) {
  const isNew = line.group === 'new'
  const hint = disabled ? i18n.t(SESSION_FILE_LOT_HINT) : line.hint
  const openable = !disabled && line.destination !== null
  // A deleted row is named: the parenthetical follows the path, in the hint and in
  // the name a screen reader gets, so the amber is never read as an invitation.
  const suffix = line.note ? ` ${line.note}` : ''
  const name = `${line.path}${suffix} — ${line.bullet}`
  const tip = `${line.path}${suffix}\n${line.bullet}`
  const text = hint
    ? i18n.t('workbench.status.rowPathHint', { path: line.path, hint })
    : `${line.path}${suffix}`
  const tipText = hint ? i18n.t('workbench.status.rowPathHint', { path: line.path, hint }) : tip

  return (
    <Box
      data-testid="session-file-row"
      data-bullet={line.group}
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
        aria-label={line.bullet}
        title={line.bullet}
        sx={{
          flex: '0 0 auto',
          width: SESSION_FILE_BULLET_SIZE,
          height: SESSION_FILE_BULLET_SIZE,
          borderRadius: '50%',
          bgcolor: isNew ? SESSION_FILE_BULLET_ROLES.isNew : SESSION_FILE_BULLET_ROLES.isModified,
        }}
      />
      {openable && line.destination !== null ? (
        <MenuItem
          // A menu item rather than a link to an address: the panel is a list of
          // things to ask for, and Enter or Space does what a click does.
          data-testid="session-file-row-link"
          // Colour is never the only signal: the name says which file the row is and
          // what its bullet means.
          aria-label={name}
          title={tip}
          onClick={() => onActivate(line.destination!)}
          disableGutters
          // The row keeps its own height: the panel's room is ten of them.
          sx={{ minHeight: SESSION_FILE_ROW_HEIGHT, p: 0 }}
        >
          {/* The accent and the underline a link reads as, on a row that is not one. */}
          <Link
            component="span"
            variant="body2"
            underline="always"
            sx={{ fontFamily: 'mono.fontFamily' }}
          >
            {line.path}
          </Link>
        </MenuItem>
      ) : (
        <Typography
          variant="body2"
          component="span"
          color={hint ? 'text.disabled' : 'text.primary'}
          title={tipText}
          sx={{ fontFamily: 'mono.fontFamily', px: 1, overflowWrap: 'anywhere' }}
        >
          {text}
        </Typography>
      )}
    </Box>
  )
}
