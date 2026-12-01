// The composer's entry point to the lot form.
//
// It belongs to this tab only, so it sits in the composer row rather than in the
// app bar, and it is live only while the composer is fully idle — a lot always
// starts on an empty thread, so offering the form mid-reply would only produce a
// refusal. The control stays rendered and inert with the reason in its title,
// which is how every other verb in this row says the same thing.

import { IconButton } from '@mui/material'
import PlaylistAddCheckOutlinedIcon from '@mui/icons-material/PlaylistAddCheckOutlined'

import { useBatchStore } from '../../../store/batch'

export function BatchModeButton({ disabled, reason }: { disabled: boolean; reason: string }) {
  const openDialog = useBatchStore((state) => state.openDialog)
  return (
    <IconButton
      data-testid="composer-batch"
      size="small"
      disabled={disabled}
      aria-label="Batch mode"
      title={disabled ? reason : 'Batch mode'}
      onClick={openDialog}
    >
      <PlaylistAddCheckOutlinedIcon fontSize="small" />
    </IconButton>
  )
}
