// The Browse for folder dialog: one lazy level per view, a choice held as a full
// path, and the two verbs of the spec — **Apply** through the existing
// point-this-tab-at-a-folder flow, **Dismiss** changing nothing anywhere.
//
// The walk is `GET /api/workspace/browse` (task 2's fetcher): one request per
// folder the user asks for, never a tree. The server already prunes dot-folders
// and restricted-path children, so nothing under a restricted path can be
// offered, entered or selected — the browse step enforces it, not just Apply.
//
// The dialog is one fixed frame: the list keeps its height whatever a level
// holds, and the band — chosen path, the refusal line, the verbs — has its
// height reserved, so neither a refusal nor a longer answer ever resizes the box.
//
// Escape and the backdrop count as **Dismiss**: the dialog holds nothing worth
// asking on the way out.
//
// **Create folder** adds one nameable row to the level being shown; Enter on it
// asks the server to make the folder (a name another entry already holds is
// refused before the disk is touched), and the new folder becomes the chosen
// one. The row is per opening and dies with it — Dismiss never creates.
//
// The parent mounts it and owns the entry button's lock (the bar's busy rule);
// Apply is additionally inert while a move is in flight (`saving`), so it cannot
// be pressed twice.
//
// Each open mounts a fresh session: the parent re-keys the component on the open
// gesture, so the walk and the choice are per-opening state and need no reset.

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward'
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder'
import FolderIcon from '@mui/icons-material/Folder'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import { useTranslation } from '../../../shared/i18n'

import { createFolder, folderBrowseQuery } from '../../../shared/api/fs'
import { queryKeys } from '../../../shared/api/keys'
import { EndpointRefusal, describeTransportError } from '../../../shared/api/client'
import { setWorkspace, useWorkspaceStore } from '../../../store/workspace'

/** The server's own sentence, verbatim — the same words the bar already shows. */
function browseFailure(exc: unknown): string {
  const detail = (exc as { body?: { detail?: unknown } } | null)?.body?.detail
  if (typeof detail === 'string' && detail) return detail
  return String(exc)
}

export function BrowseFolderDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  // The starting point is the tab's current workspace; a new tab lands on the
  // installation directory, so that is its start.
  const workspace = useWorkspaceStore((s) => s.workspace)
  const installation = useWorkspaceStore((s) => s.installation)
  const saving = useWorkspaceStore((s) => s.saving)
  const moveVerdict = useWorkspaceStore((s) => s.lastMove)
  const { t } = useTranslation()

  // The walk is per opening: one session per mount, the tab's folder to start.
  const [folder, setFolder] = useState(() => workspace || installation)
  const [chosen, setChosen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [createSentence, setCreateSentence] = useState<string | null>(null)
  const queryClient = useQueryClient()

  const listing = useQuery({ ...folderBrowseQuery(folder), enabled: open && folder !== '' })
  const answer = listing.data
  const refusal = listing.error ? browseFailure(listing.error) : null

  // The sentence of the last Apply, read from the store so a refusal (422, the
  // pool's 429) shows in the dialog's own reserved line and never resizes it.
  const applySentence = moveVerdict && !moveVerdict.ok ? moveVerdict.sentence : null

  // Up is the folder above; the drive top answers itself as its parent, so the
  // button stops there and never at the starting folder.
  const parent = answer ? answer.parent : ''
  const canGoUp = !!answer && answer.parent !== answer.folder

  async function apply() {
    if (!chosen || saving) return
    useWorkspaceStore.setState({ lastMove: null })
    const body = await setWorkspace(chosen)
    if (body) onClose()
  }

  /** One nameable row joins the level; the button and the Create verb stay put. */
  function startCreate() {
    setCreating(true)
    setNewName('')
    setCreateSentence(null)
  }

  /** Enter on the row: create in the level being shown, and choose what landed.
   *
   * A name another entry of the level already holds is refused here, before the
   * request; the server refuses again (409) what it knows better. The new folder
   * becomes the chosen one, in the server's resolved spelling.
   */
  async function commitCreate() {
    const name = newName.trim()
    const taken = (answer?.folders ?? []).some(
      (entry) => entry.name.toLowerCase() === name.toLowerCase(),
    )
    if (!name || taken) {
      setCreateSentence(
        taken
          ? t('appbar.browseFolder.folderExists', { name })
          : t('appbar.browseFolder.folderNameEmpty'),
      )
      return
    }
    try {
      const body = await createFolder(folder, name)
      setChosen(body.folder)
      setCreating(false)
      setNewName('')
      setCreateSentence(null)
      void queryClient.invalidateQueries({ queryKey: queryKeys.folderBrowse(folder) })
    } catch (exc) {
      setCreateSentence(exc instanceof EndpointRefusal ? exc.message : describeTransportError(exc))
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby="browse-folder-title"
      data-testid="browse-folder-dialog"
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle id="browse-folder-title" data-testid="browse-folder-title">
        {t('appbar.browseFolder.title')}
      </DialogTitle>
      <DialogContent
        dividers
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <IconButton
            data-testid="browse-folder-up"
            size="small"
            disabled={!canGoUp}
            onClick={() => parent && setFolder(parent)}
            title={t('appbar.browseFolder.upTooltip')}
          >
            <ArrowUpwardIcon fontSize="small" />
          </IconButton>
          <Typography
            data-testid="browse-folder-current"
            variant="body2"
            title={folder}
            sx={{
              flex: 1,
              minWidth: 0,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {folder}
          </Typography>
        </Stack>

        {/* The frame's one flexible row: the level keeps its height, only the list
            scrolls inside itself. */}
        <Box
          sx={{
            height: 320,
            border: 1,
            borderColor: 'divider',
            borderRadius: 1,
            overflowY: 'auto',
          }}
        >
          {refusal ? (
            <Typography
              data-testid="browse-folder-error"
              role="alert"
              variant="body2"
              color="error"
              sx={{ p: 1.5 }}
            >
              {refusal}
            </Typography>
          ) : listing.isFetching && !answer ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
              {t('appbar.browseFolder.reading')}
            </Typography>
          ) : (
            <>
              <List dense disablePadding>
                {(answer?.folders ?? []).map((entry) => {
                  const selected = entry.path === chosen
                  return (
                    // One gesture, one effect: a row press chooses the folder, and a
                    // press on the chosen one walks into it. Standing somewhere is
                    // never a choice of its own.
                    <ListItemButton
                      key={entry.path}
                      data-testid={`browse-folder-entry-${entry.name}`}
                      selected={selected}
                      onClick={() => {
                        setChosen(entry.path)
                        if (entry.children && selected) setFolder(entry.path)
                      }}
                    >
                      {selected ? (
                        <FolderOpenIcon fontSize="small" sx={{ mr: 1 }} />
                      ) : (
                        <FolderIcon fontSize="small" sx={{ mr: 1 }} />
                      )}
                      <ListItemText
                        primary={<span title={entry.path}>{entry.name}</span>}
                        slotProps={{ primary: { noWrap: true } }}
                      />
                    </ListItemButton>
                  )
                })}
                {/* The ready-to-modify row: one name, created at Enter. It sits in
                    the list wherever the level stands, and only while creating. */}
                {creating && (
                  <ListItemButton
                    component="div"
                    selected
                    data-testid="browse-folder-new-entry"
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void commitCreate()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        setCreating(false)
                        setCreateSentence(null)
                      }
                    }}
                  >
                    <CreateNewFolderIcon fontSize="small" sx={{ mr: 1 }} />
                    <TextField
                      autoFocus
                      size="small"
                      fullWidth
                      placeholder={t('appbar.browseFolder.newFolderPlaceholder')}
                      slotProps={{
                        input: {
                          'aria-label': t('appbar.browseFolder.newFolderPlaceholder'),
                          'data-testid': 'browse-folder-new-name',
                        },
                      }}
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                    />
                  </ListItemButton>
                )}
              </List>
              {(answer?.folders ?? []).length === 0 && !creating && (
                <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
                  {t('appbar.browseFolder.empty')}
                </Typography>
              )}
            </>
          )}
        </Box>

        {/* The dialog's one band, height reserved: the chosen folder as a full path
            (selecting a row is choosing it — walking into one is not), the refusal
            line, and the two verbs. */}
        <Stack spacing={0.5}>
          <Typography
            data-testid="browse-folder-chosen"
            variant="body2"
            title={chosen ?? undefined}
            sx={{
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {chosen ?? t('appbar.browseFolder.nothingChosen')}
          </Typography>
          <Typography
            data-testid="browse-folder-message"
            role="alert"
            variant="body2"
            color="error"
            title={applySentence ?? createSentence ?? undefined}
            sx={{
              minHeight: '1.4em',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {applySentence ?? createSentence ?? ''}
          </Typography>
        </Stack>

        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
          <Button
            data-testid="browse-folder-create"
            color="inherit"
            disabled={!answer || creating}
            onClick={startCreate}
          >
            {t('appbar.browseFolder.create')}
          </Button>
          <Button data-testid="browse-folder-dismiss" color="inherit" onClick={onClose}>
            {t('appbar.browseFolder.dismiss')}
          </Button>
          <Button
            data-testid="browse-folder-apply"
            variant="contained"
            disabled={!chosen || saving}
            onClick={() => void apply()}
          >
            {saving ? t('appbar.browseFolder.applyPending') : t('appbar.browseFolder.apply')}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  )
}
