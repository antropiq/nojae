// The Servers section's tree and toolbar: the store's servers down the left, each
// expandable to its own models, and the verbs that act on the visible page.
//
// The rows are the cache entry, so a read that **fails** changes nothing: the tree
// keeps the rows that were already there, and the band says what the server said. A
// read that is merely in flight says so too, and keeps the rows — the verbs are inert
// while the tree is being replaced, which is a different fact from "there is nothing
// here".
//
// The toolbar carries **two verbs, the delete confirmation, and a spacer**. There is
// no `Save`: a form is written as it stops changing, so the only verbs left are the
// ones that cannot be guessed at. The confirmation sits **beside the Delete verb that
// asked** — question first, then its two answers — because two glyphs at the far end
// of a wide dialog are not found at first glance. Its row is the **same height with
// or without** the confirmation, so asking moves nothing. The verbs are scoped to the
// page that is visible, which is why no label spells its scope.

import { useEffect, useRef } from 'react'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import AddOutlinedIcon from '@mui/icons-material/AddOutlined'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import ChevronRightOutlinedIcon from '@mui/icons-material/ChevronRightOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'

import { useTranslation } from '../../../shared/i18n'

import { theme } from '../../../app/theme'
import { roleColor } from '../../../app/theme/roles'
import type { ConnectionServer } from '../../../shared/api/schema/config'
import { useSettingsStore } from '../../../store/settings'
import type { Slot } from '../../../shared/domain/connection-rules'

/** The disclosure arrow's focus ring.
 *
 * The arrow is a bare glyph on the dialog's own surface, and Material's ring —
 * two pixels of the primary colour, two pixels out — reads there as a stray
 * border around the icon. What is negotiable is the ring's **colour**, and only
 * that: the outline stays, with its width and its offset, and becomes the surface
 * it sits on. Deleting it would take the focus affordance with it, so this
 * retargets the colour and nothing else, and it does so for this control alone —
 * a rule on the theme or on the page would silence every ring in the app. */
const DISCLOSURE_RING = {
  '&.Mui-focusVisible': { outlineColor: roleColor(theme, 'surface') },
} as const

/** One verb of the toolbar. The slot's one string is the icon's accessible name —
 * the verb when the control is live, the reason when it is not. */
function VerbButton({
  slot,
  testid,
  icon,
  onClick,
  destructive,
}: {
  slot: Slot
  testid: string
  icon: React.ReactNode
  onClick: () => void
  /** The verb that destroys, told apart by its colour from the verbs beside it. */
  destructive?: boolean
}) {
  return (
    <IconButton
      data-testid={testid}
      size="small"
      disabled={slot.disabled}
      aria-label={slot.label}
      title={slot.label}
      onClick={onClick}
      color={destructive ? 'error' : undefined}
    >
      {icon}
    </IconButton>
  )
}

/** The toolbar's two verbs, the delete confirmation beside them, and the spacer that
 * keeps everything to the left. */
export function ConnectionToolbar({
  addSlot,
  deleteSlot,
  confirmation,
  onAdd,
  onDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  addSlot: Slot
  deleteSlot: Slot
  confirmation: { rendered: boolean; question: string; cancel: Slot | null; confirm: Slot | null }
  onAdd: () => void
  onDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) {
  const { t } = useTranslation()
  return (
    <Stack
      direction="row"
      spacing={0.5}
      role="group"
      aria-label={t('settings.servers.toolbarAria')}
      sx={{ alignItems: 'center', minHeight: 34, mb: 1 }}
    >
      <VerbButton
        slot={addSlot}
        testid="servers-add"
        icon={<AddOutlinedIcon fontSize="small" />}
        onClick={onAdd}
      />
      <VerbButton
        slot={deleteSlot}
        testid="servers-delete"
        icon={<DeleteOutlinedIcon fontSize="small" />}
        onClick={onDelete}
      />
      {/* The question, then the two answers, right after the verb that asked. The
          question's place is **reserved** — the same box whether or not it holds text
          — so the pair's arrival moves nothing and the toolbar never changes height.
          What the delete takes with it stays in the band: that copy is too long for a
          toolbar. */}
      <Typography
        data-testid="servers-delete-question"
        variant="body2"
        component="span"
        aria-live="polite"
        noWrap
        sx={{ ml: 0.5, mr: 0.5, maxWidth: 260 }}
      >
        {confirmation.question}
      </Typography>
      {confirmation.rendered && confirmation.cancel ? (
        <VerbButton
          slot={confirmation.cancel}
          testid="servers-cancel-delete"
          icon={<CloseOutlinedIcon fontSize="small" />}
          onClick={onCancelDelete}
        />
      ) : null}
      {confirmation.rendered && confirmation.confirm ? (
        <VerbButton
          slot={confirmation.confirm}
          testid="servers-confirm-delete"
          destructive
          icon={<CheckOutlinedIcon fontSize="small" />}
          onClick={onConfirmDelete}
        />
      ) : null}
      <Box sx={{ flex: 1 }} />
    </Stack>
  )
}

/** The tree: one row per server, its models under it when it is expanded. */
export function ConnectionTree({
  servers,
  loading,
  onSelectServer,
  onSelectModel,
}: {
  servers: readonly ConnectionServer[]
  /** A read is replacing the tree. The rows below it are the store's either way. */
  loading: boolean
  /** Selecting a row **replaces a form**, so the gesture writes what it is about to
   * drop first. The handler that flushes is the section's, not this component's. */
  onSelectServer: (id: number) => void
  onSelectModel: (id: number) => void
}) {
  const { t } = useTranslation()
  const expanded = useSettingsStore((state) => state.expandedServers)
  const selectedServerId = useSettingsStore((state) => state.selectedServerId)
  const selectedModelId = useSettingsStore((state) => state.selectedModelId)
  const toggleServerExpanded = useSettingsStore((state) => state.toggleServerExpanded)

  return (
    <Box
      component="ul"
      data-testid="connection-tree"
      aria-label={t('settings.servers.treeAria')}
      sx={{
        listStyle: 'none',
        m: 0,
        p: 0.5,
        // A **quarter of the width, the whole height of the row** — the three quarters
        // left are the contextual form's. Opening a server's model list adds rows inside
        // this box, and the dialog's frame is the same size before and after: what does
        // not fit scrolls here, and nowhere else.
        flex: '0 0 25%',
        minHeight: 0,
        overflowY: 'auto',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
      }}
    >
      {loading ? (
        <Box component="li" data-testid="connection-tree-caption" sx={{ p: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('settings.servers.loading')}
          </Typography>
        </Box>
      ) : null}
      {!loading && servers.length === 0 ? (
        <Box component="li" data-testid="connection-tree-caption" sx={{ p: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {t('settings.servers.empty')}
          </Typography>
        </Box>
      ) : null}
      {servers.map((server) => {
        const open = expanded.includes(server.id)
        return (
          <Box component="li" key={server.id} data-testid="tree-server" sx={{ display: 'block' }}>
            <Stack direction="row" sx={{ alignItems: 'center' }}>
              <IconButton
                size="small"
                data-testid="tree-server-disclosure"
                aria-expanded={open}
                aria-label={
                  server.models.length
                    ? t('settings.servers.disclosureWithModels')
                    : t('settings.servers.disclosureNoModels')
                }
                title={
                  server.models.length
                    ? t('settings.servers.disclosureWithModels')
                    : t('settings.servers.disclosureNoModels')
                }
                sx={DISCLOSURE_RING}
                onClick={() => toggleServerExpanded(server.id)}
              >
                {open ? (
                  <ExpandMoreOutlinedIcon fontSize="small" />
                ) : (
                  <ChevronRightOutlinedIcon fontSize="small" />
                )}
              </IconButton>
              <RowButton
                testid="tree-server-name"
                selected={selectedServerId === server.id && selectedModelId === null}
                onClick={() => onSelectServer(server.id)}
              >
                {server.name} <span data-testid="tree-server-count">[{server.models.length}]</span>
              </RowButton>
            </Stack>
            {open ? (
              <Box
                component="ul"
                data-testid="tree-server-models"
                sx={{ listStyle: 'none', m: 0, pl: 3, display: 'block' }}
              >
                {server.models.map((model) => (
                  <Box component="li" key={model.id} sx={{ display: 'block' }}>
                    <ModelRowButton
                      modelId={model.id}
                      selected={selectedModelId === model.id}
                      onSelect={onSelectModel}
                    >
                      {model.name}
                    </ModelRowButton>
                  </Box>
                ))}
              </Box>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}

/** A row of the tree. Selecting a row is the gesture, and the selection is what the
 * detail column answers to, so the row is a button and its name is the row's text. */
function RowButton({
  selected,
  onClick,
  testid,
  children,
  buttonRef,
}: {
  selected: boolean
  onClick: () => void
  testid: string
  children: React.ReactNode
  buttonRef?: React.Ref<HTMLButtonElement>
}) {
  return (
    <Box
      ref={buttonRef}
      component="button"
      type="button"
      data-testid={testid}
      aria-current={selected ? 'true' : undefined}
      onClick={onClick}
      sx={{
        display: 'block',
        width: '100%',
        textAlign: 'left',
        border: 0,
        borderRadius: 1,
        px: 1,
        py: 0.5,
        cursor: 'pointer',
        bgcolor: selected ? 'action.selected' : 'transparent',
        color: 'text.primary',
        font: 'inherit',
        '&:hover': { bgcolor: selected ? 'action.selected' : 'action.hover' },
      }}
    >
      {children}
    </Box>
  )
}

/** A model row. A model added from the listing asks for its row to take the focus:
 * the name is already in the field, so focusing the row is what makes the tree's
 * keyboard position coherent and lets Tab walk into the form from there. */
function ModelRowButton({
  modelId,
  selected,
  onSelect,
  children,
}: {
  modelId: number
  selected: boolean
  onSelect: (id: number) => void
  children: React.ReactNode
}) {
  const wanted = useSettingsStore((state) => state.focusTreeRowId === modelId)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!wanted) return
    ref.current?.focus()
    useSettingsStore.setState({ focusTreeRowId: null })
  }, [wanted])
  return (
    <RowButton
      buttonRef={ref}
      testid="tree-model-name"
      selected={selected}
      onClick={() => onSelect(modelId)}
    >
      {children}
    </RowButton>
  )
}
