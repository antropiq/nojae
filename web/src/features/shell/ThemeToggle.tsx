import { IconButton } from '@mui/material'
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined'
import ModeNightOutlinedIcon from '@mui/icons-material/ModeNightOutlined'
import { useTranslation } from '../../shared/i18n'

import { useThemeChoice } from '../../shared/hooks/use-theme'

/**
 * The theme switch. It writes the same stored choice the pre-paint script
 * reads, so the next load starts where this one ended — and it flips the
 * scheme without a reload.
 */
export function ThemeToggle() {
  const { choice, toggle } = useThemeChoice()
  const { t } = useTranslation()
  const toDark = choice === 'light'

  return (
    <IconButton
      data-testid="theme-toggle"
      color="inherit"
      aria-label={toDark ? t('appbar.theme.toDarkLabel') : t('appbar.theme.toLightLabel')}
      title={toDark ? t('appbar.theme.darkTooltip') : t('appbar.theme.lightTooltip')}
      onClick={toggle}
    >
      {toDark ? <ModeNightOutlinedIcon /> : <LightModeOutlinedIcon />}
    </IconButton>
  )
}
