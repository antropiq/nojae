// The session seam: one owner of *whether this tab may talk to the server*.
//
// The tab's signed-in belief used to be page-load state set by a successful
// login alone, so a tab that was already up could never learn it had been
// refused. The belief lives here instead: any part of the app that meets an
// identity refusal hands it to this seam, and every screen reads the same
// answer.
//
// While the tab is signed out, identity refusals are **dropped, not queued**:
// the sign-in screen is the surface, and a sentence gathered behind it would
// only be stale by the time anyone could act on it. A non-sign-in failure is
// never routed here — the server's sentence keeps surfacing in the place that
// owns it.
//
// The refusal itself never travels past this module: the seam holds the fact
// ("this tab is refused"), not the server's sentence, so no screen can paint
// it from here.

import { create } from 'zustand'

/** The WebSocket close code the server answers a signed-out handshake with. */
export const SIGN_OUT_CLOSE_CODE = 4401

interface SessionState {
  /** The login answered successfully; the cookie is set from now on. */
  signedIn: boolean
  /** The refreshed `requiresAuth` answer, when the app has asked. */
  requiresAuth: boolean | null
  /** True once the tab holds a refusal it acted on — the sign-out happened. */
  refused: boolean
  noteSignedIn: () => void
  noteRequiresAuth: (value: boolean | null) => void
  /** A 401 on a gated request. Returns whether the refusal is the session's to
   * act on: false only for the login's own answer, the form's refused-attempt
   * line. A refusal *after* the tab is already refused is still the session's —
   * it is simply not a second event. */
  noteIdentityRefusal: (url: string) => boolean
  /** The signed-out WebSocket close. */
  noteSignOutClose: () => void
  reset: () => void
}

/** The tab's session state, shared by every screen. */
export const useSessionStore = create<SessionState>()((set, get) => ({
  signedIn: false,
  requiresAuth: null,
  refused: false,
  // A successful sign-in answers the refusal: the tab may talk again.
  noteSignedIn: () => set({ signedIn: true, refused: false }),
  noteRequiresAuth: (value) => set({ requiresAuth: value }),
  noteIdentityRefusal: (url) => {
    // The login's own 401 is the form's refused-attempt line, never a session
    // event: the pair just typed is the login's business, and it keeps its own
    // sentence. This is the only case the refusal is *not* the session's.
    if (url.startsWith('/api/login')) return false
    // One sign-out is one event: the refusals that follow it are dropped too —
    // not re-routed as a second event, and never handed back as a sentence.
    if (!get().refused) set({ signedIn: false, refused: true })
    return true
  },
  noteSignOutClose: () => {
    if (get().refused) return
    set({ signedIn: false, refused: true })
  },
  reset: () => set({ signedIn: false, requiresAuth: null, refused: false }),
}))

/**
 * The one route for identity refusals (HTTP 401 on a gated request).
 *
 * Returns true for every 401 the session owns, so the caller drops it instead of
 * surfacing it — including the refusals that follow a sign-out already acted on.
 * False only for the login's own request, whose 401 is the form's
 * refused-attempt line and nothing more.
 */
export function routeIdentityRefusal(url: string): boolean {
  return useSessionStore.getState().noteIdentityRefusal(url)
}

/** The signed-out WebSocket close (4401): the seam's route, like the 401. */
export function routeSignOutClose(): void {
  useSessionStore.getState().noteSignOutClose()
}
