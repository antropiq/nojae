// The terminal surface: the palette xterm is drawn with, the font it is drawn in,
// and the three rules its own DOM needs.
//
// xterm is a canvas/DOM emulator that React does not render, so its colours cannot
// come from a component's `sx`. They come from here, and here is the one place they
// are read: **from the theme's published CSS variables, addressed by role** — the
// same variables the React surfaces resolve and the same reading `monaco-theme.ts`
// does. A hex literal here would be a third palette, and the drift between the pane
// and the UI around it is what that rule exists to prevent. The one colour set no
// role answers with is the 16 ANSI colours a shell paints its output with, and those
// are named in the theme folder, not here.
//
// Two forms of the same role, because the two consumers are different:
//
//   * the **CSS** below takes the `var(...)` form, so the pane's own DOM follows the
//     scheme the document is on without anything re-rendering it;
//   * xterm's `theme` option is JavaScript, so `terminalPalette()` resolves the
//     variable's *value* — handing the emulator a `var(...)` string would be a colour
//     it cannot parse.
//
// The font stack keeps the **plain family first**: the Nerd face beside it is
// `unicode-range`-gated to the blocks a job-controlling shell prompt emits, so Latin
// text never falls through to it and the woff2 is not fetched until a glyph in one of
// those ranges is actually drawn. That face is the app's only Nerd face, and this
// stack is the only place it is named (invariant 11).
//
// The styles are the two things xterm's own stylesheet gets wrong inside this app,
// plus the link tooltip:
//
//   * `.xterm-viewport` is painted `#000` and switches a native scrollbar on. The
//     emulator fits **whole rows**, so the slice of the pane under the last row is
//     whatever the splitter drag left there — and it was showing that black through,
//     full width, with a scrollbar handle in it. The viewport therefore takes the
//     app's surface, and its native scrollbar goes: the pane's scroller is xterm's
//     themed slider, so a leftover slice can never be scrolled anyway and the native
//     track is only a stray handle.
//   * the app's baseline puts `border-box` on every element, and xterm measures its
//     rows in content-box terms, so a padding lands *inside* the width it computed.
//   * the tooltip WebLinksAddon shows on hover, so a printed URL is diagnosable
//     before it is opened.

import { css } from '@emotion/react'

import { theme } from '../../../app/theme'
import { solarizedDarkAnsi } from '../../../app/theme/solarized'
import { colorRoles, type ColorRole } from '../../../app/theme/roles'
import { TERMINAL_FONT_STACK } from '../../../shared/domain/terminal-font'
import { THEME_ATTRIBUTE } from '../../../app/pre-paint'

/** The emulator's grid: 13 px at 1.25 is what fits a usable number of rows in a
 * pane of the default height, and the scrollback is bounded because this pane
 * shares the page with mermaid and KaTeX. */
export const TERMINAL_FONT_SIZE = 13
export const TERMINAL_LINE_HEIGHT = 1.25
export const TERMINAL_SCROLLBACK = 2000

/** The class the link tooltip is given, and the only way its rule is reached. */
export const TERM_LINK_TOOLTIP_CLASS = 'term-link-tooltip'

/** The host's class, and the only scope the rules below are written under. */
export const TERM_HOST_CLASS = 'editor-term-host'

/** The CSS custom property a role publishes, by name (no `var(...)` wrapper). */
function cssVarName(role: ColorRole): string {
  return theme.getCssVar(colorRoles[role]).slice(4, -1)
}

/** The colour one role answers with, as the document is painted right now. This is
 * what xterm's own colour parser is handed. */
export function terminalRoleColor(role: ColorRole): string {
  return getComputedStyle(document.documentElement).getPropertyValue(cssVarName(role)).trim()
}

/**
 * The emulator's colours, read off the live theme.
 *
 * The three the roles answer with are the pane's own surface, text and caret. The
 * 16 ANSI colours are not a role — they are the palette a shell paints its own
 * output with — so the dark scheme names them (Solarized) and the light scheme
 * leaves them to xterm's defaults. A `theme` object may carry only the keys it
 * wants: the rest keep the emulator's built-in values.
 *
 * xterm parses any CSS colour it understands, including the `rgba(...)` values
 * Material's palette is half made of, so nothing is normalised here — unlike Monaco,
 * whose `Color.fromHex` turns an unparseable value silently red. */
export function terminalPalette(): Record<string, string> {
  const palette: Record<string, string> = {
    background: terminalRoleColor('surface'),
    foreground: terminalRoleColor('text'),
    cursor: terminalRoleColor('primary'),
  }
  if (document.documentElement.getAttribute(THEME_ATTRIBUTE) === 'light') return palette
  return { ...palette, ...solarizedDarkAnsi }
}

/** The three rules, scoped to this pane.
 *
 * `.xterm-viewport` exists only inside this host, but an unscoped rule would be the
 * template for the next one: the fix names its host. */
export const terminalSurfaceStyles = css`
  .${TERM_HOST_CLASS}, .${TERM_HOST_CLASS} .xterm,
  .${TERM_HOST_CLASS} .xterm .xterm-viewport,
  .${TERM_HOST_CLASS} .xterm .xterm-scrollable-element,
  .${TERM_HOST_CLASS} .xterm .xterm-helper-textarea {
    box-sizing: content-box;
  }

  .${TERM_HOST_CLASS} .xterm .xterm-viewport {
    background-color: ${theme.getCssVar(colorRoles.surface)};
    scrollbar-width: none;
  }

  .${TERM_HOST_CLASS} .xterm .xterm-viewport::-webkit-scrollbar {
    width: 0;
    height: 0;
  }

  .${TERM_LINK_TOOLTIP_CLASS} {
    position: absolute;
    z-index: 3;
    max-width: 40ch;
    padding: 2px 6px;
    border: 1px solid ${theme.getCssVar(colorRoles.border)};
    border-radius: 4px;
    background-color: ${theme.getCssVar(colorRoles.raised)};
    color: ${theme.getCssVar(colorRoles.text)};
    font-family: ${TERMINAL_FONT_STACK};
    font-size: 12px;
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
  }
`
