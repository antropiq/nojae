// The tab's session: one id per page load, minted by the server.
//
// The id names the caller, never a location: it is what lets two tabs on one
// folder each address their own reply. It is held **in memory only** — never in
// `sessionStorage`, `localStorage` or the URL — because the only thing it names
// is replies that die with the page, so nothing about it may outlive one.
//
// The mint is fetched once per page load, with **one retry** on a transport
// failure: a page that cannot send at all is a poor way to learn the network
// hiccupped. Past that the tab has no id, and a send is refused rather than
// posted unaddressed — fail closed and visible, and a reload is the fix.

import { fetchWithRetry } from './client'
import { tr } from '../i18n'

/** The header a tab names itself in, spelled here only. */
export const SESSION_HEADER = 'nojae-session-id'

/** The request headers that address this tab's reply. */
export function sessionHeaders(id: string): Record<string, string> {
  return { [SESSION_HEADER]: id }
}

/** What a tab with no id says instead of posting an unaddressed request. Read at
 * call time so a language switch renders the active catalogue. The header name
 * prefixes it: the sentence names which header went out unaddressed. */
export function sessionRefusal(): string {
  return `${SESSION_HEADER}: ${tr('shared.sessionRefusal')}`
}

// One page load, one id: nothing here is persisted, and a second window is a
// second page load, so it mints its own.
let id: string | null = null
let minting: Promise<string | null> | null = null

async function mint(): Promise<string | null> {
  let response: Response
  try {
    // The retry covers the failure kind only: a status is an answer, so the
    // budget is one attempt after the first and no more.
    response = await fetchWithRetry('/api/session', {}, { retries: 1 })
  } catch {
    return null
  }
  if (!response.ok) return null
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null
  return typeof body?.id === 'string' && body.id ? body.id : null
}

/** The mint, once per page load: a second caller joins the attempt in flight. */
export function mintTabSession(): Promise<string | null> {
  minting ??= mint()
  return minting
}

/**
 * This tab's id, waiting for the mint rather than going without the header.
 *
 * A mint that definitively failed answers null for the rest of the page's life:
 * there is no second chance and no id to fall back on.
 */
export async function tabSessionId(): Promise<string | null> {
  if (id) return id
  id = await mintTabSession()
  return id
}

/** Drop the held id and its mint: the next caller mints a fresh one.
 *
 * A sign-in is the moment this happens for a running tab — the id was minted
 * while the tab could not use it, so a turn sent after the sign-in must carry a
 * usable one. */
export function resetTabSession(): void {
  id = null
  minting = null
}
