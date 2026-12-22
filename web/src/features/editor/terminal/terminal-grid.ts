// The xterm grid mounted in the terminal pane's host: the emulator, its two addons, and
// the step that fits the grid to the host and hands the size to the PTY.
//
// The mount lives apart from the pane component so the fit is a pure step — host in,
// size out — which is what lets a test stand the grid up and read what the host was
// left with. An inline definition of it would not survive one.
//
// The mount trap: the view is hidden rather than unmounted, so the pane is in the DOM
// but has no layout while hidden — `fit()` on a zero-height host computes 0 rows and
// xterm paints a blank grid. A hidden host is therefore skipped, and the host's
// ResizeObserver re-fits it whenever it has size again, which covers entering the tab
// and every frame of a splitter drag. That observer is the pane's only layout driver,
// and the socket module's debounce is the terminal's only timer.

import { TERMINAL_FONT_STACK } from '../../../shared/domain/terminal-font'
import {
  TERM_LINK_TOOLTIP_CLASS,
  TERMINAL_FONT_SIZE,
  TERMINAL_LINE_HEIGHT,
  TERMINAL_SCROLLBACK,
  terminalPalette,
} from './terminal-surface'

/** What the pane calls on the emulator it mounted. Declared here rather than
 * imported from `@xterm/xterm`: the module must not name the package at its top, not
 * even for a type, so the lazy import stays the only one. */
export interface Emulator {
  cols: number
  rows: number
  element?: HTMLElement
  options: Record<string, unknown>
  open: (host: HTMLElement) => void
  write: (data: string) => void
  reset: () => void
  dispose: () => void
  onData: (listener: (data: string) => void) => unknown
  attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => unknown
  loadAddon: (addon: unknown) => unknown
}

/** The fit addon's one verb the pane needs. */
export interface Fitter {
  fit: () => void
}

/** The emulator and its fitter, as a pair the caller keeps. */
export interface TerminalGrid {
  term: Emulator
  fit: Fitter
}

/** The one global-ish shortcut the pane must NOT swallow: the app already binds
 * Ctrl+W (close the active file tab) at window level. Returning false here lets
 * xterm skip the chord so that window handler fires. */
export function refuseAppChords(event: KeyboardEvent): boolean {
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.key.toLowerCase() === 'w') return false
  return true
}

/** Mount an emulator into the host, and the two addons that draw and fit it.
 *
 * **The classes are imported here, inside this function** — never at module top and
 * never in `main.tsx` — so the WorkBench tab never downloads the terminal. */
export async function mountTerminalGrid(host: HTMLElement): Promise<TerminalGrid> {
  const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
    import('@xterm/xterm'),
    import('@xterm/addon-fit'),
    import('@xterm/addon-web-links'),
  ])

  const term = new Terminal({
    // The plain JetBrains Mono carries ordinary text; the Nerd face makes
    // shell-prompt icons render instead of xterm's missing-glyph box.
    fontFamily: TERMINAL_FONT_STACK,
    fontSize: TERMINAL_FONT_SIZE,
    lineHeight: TERMINAL_LINE_HEIGHT,
    scrollback: TERMINAL_SCROLLBACK,
    // The ruler is off, so the fit addon must not take a gutter for it out of the
    // grid's width: it reserves that column even when no ruler is drawn, and the
    // grid then stops short of the host on the right.
    overviewRuler: { width: 0 },
    theme: terminalPalette(),
    cursorBlink: true,
  }) as unknown as Emulator

  const fit = new FitAddon() as unknown as Fitter
  term.loadAddon(fit)
  term.loadAddon(new WebLinksAddon(undefined, linkTooltip(term)))

  // Keystrokes come from `onData`, not a key handler: intercepting key events
  // instead would break Ctrl-combinations and the IME path.
  term.attachCustomKeyEventHandler(refuseAppChords)
  term.open(host)

  return { term, fit }
}

// **The host is the grid's, not the other way round.** A flex item's `min-height` and
// `min-width` default to `auto`, which is its *content* — the rows xterm painted at the
// size it first fitted. Left at that, the pane holds that height open: the row the
// splitter hands it is smaller than the grid inside, so the pane cannot give ground and
// every drag of the horizontal bar lands on nothing. `overflow: hidden` is what makes
// the explicit `minHeight: 0` the automatic minimum instead, so the box follows the row
// and the fit addon then follows the box.

/** Fit the grid to the host and hand the size over. A hidden host has no layout:
 * fitting it yields 0 rows and xterm paints a blank grid, so it is skipped until it
 * has real size. Returns false when nothing was measured. */
export function fitTerminalGrid(
  host: HTMLElement,
  term: Emulator,
  fit: Fitter,
  onResize: (cols: number, rows: number) => void,
): boolean {
  if (host.clientHeight === 0 || host.clientWidth === 0) return false
  try {
    fit.fit()
  } catch {
    return false // racing a teardown / a zero-size frame
  }
  onResize(term.cols, term.rows)
  return true
}

// Default click handler (`window.open`), plus the full URL on hover so a printed
// link is diagnosable before it is opened.
function linkTooltip(term: { element?: HTMLElement }) {
  let tip: HTMLDivElement | null = null
  const hide = () => {
    tip?.remove()
    tip = null
  }
  const show = (event: MouseEvent, text: string) => {
    const root = term.element
    if (!root) return
    if (!tip) {
      tip = document.createElement('div')
      tip.className = TERM_LINK_TOOLTIP_CLASS
      root.appendChild(tip)
    }
    tip.textContent = text
    const rect = root.getBoundingClientRect()
    tip.style.left = `${event.clientX - rect.left + 8}px`
    tip.style.top = `${event.clientY - rect.top + 16}px`
  }
  return { hover: show, leave: hide }
}
