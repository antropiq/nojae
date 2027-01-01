// The install's language preference: one read, one write, install-scoped.
//
// The value is "auto" (follow the browser) or a base language code. A write
// sends once and is answered with the value now stored, so the caller adopts
// that answer rather than the bytes it sent.

import { apiGet, apiSend } from './client'

const LANGUAGE_URL = '/api/preferences/language'

/** Read the stored preference; "auto" when the install never chose. */
export async function fetchLanguagePreference(): Promise<string> {
  const body = await apiGet<{ language: string }>(LANGUAGE_URL)
  return body.language
}

/** Store a preference and answer the value now stored. */
export async function saveLanguagePreference(language: string): Promise<string> {
  const body = await apiSend<{ language: string }>(LANGUAGE_URL, { language }, 'PUT')
  return body.language
}
