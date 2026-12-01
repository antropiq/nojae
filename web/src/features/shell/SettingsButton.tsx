// The bar's control that opens the Settings dialog.
//
// It is inert while the model is replying, while a lot runs, and while the boot read
// has not answered: the dialog's hub sections read *this folder's* declaration, so
// opening before the boot read would name no folder and be refused. The refusal is
// the button's own reason, and the store's `openDialog` is the only way in.
//
// The settings control arrives with the dialog it opens: a button that opens nothing
// is a control a spec would then assert on for the wrong reason.

import { IconButton } from '@mui/material'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'

import { useSettingsStore } from '../../store/settings'
import { useWorkspaceStore } from '../../store/workspace'

/** Why the control is inert, in the one sentence the tooltip and the accessible name
 * share. */
export const SETTINGS_IDLE_REASON = 'Available when idle'

export function SettingsButton({ busy }: { busy: boolean }) {
  const openDialog = useSettingsStore((state) => state.openDialog)
  const booted = useWorkspaceStore((state) => state.booted)
  const locked = busy || !booted
  return (
    <IconButton
      data-testid="appbar-settings"
      size="small"
      disabled={locked}
      aria-label={locked ? `Settings (${SETTINGS_IDLE_REASON.toLowerCase()})` : 'Open settings'}
      title={locked ? SETTINGS_IDLE_REASON : 'Settings'}
      onClick={openDialog}
    >
      <SettingsOutlinedIcon fontSize="small" />
    </IconButton>
  )
}
