// The composer's entry point to batch mode, in three states resolved for the tab's
// workspace: a lot running there **in background** shows the server's progress and
// opens the status dialog; otherwise this tab's own foreground lot behaves as it
// always has; otherwise the button is the lot form's door.
//
// It belongs to this tab only, so it sits in the composer row rather than in the
// app bar, and the form's door is live only while the composer is fully idle — a
// lot always starts on an empty thread, so offering the form mid-reply would only
// produce a refusal. The control stays rendered and inert with the reason in its
// title, which is how every other verb in this row says the same thing. The
// background state is the one exception: it is always clickable, because watching a
// server-side lot locks nothing in this tab.

import { IconButton } from '@mui/material'
import PlaylistAddCheckOutlinedIcon from '@mui/icons-material/PlaylistAddCheckOutlined'
import SettingsPowerOutlinedIcon from '@mui/icons-material/SettingsPowerOutlined'

import { useTranslation } from '../../../shared/i18n'
import { useBackgroundStore } from '../../../store/background'
import { useBatchStore } from '../../../store/batch'
import { useWorkspaceStore } from '../../../store/workspace'

export function BatchModeButton({ disabled, reason }: { disabled: boolean; reason: string }) {
  const { t } = useTranslation()
  const openDialog = useBatchStore((state) => state.openDialog)
  const workspace = useWorkspaceStore((state) => state.workspace)
  // The view is one workspace's: an answer that belongs to another is not this
  // button's, so a tab that just moved reads the idle state until its read lands.
  const lot = useBackgroundStore((state) =>
    state.progressWorkspace === workspace ? state.progress : null,
  )

  // A background lot only ever watches: it locks nothing in this tab, so the button
  // stays clickable however the composer sits.
  if (lot) {
    return (
      <IconButton
        data-testid="composer-batch"
        size="small"
        aria-label={t('workbench.batch.mode')}
        title={t('workbench.batch.backgroundTitle', {
          current: lot.currentTaskPosition ?? '—',
          total: lot.taskTotal,
        })}
        onClick={() => useBackgroundStore.getState().openStatusDialog(workspace)}
      >
        <SettingsPowerOutlinedIcon fontSize="small" />
      </IconButton>
    )
  }

  return (
    <IconButton
      data-testid="composer-batch"
      size="small"
      disabled={disabled}
      aria-label={t('workbench.batch.mode')}
      title={disabled ? reason : t('workbench.batch.mode')}
      onClick={openDialog}
    >
      <PlaylistAddCheckOutlinedIcon fontSize="small" />
    </IconButton>
  )
}
