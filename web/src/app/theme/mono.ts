/**
 * The monospace family, as one theme token.
 *
 * Material's theme carries no monospace token of its own, so the app names it
 * here and lets the CSS-variable layer publish it. A surface that is not
 * rendered by React — Monaco above all — then reads the same variable instead of
 * restating a family, which is what keeps the editor's text from drifting away
 * from the rest of the UI.
 *
 * It is plain JetBrains Mono: the Nerd faces are the terminal's, and Monaco
 * renders text, not private-use glyphs.
 */
export const mono = {
  fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const

/** The CSS custom property MUI generates for that token. */
export const MONO_FONT_FAMILY_CSS_VAR = '--mui-mono-fontFamily'

declare module '@mui/material/styles' {
  interface Theme {
    mono: typeof mono
  }
  interface ThemeOptions {
    mono?: typeof mono | undefined
  }
  // The variable layer mirrors every theme key, so the token is reachable as
  // `--mui-mono-fontFamily` and by name through `theme.getCssVar`.
  interface ThemeVars {
    mono: typeof mono
  }
}
