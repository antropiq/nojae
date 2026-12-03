/**
 * The Solarized dark palette: the Material tokens the app's colour roles address.
 *
 * The stock Material dark scheme is a near-black grey (`#121212`) with white text,
 * which reads as harsh on a workstation used all day. These are Solarized's base
 * tones and accents (Schoonover), so the UI, Monaco and the terminal all move
 * together — they read these tokens, not colours of their own.
 *
 * Two departures from the printed palette, both about legibility rather than taste:
 *
 *   * `text.secondary` is base0 (`#839496`), not the base01 Solarized marks as
 *     "unimportant". On `#002b36` base01 falls under 3:1 contrast, and this role
 *     carries the app bar's captions and the status lines.
 *   * `background.paper` is base02, so the `surface`/`raised` roles answer with two
 *     different tones — the level between a page and the cards on it.
 *
 * The accents are the Solarized hues, one per Material slot: blue is the primary,
 * cyan the info, green the success, orange the warning, red the error.
 */
export const solarizedDarkPalette = {
  primary: { main: '#268bd2' },
  secondary: { main: '#6c71c4' },
  success: { main: '#859900' },
  error: { main: '#dc322f' },
  warning: { main: '#cb4b16' },
  info: { main: '#2aa198' },
  text: {
    primary: '#93a1a1',
    secondary: '#839496',
    disabled: '#586e75',
    icon: '#839496',
  },
  divider: 'rgba(147, 161, 161, 0.16)',
  background: { default: '#002b36', paper: '#073642' },
} as const

/**
 * The ANSI block, in xterm's own naming.
 *
 * xterm's 16 colours are a fixed set the colour roles cannot reach, so a shell on a
 * Solarized background would still print ANSI black as `#000000` — near-invisible on
 * base02, and a coloured `ls`, a git diff or a syntax-highlighted prompt is exactly
 * where a terminal shows its colours. These are Solarized's own ANSI mapping, whose
 * brights are base tones: that is how a Solarized terminal looks.
 */
export const solarizedDarkAnsi = {
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#002b36',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#93a1a1',
  brightCyan: '#eee8d5',
  brightWhite: '#fdf6e3',
} as const
