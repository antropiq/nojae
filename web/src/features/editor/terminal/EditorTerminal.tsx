// The live xterm pane: an emulator mounted into the host div below, bridged to
// `WS /api/terminal` by `terminal-socket.ts`.
//
// The socket and the connection state live apart from this component — one store
// slice and one socket module — so the shell survives the Editor view being hidden
// (invariant 8) and a remount of this pane never opens a second socket behind the
// user's back. This component owns only the DOM lifecycle: the host element, the
// xterm instance inside it, and the header.
//
// **The xterm classes are imported lazily, inside the mount** (`terminal-grid.ts`) —
// never at module top and never in `main.tsx` — so the WorkBench tab never downloads
// the terminal (invariant 7). Their base CSS is imported statically here, which keeps
// it in the same lazy Editor chunk as the classes.
//
// **A live shell keeps the folder it was born in**: the socket names this tab's
// workspace when it opens, and pointing the tab elsewhere afterwards does not
// re-root, kill or relaunch it — a buffered tab must not be torn down because the
// app bar moved. What *does* follow the tab is the **next** shell: the New-session
// button, or a reconnect after the socket dropped, starts in the folder the tab
// holds at that moment. A `cd` inside the pane is the user's own business.
//
// **The host gives its room to the grid, never the other way round**: it is a flex
// item of a column, so `minHeight: 0` is what lets the splitter's row shrink below the
// grid painted inside it. Without it the pane keeps the height its first fit asked for
// and the horizontal bar has nothing to move. The grid itself lives in
// `terminal-grid.ts`.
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
import { useSessionStore } from '../../../store/session'
import {
  terminalActionsOf,
  terminalBannerOf,
  useTerminalStore,
  type TerminalStatus,
} from '../../../store/terminal'
import type { Emulator, Fitter } from './terminal-grid'
import { fitTerminalGrid, mountTerminalGrid } from './terminal-grid'
import { TERM_HOST_CLASS, terminalPalette, terminalSurfaceStyles } from './terminal-surface'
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
    fitTerminalGrid(host, term, fit, pushResize)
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

      // The import is lazy, so the WorkBench tab never downloads xterm — and the mount
      // lands after this line, which is why the host is re-checked below.
      const grid = await mountTerminalGrid(host)
      if (hostRef.current !== host) return // unmounted while the import resolved

      const { term, fit } = grid
      // Keystrokes come from `onData`, not a key handler: the emulator's own handler
      // only refuses the app's chords.
      term.onData((data: string) => send(data))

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
        // The row the splitter hands this pane is a definite height, so the pane has
        // to grow into it. Content-sized (the default `0 1 auto`), it keeps the height
        // of the grid xterm last painted, the row's leftover stays empty under it, and
        // a divider drag lands on that gap instead of on the pane.
        flex: 1,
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
            aria-label={t(
              expanded ? 'editor.terminal.foldHideAria' : 'editor.terminal.foldShowAria',
            )}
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
        {/* `overflow: hidden` beside `minHeight: 0`: the host's own content is the grid
            xterm painted, and without this the automatic minimum would hold the pane
            open at the height of its first fit. */}
        <Box
          ref={hostRef}
          className={TERM_HOST_CLASS}
          data-testid="terminal-host"
          sx={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}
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
