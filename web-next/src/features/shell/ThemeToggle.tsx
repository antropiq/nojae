import { IconButton } from '@mui/material'
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined'
import ModeNightOutlinedIcon from '@mui/icons-material/ModeNightOutlined'

import { useThemeChoice } from '../../shared/hooks/use-theme'

/**
 * The theme switch. It writes the same stored choice the pre-paint script
 * reads, so the next load starts where this one ended — and it flips the
 * scheme without a reload.
 */
export function ThemeToggle() {
  const { choice, toggle } = useThemeChoice()
  const toDark = choice === 'light'

  return (
    <IconButton
      data-testid="theme-toggle"
      color="inherit"
      aria-label={toDark ? 'Switch to dark theme' : 'Switch to light theme'}
      title={toDark ? 'Dark theme' : 'Light theme'}
      onClick={toggle}
    >
      {toDark ? <ModeNightOutlinedIcon /> : <LightModeOutlinedIcon />}
    </IconButton>
  )
}
