// The startup language rule, as one pure function.
//
// Given the stored preference, the browser's languages and the supported set,
// it answers with one base code — so the rule is unit-testable on its own and
// the store stays a thin wrapper around it.

/** What the install may have stored: "auto" (follow the browser) or a code. */
export type StoredLanguagePreference = 'auto' | (string & {})

/** `fr-FR`, `fr-CA` and `fr` all answer with `fr`; nothing else is close. */
export function closestSupportedLanguage(
  browserLanguage: string,
  supported: readonly string[],
): string | null {
  const base = browserLanguage.toLowerCase().split('-')[0]
  if (!base) return null
  return supported.includes(base) ? base : null
}

/**
 * The resolved language, decided once:
 *
 * 1. a stored specific code wins — it must be one the app ships;
 * 2. otherwise the browser's languages are mapped to the closest supported
 *    one, in the browser's own preference order;
 * 3. otherwise English as the last resort.
 */
export function resolveLanguage(
  preference: StoredLanguagePreference | null,
  browserLanguages: readonly string[],
  supported: readonly string[],
  fallback: string,
): string {
  if (preference && preference !== 'auto' && supported.includes(preference)) return preference
  for (const language of browserLanguages) {
    const match = closestSupportedLanguage(language, supported)
    if (match) return match
  }
  return fallback
}

/** The browser's languages, most preferred first. */
export function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return []
  return navigator.languages?.length ? [...navigator.languages] : [navigator.language]
}
