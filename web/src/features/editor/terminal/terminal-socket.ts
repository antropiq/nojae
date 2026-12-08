// The terminal's one socket: the frame protocol, the workspace it names, and the
// pane's link to the emulator that draws the session.
//
// This is the **only** `WebSocket` in the app (invariant 2), and it lives here
// because the shell session is the Editor's. What the connection *means* — the
// status, the sentence a refusal leaves — is decided in `store/terminal.ts`; this
// module opens the socket, relays frames, and reports what happened.
//
// The socket's URL is the **one place this app names a workspace for the
// terminal**, and it goes through `withWorkspace`, the only writer of the field's
// name (invariant 5). A socket has no per-request body, so the folder is supplied
// when the socket *opens*, read from the workspace store at that instant. The limit
// is deliberate: a shell is born in the folder the tab holds then and keeps it — a
// folder change reaches the **next** shell, never an open one.
//
// The frame contract with the server is unchanged: `input`/`resize`/`kill` out,
// `open`/`output`/`exit`/`error` in, all JSON text. The server owns the shell, the
// PTY and the process-tree teardown; this layer only relays frames.
//
// The socket carries **no** language, and that is deliberate: a browser cannot
// put a header on a WebSocket handshake, and the dev proxy drops one added there
// — the upgrade then fails outright, shell and pane included. So the server
// answers this socket's refusals in English; every other surface still renders
// them in the interface's language, through the requests.
//
// The xterm instance is *not* held here: it belongs to the pane that draws it, and
// the pane is the only thing that may import xterm (invariant 7). What crosses
// between them is the bridge below — installed while the pane's host is mounted, so
// a frame that lands with no pane on screen is dropped and the shell keeps running.
//
// The debounce below is the terminal's one timer (invariant 3): each PTY resize is
// a `TIOCSWINSZ` plus a `SIGWINCH`, and a splitter drag fires many frames a second.

import { withWorkspace } from '../../../shared/api/client'
import { SIGN_OUT_CLOSE_CODE, routeSignOutClose } from '../../../shared/api/session-seam'
import { useTerminalStore } from '../../../store/terminal'
import { useWorkspaceStore } from '../../../store/workspace'

/** The socket's route, spelled once. */
export const TERMINAL_ROUTE = '/api/terminal'

/** How long a burst of splitter-drag frames waits before the PTY is told. */
export const RESIZE_DEBOUNCE_MS = 50

/** The three verbs the drawing layer answers with, installed while its host is
 * mounted. */
export interface TerminalBridge {
  write: (data: string) => void
  /** Fit the grid to the host and push the size to the PTY, now. */
  fitNow: () => void
  /** Forget the scrollback: it belongs to a process that is gone. */
  resetScrollback: () => void
}

const silentBridge: TerminalBridge = {
  write: () => {},
  fitNow: () => {},
  resetScrollback: () => {},
}

let bridge: TerminalBridge = silentBridge

// Transport internals, outside any store: a socket and a timer are not state
// anything renders, and keeping them out of the slice means a frame arriving cannot
// re-render a header that did not change.
let socket: WebSocket | null = null
let resizeTimer: ReturnType<typeof setTimeout> | null = null
/** Keystrokes typed before the `open` frame, so the first command is not lost. */
let sendQueue: string[] = []
/** True between the `open` frame and the socket going away. */
let ready = false
let disposed = false
/** The grid the last `resize` frame carried, so a repeated fit says nothing. */
let lastSize = ''

function socketOpen(candidate: WebSocket | null): candidate is WebSocket {
  return candidate !== null && candidate.readyState === WebSocket.OPEN
}

function sendFrame(frame: Record<string, unknown>): void {
  if (!socketOpen(socket)) return
  try {
    socket.send(JSON.stringify(frame))
  } catch {
    // Dropped between the readyState check and the send: the close handler owns
    // what the header says next.
  }
}

/** The socket's own URL: the route, plus this tab's folder as it is *now*. */
export function terminalSocketUrl(root: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  return withWorkspace(`${proto}://${window.location.host}${TERMINAL_ROUTE}`, root)
}

function clearResizeTimer(): void {
  if (resizeTimer === null) return
  clearTimeout(resizeTimer)
  resizeTimer = null
}

// Drop the handlers before closing: a socket closed on purpose still fires
// `onclose`, and that must not overwrite a status the action already set.
function closeSocket(): void {
  if (!socket) return
  socket.onopen = null
  socket.onmessage = null
  socket.onerror = null
  socket.onclose = null
  try {
    socket.close()
  } catch {
    // Already closing.
  }
  socket = null
}

function flushQueue(): void {
  if (!socketOpen(socket)) return
  for (const chunk of sendQueue) sendFrame({ type: 'input', data: chunk })
  sendQueue = []
}

/** A frame as it arrives: the wire is JSON text, so every member is read as the
 * type it should be and nothing is assumed. */
interface ServerFrame {
  type?: unknown
  pid?: unknown
  cwd?: unknown
  shell?: unknown
  data?: unknown
  code?: unknown
  message?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

const state = () => useTerminalStore.getState()

/** Open a shell, naming this tab's folder as the socket opens. */
export function connect(): void {
  if (disposed) return
  closeSocket()
  clearResizeTimer()
  ready = false
  lastSize = ''
  sendQueue = []
  state().beginConnect()

  // The constructor takes **no** options bag on purpose: the standard has no
  // way to put a header on a WebSocket handshake, and adding one through the
  // (non-standard) options breaks the upgrade in the browser and in the dev
  // proxy alike. The workspace therefore rides the URL, and this socket's
  // refusals come back in English.
  socket = new WebSocket(terminalSocketUrl(useWorkspaceStore.getState().workspace))

  // The socket being up is not a shell: the status stays `connecting` until the
  // `open` frame, which is what the keystroke queue and the first resize wait on.
  socket.onopen = () => {}

  socket.onmessage = (event: MessageEvent) => {
    let frame: ServerFrame
    try {
      frame = JSON.parse(String(event.data)) as ServerFrame
    } catch {
      return // a non-JSON frame is not our contract
    }
    switch (frame.type) {
      case 'open': {
        ready = true
        state().noteOpen({
          pid: typeof frame.pid === 'number' ? frame.pid : null,
          cwd: text(frame.cwd),
          shell: text(frame.shell),
        })
        // The PTY was born at the server's default 80x24: push the real fitted size
        // now, not debounced, so the kernel SIGWINCHes the shell and its first
        // prompt wraps at the pane's width.
        bridge.fitNow()
        flushQueue()
        break
      }
      case 'output': {
        const data = text(frame.data)
        if (data) bridge.write(data)
        break
      }
      case 'exit':
        // The shell left on its own (exit, Ctrl-D, a crash). One dim line, and the
        // bridge is over: its scrollback belongs to a dead process.
        bridge.write(`\r\n\x1b[2m[process exited — ${String(frame.code)}]\x1b[0m\r\n`)
        ready = false
        state().noteExit()
        break
      case 'error':
        ready = false
        state().noteError(text(frame.message) || 'The terminal reported an error.')
        break
      default:
        break
    }
  }

  // Always followed by `onclose`, which owns the status: there is no
  // browser-supplied detail to add here.
  socket.onerror = () => {}

  socket.onclose = (event: CloseEvent) => {
    ready = false
    sendQueue = []
    clearResizeTimer()
    if (disposed) return
    // The sign-out close is the session seam's business, not the pane's: the
    // tab learns it is signed out, and the pane keeps its last status.
    if (event.code === SIGN_OUT_CLOSE_CODE) {
      routeSignOutClose()
      return
    }
    state().noteClose(event.code, event.reason)
  }
}

/** A fresh shell in the same pane: the old socket's close tears its shell down
 * server-side, and the new one is born in the folder the tab holds *now*. This —
 * not a folder change — is what moves a shell. */
export function newSession(): void {
  if (disposed) return
  bridge.resetScrollback()
  connect()
}

/** The explicit tree kill of the live session. */
export function kill(): void {
  if (!socketOpen(socket)) return
  // The server's `kill_session_tree`. The socket then closes on its own, and the
  // status is already `closed`, so that close cannot downgrade the reason.
  state().noteKilled()
  sendFrame({ type: 'kill' })
}

/** One keystroke chunk, as xterm encoded it (`term.onData`, not a key handler:
 * intercepting key events would break Ctrl-combinations and the IME path). */
export function send(data: string): void {
  if (!data) return
  if (ready && socketOpen(socket)) {
    sendFrame({ type: 'input', data })
  } else if (state().status === 'connecting') {
    // Typed during the handshake: queued, and flushed on the `open` frame.
    sendQueue.push(data)
  }
  // idle / closed / error: there is no live session to receive it.
}

/** Ask the pane to re-fit the grid. The debounce is what keeps a drag's many
 * frames down to one PTY resize. */
export function requestFit(): void {
  clearResizeTimer()
  resizeTimer = setTimeout(() => {
    resizeTimer = null
    bridge.fitNow()
  }, RESIZE_DEBOUNCE_MS)
}

/** The grid the pane measured, sent now.
 *
 * The guard is before the dedupe, not after it: the first fit happens while the
 * socket is still being built, and remembering *that* size would suppress the
 * identical one the `open` frame asks for — leaving the PTY at the server's
 * default 80x24 while the pane is twice as wide. */
export function pushResize(cols: number, rows: number): void {
  if (!cols || !rows) return
  if (!socketOpen(socket)) return
  const size = `${cols}x${rows}`
  if (size === lastSize) return
  lastSize = size
  sendFrame({ type: 'resize', cols, rows })
}

/** The pane's host went away. The session stays: this is not a teardown. */
export function detach(): void {
  clearResizeTimer()
  bridge = silentBridge
  // The socket and the queue stay: a pane going away is not a shell going away.
}

/** The app goes away: ask for the teardown, then close the socket. */
export function dispose(): void {
  if (disposed) return
  disposed = true
  clearResizeTimer()
  // A shell has no buffer worth keeping, and leaving the page owes the server a
  // prompt teardown of the PTY, so a refresh cannot leave a shell — and anything it
  // started — alive. `kill` asks for the explicit tree kill; closing the socket
  // below is the belt-and-braces path, since a closed socket makes the session see
  // the disconnect and run the same SIGTERM→reap→SIGKILL. Teardown is idempotent,
  // so the two cannot double-kill.
  sendFrame({ type: 'kill' })
  closeSocket()
}

/** Install the pane's output verbs while its host is mounted. */
export function attachTerminalBridge(next: TerminalBridge): void {
  bridge = next
}

// `pagehide`, not `beforeunload`: it fires whenever the document really goes away
// (reload, tab close, navigation), whereas a `beforeunload` prompt the user can
// cancel would close the socket for a page that stayed.
//
// There is deliberately no `beforeunload` listener here. A "leave without saving?"
// prompt is owed by the *buffers*, not by a shell, and it lives beside the dirty
// state it reads. It must stay a separate listener from this teardown: cancelling
// that prompt means the user stays, and staying must not have closed the socket.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    dispose()
  })
}
