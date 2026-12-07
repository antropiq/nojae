// Speaker on / speaker muted: the audible twin of the tab glyph, switchable from
// the same bar. The click only arms or disarms the chime: the clip is heard when
// a session ends, never when the switch itself is pressed.
//
// The switch and the clip belong to `shared/hooks/use-session-sound.ts`, which is
// the one owner of both: several components reading the toggle must not ring
// several clips on one edge.

import { IconButton } from '@mui/material'
import VolumeOffOutlinedIcon from '@mui/icons-material/VolumeOffOutlined'
import VolumeUpOutlinedIcon from '@mui/icons-material/VolumeUpOutlined'
import { useTranslation } from '../../shared/i18n'

import { useSessionSound } from '../../shared/hooks/use-session-sound'
import type { BarBatchState, BarChatState } from '../../shared/domain/bar-state'

export function SoundToggle({ chat, batch }: { chat: BarChatState; batch: BarBatchState }) {
  const { enabled, toggle } = useSessionSound({ chat, batch })
  const { t } = useTranslation()

  return (
    <IconButton
      data-testid="sound-toggle"
      color="inherit"
      aria-pressed={enabled}
      aria-label={enabled ? t('appbar.sound.mutedLabel') : t('appbar.sound.unmutedLabel')}
      title={enabled ? t('appbar.sound.tooltipOn') : t('appbar.sound.tooltipMuted')}
      onClick={toggle}
    >
      {enabled ? <VolumeUpOutlinedIcon /> : <VolumeOffOutlinedIcon />}
    </IconButton>
  )
}
