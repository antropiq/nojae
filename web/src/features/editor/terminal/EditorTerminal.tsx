// The live xterm pane: an emulator mounted into the host div below, bridged to
// `WS /api/terminal` by `terminal-socket.ts`.
//
// The socket and the connection state live apart from this component — one store
// slice and one socket module — so the shell survives the Editor view being hidden
// (invariant 8) and a remount of this pane never opens a second socket behind the
// user's back. This component owns only the DOM lifecycle: the host element, the
// xterm instance inside it, and the header.
//
// **The xterm classes are imported lazily, inside the attach path** — never at
// module top and never in `main.tsx` — so the WorkBench tab never downloads the
// terminal (invariant 7). Their base CSS is imported statically here, which keeps it
// in the same lazy Editor chunk as the classes.
//
// **A live shell keeps the folder it was born in**: the socket names this tab's
// workspace when it opens, and pointing the tab elsewhere afterwards does not
// re-root, kill or relaunch it — a buffered tab must not be torn down because the
// app bar moved. What *does* follow the tab is the **next** shell: the New-session
// button, or a reconnect after the socket dropped, starts in the folder the tab
// holds at that moment. A `cd` inside the pane is the user's own business.
//
// The mount trap: the view is hidden rather than unmounted, so the pane is in the
// DOM but has no layout while hidden — `fit()` on a zero-height host computes 0 rows
// and xterm paints a blank grid. A ResizeObserver on the host that fits whenever it
// has size covers entering the tab and the splitter drag, the cases where it regains
// one. That observer is the pane's only layout driver, and the socket module's
// debounce is the terminal's only timer (invariant 3).

import { useCallback, useEffect, useRef } from 'react'
import { Global } from '@emotion/react'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import AddOutlinedIcon from '@mui/icons-material/AddOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import ExpandLessOutlinedIcon from '@mui/icons-material/ExpandLessOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'

// Bundled with this component only, never in main.tsx — xterm is heavy and the
// WorkBench tab is the app's default screen. The classes load lazily in `attach()`;
// the emulator's base CSS rides this static import so it lands in the same Editor
// chunk. The Nerd face is imported by the app shell (FE-04) and is
// unicode-range-gated, so it costs nothing until a prompt glyph is drawn.
import '@xterm/xterm/css/xterm.css'

import { density } from '../../../app/theme/density'
import { useTranslation } from '../../../shared/i18n'
import { THEME_ATTRIBUTE } from '../../../app/pre-paint'
import { TERMINAL_FONT_STACK } from '../../../shared/domain/terminal-font'
import { useSessionStore } from '../../../store/session'
import {
  terminalActionsOf,
  terminalBannerOf,
  useTerminalStore,
  type TerminalStatus,
} from '../../../store/terminal'
import {
  TERMINAL_FONT_SIZE,
  TERMINAL_LINE_HEIGHT,
  TERMINAL_SCROLLBACK,
  TERM_HOST_CLASS,
  TERM_LINK_TOOLTIP_CLASS,
  terminalPalette,
  terminalSurfaceStyles,
} from './terminal-surface'
import {
  attachTerminalBridge,
  connect,
  detach,
  kill,
  newSession,
  pushResize,
  requestFit,
  send,
} from './terminal-socket'

/** The body's id, which is what the fold control names in `aria-controls`. */
export const TERMINAL_BODY_ID = 'editor-terminal-body'

/** The header's word for each state, as catalogue keys. */
const STATUS_LABEL_KEY: Record<TerminalStatus, string> = {
  idle: 'editor.terminal.stateIdle',
  connecting: 'editor.terminal.stateConnecting',
  open: 'editor.terminal.stateOpen',
  closed: 'editor.terminal.stateClosed',
  error: 'editor.terminal.stateError',
}

/** The status dot's colour, by role: primary and pulsing while connecting, success
 * when open, error on a refusal, muted otherwise. */
function dotColor(status: TerminalStatus): string {
  if (status === 'connecting') return 'primary.main'
  if (status === 'open') return 'success.main'
  if (status === 'error') return 'error.main'
  return 'text.secondary'
}

/** What the pane calls on the emulator it mounted. Declared here rather than
 * imported from `@xterm/xterm`: the module must not name the package at its top,
 * not even for a type, so the lazy import stays the only one. */
interface Emulator {
  cols: number
  rows: number
  element?: HTMLElement
  options: { theme: object }
  open: (host: HTMLElement) => void
  write: (data: string) => void
  reset: () => void
  dispose: () => void
  onData: (listener: (data: string) => void) => unknown
  attachCustomKeyEventHandler: (handler: (event: KeyboardEvent) => boolean) => unknown
  loadAddon: (addon: unknown) => unknown
}

/** The fit addon's one verb the pane needs. */
interface Fitter {
  fit: () => void
}

export function EditorTerminal() {
  const { t } = useTranslation()
  const status = useTerminalStore((state) => state.status)
  const pid = useTerminalStore((state) => state.pid)
  const cwd = useTerminalStore((state) => state.cwd)
  const shell = useTerminalStore((state) => state.shell)
  const message = useTerminalStore((state) => state.message)
  const activeView = useSessionStore((state) => state.activeView)

  // The fold belongs to the layout owner (`EditorView`): folding changes how much of
  // the shell's height the terminal's row gets, so only that grid can answer to it.
  // This component reads the flag and asks for it to change — it never keeps it.
  const collapsed = useSessionStore((state) => state.terminalCollapsed)
  const setTerminalCollapsed = useSessionStore((state) => state.setTerminalCollapsed)
  const expanded = !collapsed

  const hostRef = useRef<HTMLDivElement>(null)
  // The emulator, kept outside state: xterm mutates its own DOM, and a re-render
  // must never rebuild it.
  const termRef = useRef<Emulator | null>(null)
  const fitRef = useRef<Fitter | null>(null)

  // pid + cwd from the `open` frame, so a second tab or a lost session is
  // diagnosable. The cwd is the server's answer about where the shell was *born*,
  // never the folder the tab happens to point at now.
  const snapshot = { status, pid, cwd, shell, message }
  const meta = status === 'open' && pid !== null ? t('editor.terminal.meta', { pid, cwd }) : ''
  const banner = terminalBannerOf(snapshot)
  const { canKill, canNew } = terminalActionsOf(snapshot)

  // Fit the grid to the host and hand the size to the PTY. A hidden host has no
  // layout: fitting it yields 0 rows and xterm paints a blank grid, so it is
  // skipped until it has real size.
  const fitNow = useCallback(() => {
    const host = hostRef.current
    const term = termRef.current
    const fit = fitRef.current
    if (!term || !fit || !host) return
    if (host.clientHeight === 0 || host.clientWidth === 0) return
    try {
      fit.fit()
    } catch {
      return // racing a teardown / a zero-size frame
    }
    pushResize(term.cols, term.rows)
  }, [])

  // Everything xterm is created here, on mount, so the pane — not the app shell —
  // pays for it. A second mount with a session already running attaches to the same
  // store and opens no second socket.
  const attach = useCallback(
    async (host: HTMLDivElement) => {
      if (termRef.current) {
        fitNow()
        return
      }

      // Lazy so the WorkBench tab never downloads xterm.
      const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-web-links'),
      ])
      if (hostRef.current !== host) return // unmounted while the import resolved

      const term = new Terminal({
        // The plain JetBrains Mono carries ordinary text; the Nerd face makes
        // shell-prompt icons render instead of xterm's missing-glyph box.
        fontFamily: TERMINAL_FONT_STACK,
        fontSize: TERMINAL_FONT_SIZE,
        lineHeight: TERMINAL_LINE_HEIGHT,
        scrollback: TERMINAL_SCROLLBACK,
        theme: terminalPalette(),
        cursorBlink: true,
      }) as unknown as Emulator

      const fit = new FitAddon() as unknown as Fitter
      term.loadAddon(fit)
      term.loadAddon(new WebLinksAddon(undefined, linkTooltip(term)))

      // Keystrokes come from `onData`, not a key handler: intercepting key events
      // instead would break Ctrl-combinations and the IME path.
      term.attachCustomKeyEventHandler(refuseAppChords)
      term.onData((data: string) => send(data))

      term.open(host)
      termRef.current = term
      fitRef.current = fit
      fitNow() // the initial window size, before the shell prints its prompt

      attachTerminalBridge({
        write: (data: string) => term.write(data),
        fitNow,
        resetScrollback: () => term.reset(),
      })

      const current = useTerminalStore.getState().status
      if (current === 'idle' || current === 'closed' || current === 'error') {
        connect()
      }
      // A session that survived the pane being hidden and shown again stays as-is.
    },
    [fitNow],
  )

  // The host's one observer: it fires when the host gains size on mount, when the
  // pane becomes visible again, and on every splitter-drag frame — so the fit and
  // the debounced `resize` frame ride one mechanism. No "drag end" hook is needed:
  // the drag changes the host's box, which is what the observer reports.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    void attach(host)

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => requestFit())
    observer.observe(host)
    return () => {
      observer.disconnect()
      // The socket and the session outlive this pane: only the pending fit, the
      // drawing layer's verbs and this host's emulator go. The view is never
      // unmounted while the app runs (invariant 8), so in practice this is the page
      // going away — and the socket module's `pagehide` teardown is what ends the
      // shell there.
      detach()
      termRef.current?.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [attach])

  // Entering the Editor tab is the explicit re-lay-out moment: a hidden terminal kept
  // streaming into its scrollback and only re-fits now.
  useEffect(() => {
    if (activeView !== 'editor') return
    fitNow()
  }, [activeView, fitNow])

  // Follow the app palette on a light/dark flip. The attribute MUI writes is the one
  // the pre-paint script writes, so observing it is the honest listener, and a live
  // shell changes colour without a reload.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => {
      const term = termRef.current
      if (term) term.options.theme = terminalPalette()
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [THEME_ATTRIBUTE],
    })
    return () => observer.disconnect()
  }, [])

  return (
    <Box
      component="section"
      aria-label={t('editor.terminal.ariaLabel')}
      data-testid="editor-terminal"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        minWidth: 0,
        overflow: 'hidden',
        borderTop: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.default',
      }}
    >
      {/* The rules xterm's own stylesheet gets wrong inside the app, and the link
          tooltip's box. */}
      <Global styles={terminalSurfaceStyles} />

      <Stack
        direction="row"
        data-testid="editor-terminal-head"
        sx={{
          alignItems: 'center',
          gap: 0.5,
          px: 1,
          // A strip, not a panel — and no button inside it decides its height.
          py: 0.25,
          minHeight: density.rowHeight,
          // Folded, the head strip *is* the pane: its edge would otherwise be a
          // second line right on top of the status bar's.
          borderBottom: expanded ? '1px solid' : 0,
          borderColor: 'divider',
        }}
      >
        <Typography variant="body2" data-testid="editor-terminal-title" noWrap>
          {t('editor.terminal.title')}
          {meta ? (
            <Typography
              component="span"
              variant="caption"
              color="text.secondary"
              data-testid="editor-terminal-meta"
            >
              {meta}
            </Typography>
          ) : null}
        </Typography>

        <Stack
          direction="row"
          spacing={0.5}
          sx={{ alignItems: 'center', flex: 'none' }}
          role="status"
          data-testid="editor-terminal-state"
        >
          <Box
            aria-hidden="true"
            data-testid="editor-terminal-dot"
            data-status={status}
            sx={{
              width: 8,
              height: 8,
              flex: 'none',
              borderRadius: '50%',
              bgcolor: dotColor(status),
              ...(status === 'connecting'
                ? {
                    animation: 'nojaeTerminalPulse 1.2s ease-in-out infinite',
                    '@keyframes nojaeTerminalPulse': {
                      '0%, 100%': { opacity: 1 },
                      '50%': { opacity: 0.35 },
                    },
                  }
                : {}),
            }}
          />
          <Typography variant="caption" color="text.secondary" data-testid="editor-terminal-status">
            {t(STATUS_LABEL_KEY[status])}
          </Typography>
        </Stack>

        <Box sx={{ ml: 'auto', display: 'flex', gap: 0.25, flex: 'none' }}>
          <IconButton
            size="small"
            data-testid="terminal-new"
            disabled={!canNew}
            aria-label={t('editor.terminal.newAria')}
            title={t('editor.terminal.newTitle')}
            onClick={() => newSession()}
            sx={{ width: density.rowHeight + 4, height: density.rowHeight + 4, margin: 0 }}
          >
            <AddOutlinedIcon sx={{ fontSize: density.iconSize }} />
          </IconButton>
          <IconButton
            size="small"
            data-testid="terminal-kill"
            disabled={!canKill}
            aria-label={t('editor.terminal.killAria')}
            title={t('editor.terminal.killTitle')}
            onClick={() => kill()}
            sx={{ width: density.rowHeight + 4, height: density.rowHeight + 4, margin: 0 }}
          >
            <CloseOutlinedIcon sx={{ fontSize: density.iconSize }} />
          </IconButton>
          {/* The fold, right of the two session controls: it takes the body — and,
              through the layout owner, the pane's whole row — out of the flow, so the
              code pane above gets the room. It lives in the head because a control
              that vanished with the thing it restores would be unreachable, and it is
              never disabled: folding works with or without a live session. */}
          <IconButton
            size="small"
            data-testid="terminal-fold"
            aria-expanded={expanded}
            aria-controls={expanded ? TERMINAL_BODY_ID : undefined}
            aria-label={t(expanded ? 'editor.terminal.foldHideAria' : 'editor.terminal.foldShowAria')}
            title={t(expanded ? 'editor.terminal.foldHideTitle' : 'editor.terminal.foldShowTitle')}
            onClick={() => setTerminalCollapsed(expanded)}
            sx={{ width: density.rowHeight + 4, height: density.rowHeight + 4, margin: 0 }}
          >
            {expanded ? (
              <ExpandLessOutlinedIcon sx={{ fontSize: density.iconSize }} />
            ) : (
              <ExpandMoreOutlinedIcon sx={{ fontSize: density.iconSize }} />
            )}
          </IconButton>
        </Box>
      </Stack>

      {/* Hidden with `display`, never unmounted: the host element has to keep
          existing so the emulator and the observer that fits it survive the fold, and
          the observer fires again on unfold — which is what re-lays-out the grid at
          the height the splitter had left it at. */}
      <Box
        id={TERMINAL_BODY_ID}
        data-testid="editor-terminal-body"
        sx={{
          display: expanded ? 'flex' : 'none',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          position: 'relative',
        }}
      >
        <Box
          ref={hostRef}
          className={TERM_HOST_CLASS}
          data-testid="terminal-host"
          sx={{ flex: 1, minHeight: 0, position: 'relative' }}
        />
        {banner ? (
          <Typography
            variant="caption"
            color="text.secondary"
            role="status"
            data-testid="terminal-banner"
            sx={{ px: 1, py: 0.25 }}
          >
            {banner}
          </Typography>
        ) : null}
      </Box>
    </Box>
  )
}

// The one global-ish shortcut the pane must NOT swallow: the app already binds
// Ctrl+W (close the active file tab) at window level in `EditorArea`. Returning
// false here lets xterm skip the chord so that window handler fires.
function refuseAppChords(event: KeyboardEvent): boolean {
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.key.toLowerCase() === 'w') return false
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
