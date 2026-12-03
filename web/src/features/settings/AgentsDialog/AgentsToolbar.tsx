// The Agents card's toolbar: the verbs that act on the selected row, and the
// delete confirmation pair.
//
// **Four fixed-width slots**, not a flex row that grows: add and delete at the
// left, the confirmation pair's two at the right end — just left of the form.
// There is no `Save`: a form is written as it stops changing, so the only verbs
// left are the ones that cannot be guessed at. Every slot keeps its size whether
// or not it holds a button, so revealing a pair moves nothing and the toolbar
// never changes height: the delete verb is always in its slot (disabled with its
// reason, never hidden), and the pair arrives in slots whose size was already
// reserved.
//
// Each slot's one string is both its accessible name and its tooltip, read from
// the same verdict, so the two cannot drift and an inert slot always explains
// itself.

import { Box, IconButton } from '@mui/material'
import AddOutlinedIcon from '@mui/icons-material/AddOutlined'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined'

import type { AgentSlot } from '../../../shared/domain/agent-rules'

/** One verb of the toolbar, inside the slot whose size it never changes. */
function Slot({ children }: { children?: React.ReactNode }) {
  return (
    <Box
      data-testid="agents-slot"
      sx={{ flex: '0 0 36px', width: 36, height: 36, display: 'flex', alignItems: 'center' }}
    >
      {children}
    </Box>
  )
}

function VerbButton({
  slot,
  testid,
  icon,
  onClick,
}: {
  slot: AgentSlot
  testid: string
  icon: React.ReactNode
  onClick: () => void
}) {
  return (
    <IconButton
      data-testid={testid}
      size="small"
      disabled={slot.disabled}
      aria-label={slot.label}
      title={slot.label}
      onClick={onClick}
    >
      {icon}
    </IconButton>
  )
}

export function AgentsToolbar({
  addSlot,
  deleteSlot,
  confirmation,
  onAdd,
  onDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  addSlot: AgentSlot
  deleteSlot: AgentSlot
  confirmation: { rendered: boolean; cancel: AgentSlot | null; confirm: AgentSlot | null }
  onAdd: () => void
  onDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) {
  return (
    <Box
      data-testid="agents-toolbar"
      role="group"
      aria-label="Agent actions"
      sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
    >
      <Slot>
        <VerbButton
          slot={addSlot}
          testid="agents-add"
          icon={<AddOutlinedIcon fontSize="small" />}
          onClick={onAdd}
        />
      </Slot>
      <Slot>
        <VerbButton
          slot={deleteSlot}
          testid="agents-delete"
          icon={<DeleteOutlinedIcon fontSize="small" />}
          onClick={onDelete}
        />
      </Slot>
      {/* The only flexible item: it gives way, so a slot's width is never
          negotiated with anything and the pair's slots keep their place. */}
      <Box data-testid="agents-toolbar-space" sx={{ flex: 1, minWidth: 0 }} />
      {/* The confirmation pair: **not rendered at all** until a delete is being
          confirmed, so it is neither focusable nor announced before it means
          something. The two glyphs and their tooltips are the whole question and
          its two answers — no sentence, no agent label, no caption is added. */}
      <Slot>
        {confirmation.rendered && confirmation.cancel ? (
          <VerbButton
            slot={confirmation.cancel}
            testid="agents-cancel-delete"
            icon={<CloseOutlinedIcon fontSize="small" />}
            onClick={onCancelDelete}
          />
        ) : null}
      </Slot>
      <Slot>
        {confirmation.rendered && confirmation.confirm ? (
          <VerbButton
            slot={confirmation.confirm}
            testid="agents-confirm-delete"
            icon={<CheckOutlinedIcon fontSize="small" />}
            onClick={onConfirmDelete}
          />
        ) : null}
      </Slot>
    </Box>
  )
}
