// The Editor terminal's connection state: what the pane's header shows, and what
// each of the server's refusals means in words.
//
// One store, like every other session slice, because the shell must outlive the
// component that hosts it: the Editor view is hidden rather than unmounted
// (invariant 8), so a glance at the WorkBench costs the session nothing, and a
// second mount of the pane never opens a second socket behind the user's back.
//
// The state is `idle → connecting → open → (closed | error)` and the verbs below
// are its only writers. The socket is `terminal-socket.ts`'s — the one place
// invariant 2 permits a `WebSocket` — and it reports what happened through these
// verbs rather than deciding what it means. Splitting it that way is what lets the
// three close codes keep their distinct sentences *and* be read without a socket.
//
// **No silent reconnect.** A dropped socket may have orphaned a shell, so the pane
// shows the reason it has and waits for an explicit New session; nothing here moves
// `closed` or `error` back on its own. There is no retry budget either: the
// browser's own link is never watched, and a retry on top of the server's would be
// a second shell nobody asked for.

import { create } from 'zustand'

import { tr } from '../shared/i18n'
import { SIGN_OUT_CLOSE_CODE, routeSignOutClose } from '../shared/api/session-seam'

/** The three refusals the server names with a close code, each with its own line.
 * The sign-out close (4401) is not here: it is an identity refusal, routed to the
 * session seam, and never a line the pane paints. */
export const CLOSE_CODE_POLICY = 4403
export const CLOSE_CODE_CAPACITY = 4429
export const CLOSE_CODE_UNSUPPORTED = 4501

/** `idle → connecting → open → (closed | error)`. */
export type TerminalStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error'

/** What the header reads. */
export interface TerminalSnapshot {
  status: TerminalStatus
  /** The shell's process id, from the `open` frame. */
  pid: number | null
  /** The folder the shell was **born** in, as the server reported it — never the
   * folder the tab happens to point at now. */
  cwd: string
  /** The shell the server named. Kept for diagnosis; the header has room for the
   * pid and the path. */
  shell: string
  /** The human line shown while the session is not open. */
  message: string
}

export interface TerminalStore extends TerminalSnapshot {
  /** A socket is on its way: the previous session's facts go with it. */
  beginConnect: () => void
  /** The `open` frame: there is a shell, and this is where it was born. */
  noteOpen: (facts: { pid: number | null; cwd: string; shell: string }) => void
  /** The shell left on its own (exit, Ctrl-D, a crash). */
  noteExit: () => void
  /** The server's own sentence about a session it would not start. */
  noteError: (sentence: string) => void
  /** The user asked for the explicit tree kill. */
  noteKilled: () => void
  /** The socket went away. Which line that leaves is the whole decision. */
  noteClose: (code: number, reason: string) => void
}

// The connecting sentence is read per call, never held in a constant: a language
// switch between two `beginConnect` calls must not leave the old wording behind.

export const useTerminalStore = create<TerminalStore>()((set, get) => ({
  status: 'idle',
  pid: null,
  cwd: '',
  shell: '',
  message: '',

  beginConnect: () =>
    set({
      status: 'connecting',
      message: tr('editor.terminal.starting'),
      pid: null,
      cwd: '',
      shell: '',
    }),

  noteOpen: ({ pid, cwd, shell }) => set({ status: 'open', message: '', pid, cwd, shell }),

  noteExit: () => set({ status: 'closed', message: tr('editor.terminal.exited') }),

  noteError: (sentence) => set({ status: 'error', message: sentence }),

  noteKilled: () => set({ status: 'closed', message: tr('editor.terminal.killed') }),

  noteClose: (code, reason) => {
    const state = get()
    // The sign-out close is an identity refusal, not the pane's: it goes through
    // the session seam like an HTTP 401, and the pane paints no sentence — the
    // tab is signed out and the sign-in screen is the surface.
    if (code === SIGN_OUT_CLOSE_CODE) {
      routeSignOutClose()
      return
    }
    // A refused upgrade names itself with a close code; that line beats a generic
    // "connection closed".
    //
    // A refused folder arrives **twice**: the seam's sentence in an `error` frame,
    // then the same words as the close reason — truncated, because a close reason is
    // capped at 123 bytes. The frame's fuller text is already the header's, so the
    // close must not overwrite it. (The status is `connecting` until a frame lands,
    // so this cannot swallow the close of a refused Origin, which never accepted and
    // so never sent a frame.)
    if (code === CLOSE_CODE_POLICY) {
      if (state.status === 'error' && state.message) return
      set({
        status: 'error',
        message: tr('editor.terminal.refused', {
          reason: reason || tr('editor.terminal.refusedFallback'),
        }),
      })
      return
    }
    if (code === CLOSE_CODE_CAPACITY) {
      set({
        status: 'error',
        message: reason || tr('editor.terminal.capacity'),
      })
      return
    }
    if (code === CLOSE_CODE_UNSUPPORTED) {
      set({
        status: 'error',
        message: reason || tr('editor.terminal.unsupported'),
      })
      return
    }
    // A clean `exit`/`kill` already left a specific reason here, and the server then
    // closes normally. Only an unexpected drop gets the generic line.
    if (state.status === 'open' || state.status === 'connecting') {
      set({ status: 'closed', message: tr('editor.terminal.closed') })
    }
  },
}))

/** The header's one line for a session that is not open: the reason it is not
 * there, which is also the cue that a manual New session brings one back. */
export function terminalBannerOf(state: TerminalSnapshot): string {
  return state.status === 'open' ? '' : state.message
}

/** Kill only makes sense with a live socket; New makes sense any time the pane is
 * not mid-handshake, since a connect tears down any old socket first. */
export function terminalActionsOf(state: TerminalSnapshot): {
  canKill: boolean
  canNew: boolean
} {
  return { canKill: state.status === 'open', canNew: state.status !== 'connecting' }
}
