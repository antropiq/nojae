// The sign-in gate's answer for this tab.
//
// The gate is on exactly when the run was booted with `--user` and `--password`.
// `GET /api/health` is the one read an unauthenticated tab is allowed, and its
// `requiresAuth` answers per caller: a refreshed tab carrying the month-long
// cookie reads `false` and never sees the login screen, so the cookie is the
// only thing this tab holds — never the credential itself.
//
// A successful `POST /api/login` sets the cookie the browser carries from then
// on; the screen's only job after that is to tell the hook the gate is
// answered, which re-asks health so every read of the app starts fresh.

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { apiSend } from '../../shared/api/client'
import { healthQuery } from '../../shared/api/queries'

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

/** The gate's state for this tab: whether a sign-in is asked for, whether this
 * tab has answered it, and the callback that records the answer.
 *
 * `requiresAuth` alone cannot tell a signed-out tab from a signed-in one — both
 * read the same open health probe — so the tab holds the answer itself. While
 * the read is in flight nothing is known, and the app renders as it always did:
 * a gated server's 401s answer themselves once the cookie lands. */
export function useSignInGate() {
  const health = useQuery(healthQuery())
  const queryClient = useQueryClient()
  const [signedIn, setSignedIn] = useState(false)
  const onSignedIn = () => {
    setSignedIn(true)
    void queryClient.invalidateQueries({ queryKey: ['health'] })
  }
  const required = health.data?.requiresAuth === true
  return { required, signedOut: required && !signedIn, onSignedIn }
}
