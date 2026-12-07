// The Agents card's toolbar: the verbs that act on the selected row, and the
// delete confirmation.
//
// The confirmation sits **beside the Delete verb that asked** — the question naming
// the row, then its two answers — because two glyphs at the far end of a wide dialog
// are not found at first glance, and glyphs alone never say what they would destroy.
// At this column's width the question takes a **row of its own**, under the verbs: a
// sentence beside them would be cut. Nothing changes height and nothing moves,
// because the question's place is **reserved** whether or not it holds text — the
// delete verb is always in its slot (disabled with its reason, never hidden), and
// the pair arrives in slots whose size was already reserved.
//
// There is no `Save`: a form is written as it stops changing, so the only verbs left
// are the ones that cannot be guessed at. Each slot's one string is both its
// accessible name and its tooltip, read from the same verdict, so the two cannot
// drift and an inert slot always explains itself.

import { Box, IconButton, Typography } from '@mui/material'

import { useTranslation } from '../../../shared/i18n'

import AddOutlinedIcon from '@mui/icons-material/AddOutlined'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined'

import type { AgentSlot } from '../../../shared/domain/agent-rules'

/** What the toolbar answers a pending delete with: the question, and the pair that
 * answers it — **absent from the DOM**, not hidden, until there is something to
 * answer. */
type DeleteConfirmation = {
  rendered: boolean
  question: string
  cancel: AgentSlot | null
  confirm: AgentSlot | null
}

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
  destructive,
}: {
  slot: AgentSlot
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
  confirmation: DeleteConfirmation
  onAdd: () => void
  onDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) {
  const { t } = useTranslation()
  return (
    <Box
      data-testid="agents-toolbar"
      role="group"
      aria-label={t('agents.toolbarAria')}
      // Wrapped so the question can take the whole row under the verbs.
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}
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
          destructive
        />
      </Slot>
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
            destructive
          />
        ) : null}
      </Slot>
      {/* The question, on a row of its own so the whole sentence is read: the
          column is far too narrow for it beside the verbs. Its place is reserved
          whether or not it holds text, so filling it reflows nothing. */}
      <Typography
        data-testid="agents-delete-question"
        variant="body2"
        aria-live="polite"
        sx={{ flex: '1 1 100%', minWidth: 0, minHeight: 24 }}
      >
        {confirmation.question}
      </Typography>
    </Box>
  )
}
