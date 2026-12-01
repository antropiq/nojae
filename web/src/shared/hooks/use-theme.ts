import { useColorScheme } from '@mui/material/styles'

import type { ThemeChoice } from '../../app/pre-paint'

/**
 * The colour scheme the app is showing, and the one verb that changes it.
 *
 * The scheme lives in MUI's provider, which writes the `data-theme` attribute —
 * the only writer besides the pre-paint script. Reading it here rather than from
 * the DOM keeps the control that shows the state in step with the mechanism that
 * changes it.
 */
export function useThemeChoice(): { choice: ThemeChoice; toggle: () => void } {
  const { mode, setMode, systemMode } = useColorScheme()

  // `mode` stays 'system' until the user picks, and it and `systemMode` are
  // undefined during the provider's first pass.
  const choice: ThemeChoice =
    mode === 'dark' || (mode === 'system' && systemMode === 'dark') ? 'dark' : 'light'

  return { choice, toggle: () => setMode(choice === 'dark' ? 'light' : 'dark') }
}
