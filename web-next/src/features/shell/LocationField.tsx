// The working location, edited in place.
//
// The field belongs to **this tab alone**: `field` is what the user has typed and
// `workspace` is what the server applied (its realpath) and what every request of
// this tab is built from, so Set reads the same difference the field is about — a
// canonicalised path never leaves the button spuriously enabled. A second tab on
// the same address keeps its own folder.
//
// One gesture, two entries: the button and Enter in the field. The lock is
// re-checked in `apply` rather than left to the disabled button, because a key
// reaches the request without ever meeting the button.
//
// This tab must not have its root moved out from under a running session: a reply
// streaming **here** owns the tools and the lot of this folder, so the field is
// locked while a turn is in flight or a lot is running. There is deliberately no
// cross-tab channel for that: each browser tab is its own JS context, so a reply
// streaming in another tab lives in that tab's state and cannot reach this one.
//
// A move asks the workspace read about what was typed and adopts the server's
// canonical answer; it re-reads nothing else. The model connection, the agent
// list and the prompt helpers are rows of the install's settings store, so
// moving a tab invalidates none of them — and the tree re-roots through its own
// query key, which names the folder.

import { Box, Button, InputAdornment, TextField, Typography } from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import ReplayOutlinedIcon from '@mui/icons-material/ReplayOutlined'

import { locationNote, setWorkspace, useWorkspaceStore } from '../../store/workspace'

export function LocationField({ locked }: { locked: boolean }) {
  const field = useWorkspaceStore((s) => s.field)
  const workspace = useWorkspaceStore((s) => s.workspace)
  const loading = useWorkspaceStore((s) => s.loading)
  const saving = useWorkspaceStore((s) => s.saving)
  const setField = useWorkspaceStore((s) => s.setField)
  const error = useWorkspaceStore((s) => s.error)
  const poolRefusal = useWorkspaceStore((s) => s.poolRefusal)
  const policyNote = useWorkspaceStore((s) => s.policyNote)
  const toolsRestarting = useWorkspaceStore((s) => s.toolsRestarting)

  const changed = (field || '').trim() !== workspace
  // One line, whichever answer wins: a refusal (the server's 422 or the pool's
  // ceiling 429), the policy seed that could not land, or the restarting status.
  // The store decides which one and whether it is an alert or a status; this
  // component only decides the colour.
  const note = locationNote({ error, poolRefusal, policyNote, toolsRestarting })

  async function apply() {
    if (locked) return
    await setWorkspace()
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
      <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
        <TextField
          value={field}
          onChange={(event) => setField(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void apply()
            }
          }}
          disabled={loading}
          size="small"
          slotProps={{
            htmlInput: {
              'data-testid': 'appbar-location-field',
              // A path, not prose: no spell-check squiggle over a folder name.
              // The name is spelled out because the control's visible content is
              // a path, which is no label at all.
              spellCheck: false,
              'aria-label': 'Working location',
            },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <FolderOutlinedIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          // The path is the thing being read: it truncates at the end, and the
          // title carries all of it.
          title={workspace}
          sx={{ width: 340, '& input': { textOverflow: 'ellipsis' } }}
        />
        <Button
          data-testid="appbar-location-set"
          variant="contained"
          size="small"
          disabled={!changed || saving || locked}
          startIcon={saving ? <ReplayOutlinedIcon /> : <CheckOutlinedIcon />}
          title={
            locked
              ? 'Unavailable while a session is running'
              : 'Point the MCP and LSP tools, the Editor and the terminal at this folder'
          }
          onClick={() => void apply()}
        >
          {saving ? 'Reloading…' : 'Set'}
        </Button>
      </Box>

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
function noteColor(tone: 'error' | 'warn' | 'status'): string {
  if (tone === 'error') return 'error.main'
  if (tone === 'warn') return 'warning.main'
  return 'text.secondary'
}
