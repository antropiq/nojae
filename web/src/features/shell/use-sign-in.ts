// The sign-in gate's answer for this tab, read from the shared session seam.
//
// The gate is on exactly when the run was booted with `--user` and `--password`.
// `GET /api/health` is the one read an unauthenticated tab is allowed, and its
// `requiresAuth` answers per caller: a refreshed tab carrying the month-long
// cookie reads `false` and never sees the login screen, so the cookie is the
// only thing this tab holds — never the credential itself.
//
// The belief itself lives in `shared/api/session-seam`: a 401 on any gated
// request reaches the seam and the tab learns it is signed out, and a
// successful `POST /api/login` re-asks everything the sign-out refused.

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'

import { queryClient } from '../../app/query-client'
import { retryOwedLotRelease } from '../../store/batch'
import { apiSend } from '../../shared/api/client'
import { agentsQuery, configQuery, healthQuery } from '../../shared/api/queries'
import { useSessionStore } from '../../shared/api/session-seam'
import { mintTabSession, resetTabSession } from '../../shared/api/tab-session'
import { promptHelpersQuery } from '../../store/prompt-helpers'
import { loadWorkspace } from '../../store/workspace'

/** The login route, spelled here and on the server only. */
export const LOGIN_ROUTE = '/api/login'

/** What the sign-in screen posts. */
export interface LoginBody {
  user: string
  password: string
}

export function postLogin(body: LoginBody): Promise<unknown> {
  return apiSend(LOGIN_ROUTE, body)
}

/** The recovery half of a sign-in: the seam records the success so the gate
 * reads answered, the tab's session id is re-minted, and every read the
 * sign-out had refused is asked again, so the app returns whole. */
// A re-ask that may still be refused answers nothing here: the read owns its
// own line, and an unobserved rejection is not a sentence for any of them.
const reask = (read: Promise<unknown>) => {
  read.catch(() => {})
}

export function completeSignIn(): Promise<void> {
  useSessionStore.getState().noteSignedIn()
  // The id was minted while the tab could not use it: drop it first so the
  // re-mint below mints a fresh one for the turn that follows.
  resetTabSession()
  // The cache must not hold the refusals the sign-out left in it: the reads
  // the tab had been refused on are asked again — the gate, the install's
  // catalogue and rows, and the tab's folder — with the cookie now in place,
  // so the app returns whole without a reload.
  void queryClient.invalidateQueries()
  // A stopped lot's owed folder-slot release is re-asked once, here: a sign-out
  // that refused the release must not leave the folder refusing the next launch.
  // Returned so a caller that must observe the re-ask can await it.
  const owed = retryOwedLotRelease()
  reask(mintTabSession())
  reask(queryClient.fetchQuery(healthQuery()))
  reask(queryClient.fetchQuery(configQuery()))
  reask(queryClient.fetchQuery(agentsQuery()))
  reask(queryClient.fetchQuery(promptHelpersQuery()))
  reask(loadWorkspace())
  // Awaited by the caller so a re-ask that may still be refused is observed
  // where it runs; the re-ask itself owns its own failure.
  return owed
}

/** The gate's state for this tab, read from the shared session seam: whether
 * a sign-in is asked for, whether this tab is refused, and the callback that
 * records a successful login.
 *
 * `requiresAuth` alone cannot tell a signed-out tab from a signed-in one — both
 * read the same open health probe — so the tab holds the answer itself. While
 * the probe's answer is unknown nothing is refused and the app renders as it
 * always did; the probe is polled, so a refreshed answer reaches every screen.
 */
export function useSignInGate() {
  const health = useQuery(healthQuery())
  const requiresAuth = health.data?.requiresAuth
  const signedIn = useSessionStore((s) => s.signedIn)
  const refused = useSessionStore((s) => s.refused)
  const required = requiresAuth === true

  // A refreshed probe answer belongs to the seam too.
  useEffect(() => {
    if (requiresAuth !== undefined) useSessionStore.getState().noteRequiresAuth(requiresAuth)
  }, [requiresAuth])

  // The seam is the discovery of sign-out: a refused tab is signed out whatever
  // the probe last said, and the poll re-asks it either way.
  const signedOut = refused || (required && !signedIn)
  return { required, signedOut, onSignedIn: completeSignIn }
}
