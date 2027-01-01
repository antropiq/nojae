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
import { useTranslation } from '../../shared/i18n'

import { useSettingsStore } from '../../store/settings'
import { useWorkspaceStore } from '../../store/workspace'

export function SettingsButton({ busy }: { busy: boolean }) {
  const { t } = useTranslation()
  const openDialog = useSettingsStore((state) => state.openDialog)
  const booted = useWorkspaceStore((state) => state.booted)
  const locked = busy || !booted
  // One reason sentence the tooltip and the accessible name share; the name
  // carries it lowercased, the way the bar always has.
  const idleReason = t('appbar.settings.idleReason')
  return (
    <IconButton
      data-testid="appbar-settings"
      size="small"
      disabled={locked}
      aria-label={
        locked
          ? t('appbar.settings.lockedLabel', { reason: idleReason.toLowerCase() })
          : t('appbar.settings.open')
      }
      title={locked ? idleReason : t('appbar.settings.title')}
      onClick={openDialog}
    >
      <SettingsOutlinedIcon fontSize="small" />
    </IconButton>
  )
}
