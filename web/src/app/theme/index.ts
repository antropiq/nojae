import { createTheme } from '@mui/material/styles'

import { THEME_ATTRIBUTE } from '../pre-paint'
import { density } from './density'
import { mono } from './mono'
import { solarizedDarkPalette } from './solarized'

// The app drives its colour through CSS variables, so the theme type has to
// carry the variable accessors (`getCssVar`, `vars`) and not only values.
declare module '@mui/material/styles' {
  interface CssThemeVariables {
    enabled: true
  }
}

/**
 * The one theme.
 *
 * Both colour schemes live in this object. The light one is Material's stock
 * palette; the dark one is Solarized, because the stock near-black grey is harsh
 * on a screen used all day. Nothing else is recoloured, and every surface — the
 * React components, Monaco, the terminal — reaches these colours through a role,
 * so this file is the only place a colour is named.
 * The scheme is selected by the `data-theme` attribute — the same one the
 * pre-paint script writes — so there is one attribute and two writers of it:
 * that script before the bundle, and the theme provider after it.
 */
export const theme = createTheme({
  // The selector belongs inside `cssVariables`: that is where the type accepts
  // it, and `cssVariables` is then on by construction.
  cssVariables: {
    colorSchemeSelector: THEME_ATTRIBUTE,
  },
  colorSchemes: {
    light: {},
    dark: { palette: solarizedDarkPalette },
  },
  typography: {
    fontFamily: "'Inter', system-ui, sans-serif",
    fontSize: 14,
  },
  shape: { borderRadius: 6 },
  spacing: 8,
  density,
  mono,
  focusVisible: true,
})

export { colorRoles, roleColor, type ColorRole } from './roles'
export { density } from './density'
export { MONO_FONT_FAMILY_CSS_VAR, mono } from './mono'
