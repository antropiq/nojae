import { beforeEach, describe, expect, it, vi } from 'vitest'

import { connect, newSession } from '../src/features/editor/terminal/terminal-socket'
import { SIGN_OUT_CLOSE_CODE, useSessionStore } from '../src/shared/api/session-seam'
import { terminalActionsOf, terminalBannerOf, useTerminalStore } from '../src/store/terminal'
import { pointTabAt, workspaceOf } from './helpers/workspace-url'
import { createFakeSocket, SOCKET_CLOSED, SOCKET_OPEN } from './support/terminal-harness'

// ---------------------------------------------------------------------------
// The terminal socket names **this tab's** folder, when it opens.
//
// The terminal is the one surface with no per-request body, so the workspace
// rides on the socket's URL and is read from the workspace store's *current*
// value at the moment `connect()` runs. What that buys, and its deliberate limit:
//
// * a socket opened by a tab on A names A — the shell is born there;
// * pointing the tab at B does **not** touch the open shell. It keeps the
//   folder it was born in; only the next `connect()` (the pane's New session,
//   or a reconnect after a drop) starts in B.
//
// A fake socket is enough: what is asserted is the **URL**, and how many sockets
// opened, never the wire. The server's half — what it does with that field, and
// the two shells it spawns for two of them — is `tests/test_terminal.py`'s.
// ---------------------------------------------------------------------------

const sockets = createFakeSocket()

const state = () => useTerminalStore.getState()

beforeEach(() => {
  sockets.reset()
  vi.stubGlobal('WebSocket', sockets.class)
  useTerminalStore.setState({
    status: 'idle',
    message: '',
    cwd: '',
    shell: '',
    pid: null,
  })
  useSessionStore.getState().reset()
})

describe('the socket names the tab’s folder', () => {
  it('carries it on the socket URL, built by the one helper', () => {
    const root = pointTabAt('/w/tab-workspace')

    connect()

    expect(sockets.opened).toHaveLength(1)
    expect(workspaceOf(sockets.last().url)).toBe(root)
    // And the route is the terminal's own: the field rides the socket's query
    // string — not a path, not a header, not the address bar.
    expect(sockets.last().url.split('?')[0]).toBe('ws://localhost:3000/api/terminal')
  })

  it('reads the folder as it is when the socket opens, never a captured one', () => {
    pointTabAt('/w/first')
    connect()
    expect(workspaceOf(sockets.last().url)).toBe('/w/first')

    pointTabAt('/w/second')
    connect()

    expect(workspaceOf(sockets.last().url)).toBe('/w/second')
    expect(sockets.opened.map((socket) => workspaceOf(socket.url))).toEqual([
      '/w/first',
      '/w/second',
    ])
  })

  it('names no folder while the tab has none', () => {
    pointTabAt('')

    connect()

    // The boot read is still in flight; the server answers its interim default,
    // which is the same installation folder a new tab lands on.
    expect(workspaceOf(sockets.last().url)).toBe('')
  })

  it('opens the socket with no options at all', () => {
    pointTabAt('/w/a')
    connect()

    // The standard has no way to put a header on a WebSocket handshake, and the
    // options bag the proposal sketches breaks the upgrade in the browser and in
    // the dev proxy alike. The folder therefore rides the URL and this socket's
    // refusals come back in English.
    expect(sockets.last().options).toBeUndefined()
  })
})

describe('a folder change never moves an open shell', () => {
  it('leaves the live session alone, and the next shell starts in the new folder', () => {
    pointTabAt('/w/left')
    connect()
    const live = sockets.last()
    live.announceOpen('/w/left')

    // The gesture: this tab points elsewhere. Nothing about the open socket may
    // change — no second socket, no close, not a new `open` frame.
    pointTabAt('/w/right')
    expect(sockets.opened).toHaveLength(1)
    expect(live.readyState).toBe(SOCKET_OPEN)
    expect(state().cwd).toBe('/w/left')
    expect(state().status).toBe('open')

    // A *new* shell — the pane's New session — follows the tab.
    newSession()

    expect(sockets.opened).toHaveLength(2)
    expect(workspaceOf(sockets.last().url)).toBe('/w/right')
    // The old socket was closed by the module, which tears its shell down
    // server-side; the new one is the session the pane now drives.
    expect(live.readyState).toBe(SOCKET_CLOSED)
  })

  it('shows the cwd the server reported, never a value the tab made up', () => {
    pointTabAt('/w/right')
    connect()
    // The server answers about the folder the shell was *born* in, which is what
    // the header renders: a tab that has since moved cannot overwrite it.
    sockets.last().announceOpen('/w/left')

    expect(state().cwd).toBe('/w/left')
  })
})

describe('a refused folder is shown in the pane', () => {
  // The server answers a refused folder twice: the seam's sentence in an `error`
  // frame, then the policy close with the same words as its reason — bounded,
  // because a WebSocket close reason is capped at 123 bytes. The pane must keep
  // the frame's **full** sentence rather than the truncated reason, and must
  // still show the code's own line for a refusal that never accepted (a foreign
  // Origin), where no frame exists.
  const SENTENCE =
    'Working location is not an existing directory: /w/gone-and-a-very-long-name-here'

  it('keeps the full sentence the error frame carried', () => {
    pointTabAt('/w/gone-and-a-very-long-name-here')
    connect()
    const socket = sockets.last()

    socket.frame({ type: 'error', message: SENTENCE })
    socket.onclose?.({ code: 4403, reason: SENTENCE.slice(0, 80) })

    expect(state().status).toBe('error')
    expect(state().message).toBe(SENTENCE)
    // The banner is that line, and the New-session button is the cue that brings
    // a shell back.
    expect(terminalBannerOf(state())).toBe(SENTENCE)
    expect(terminalActionsOf(state()).canNew).toBe(true)
  })

  it('still names a refused connection that sent no frame', () => {
    pointTabAt('/w/a')
    connect()

    // A refused Origin never accepts, so no frame lands: the close owns the line.
    sockets.last().onclose?.({ code: 4403, reason: 'Origin refused: https://evil.example' })

    expect(state().status).toBe('error')
    expect(state().message).toBe('Connection refused: Origin refused: https://evil.example')
  })
})

describe('a refused sign-in closes through the session seam', () => {
  it('flips the seam to refused and reports the sign-out, not a generic close', () => {
    pointTabAt('/w/a')
    connect()
    sockets.last().announceOpen('/w/a')
    useSessionStore.getState().noteSignedIn()

    sockets.last().onclose?.({ code: SIGN_OUT_CLOSE_CODE, reason: 'sign in first' })

    // The seam learns the tab is signed out — the tab moves to the sign-in
    // state — and the pane paints no sentence: no raw reason, no generic
    // close line, no refusal spelled out.
    expect(useSessionStore.getState().refused).toBe(true)
    expect(useSessionStore.getState().signedIn).toBe(false)
    expect(terminalBannerOf(state())).toBe('')
    expect(state().message).not.toContain('sign in first')
  })
})
