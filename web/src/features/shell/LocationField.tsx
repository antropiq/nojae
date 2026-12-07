// The working location: a read-only label plus the one control that opens the
// Browse dialog — the app's only way to change the folder.
//
// The label belongs to **this tab alone**: it shows `workspace`, the canonical
// text the server answered and what every request of this tab is built from. A
// second tab on the same address keeps its own folder.
//
// This tab must not have its root moved out from under a running session: a reply
// streaming **here** owns the tools and the lot of this folder, so the button is
// inert while a turn is in flight, a lot is running, or the boot read is in
// flight. There is deliberately no cross-tab channel for that: each browser tab
// is its own JS context, so a reply streaming in another tab lives in that tab's
// state and cannot reach this one.
//
// A move happens inside the dialog (Apply) and goes through the same workspace
// read the typed Set once did; it re-reads nothing else. The model connection,
// the agent list and the prompt helpers are rows of the install's settings store,
// so moving a tab invalidates none of them — and the tree re-roots through its
// own query key, which names the folder.

import { useState } from 'react'
import { Box, IconButton, Tooltip, Typography } from '@mui/material'
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined'
import { useTranslation } from '../../shared/i18n'

import { locationNote, useWorkspaceStore } from '../../store/workspace'
import { BrowseFolderDialog } from './BrowseFolderDialog/BrowseFolderDialog'

export function LocationField({ locked }: { locked: boolean }) {
  const { t } = useTranslation()
  // The one sentence the control's tooltip and accessible name share.
  const tooltip = t('appbar.location.tooltip')
  const workspace = useWorkspaceStore((s) => s.workspace)
  const loading = useWorkspaceStore((s) => s.loading)
  const error = useWorkspaceStore((s) => s.error)
  const poolRefusal = useWorkspaceStore((s) => s.poolRefusal)
  const policyNote = useWorkspaceStore((s) => s.policyNote)
  const [open, setOpen] = useState(false)

  // One line, whichever answer wins: the boot read's refusal (the server's 422),
  // the pool's ceiling 429, or the policy seed that could not land. A refused
  // Apply says its sentence in the dialog, not here. The store decides which one
  // and whether it is an alert or a status; this component only decides the colour.
  const note = locationNote({ error, poolRefusal, policyNote })

  // The button is inert for the whole time the tab cannot afford a move: boot, a
  // running turn or lot, or a move already in flight (the dialog reads the same
  // in-flight flag for its own Apply).
  const disabled = locked || loading

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        {/* Like the other bar controls: an icon with no label, the tooltip
            carrying the sentence. It sits just before the workspace label. */}
        <Tooltip title={locked ? t('appbar.location.lockedTooltip') : tooltip}>
          <span>
            <IconButton
              data-testid="appbar-location-set"
              size="small"
              disabled={disabled}
              aria-label={tooltip}
              onClick={() => setOpen(true)}
            >
              <FolderOpenOutlinedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Box
          component="span"
          data-testid="appbar-location-field"
          role="status"
          aria-label={t('appbar.location.ariaLabel')}
          title={workspace}
          sx={{
            width: 340,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          {/* The path is the thing being read: it truncates at the end, and the
              title carries all of it. */}
          <Box
            component="span"
            sx={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              typography: 'body2',
            }}
          >
            {workspace}
          </Box>
        </Box>
      </Box>

      {/* The control arrives with the dialog it opens. A fresh mount per opening
          re-seeds the walk from the tab's current folder. */}
      {open && <BrowseFolderDialog open onClose={() => setOpen(false)} />}

      {note && (
        <Typography
          data-testid="appbar-location-note"
          role={note.role}
          variant="body2"
          title={note.text}
          sx={{
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            color: noteColor(note.tone),
          }}
        >
          {note.text}
        </Typography>
      )}
    </Box>
  )
}

// Presentation only, and colour reached through a role.
function noteColor(tone: 'error' | 'warn'): string {
  if (tone === 'error') return 'error.main'
  return 'warning.main'
}
