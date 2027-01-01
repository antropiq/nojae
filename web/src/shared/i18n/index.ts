// The i18n instance: i18next initialised with English as default and fallback,
// so a missing key falls back to English and a raw key is never shown.
//
// SHIPPED_LANGUAGES is the single registry of languages the app ships: adding a
// language is one catalogue file in locales/ plus one line here. The Settings
// Language tab enumerates this registry.

import i18next from 'i18next'
import type { TOptions } from 'i18next'
import { initReactI18next, setI18n, useTranslation } from 'react-i18next'

import type { TFunction } from 'i18next'

// English is the fallback and is bundled statically so the first paint never
// waits on a network round-trip. The other catalogues are imported on demand —
// a user who never leaves English never downloads them.
import en from './locales/en.json'

export { useTranslation }

export type TranslationText = { key: string; options?: Record<string, unknown> }

/** Translate a catalogue entry (key + interpolation values) with the `t` a
 * component holds, so an optional options object types cleanly. */
export function trText(t: TFunction<'translation'>, text: TranslationText): string {
  return t(text.key, (text.options ?? {}) as TOptions)
}

/** Translate outside a component — a store or a pure module's one way to reach
 * the active catalogue. The instance is module-owned, so no provider is needed. */
export function tr(key: string, options?: Record<string, unknown>): string {
  return i18next.t(key, (options ?? {}) as TOptions)
}

export {
  browserLanguages,
  closestSupportedLanguage,
  resolveLanguage,
  type StoredLanguagePreference,
} from './language-resolution'

/** Base locale code → the language's name in its own language. */
export const SHIPPED_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
] as const

export const DEFAULT_LANGUAGE = 'en'

/** The non-English catalogues, imported on demand and cached so a repeat switch
 * to a language already loaded does not fetch it again. English is bundled and
 * never appears here. */
const lazyCatalogues: Record<string, () => Promise<{ default: Record<string, unknown> }>> = {
  fr: () => import('./locales/fr.json'),
  de: () => import('./locales/de.json'),
  es: () => import('./locales/es.json'),
}

/** Catalogues already registered with i18next, so a switch back to a language
 * the session has already loaded is a no-op rather than a re-import. */
const loaded = new Set<string>([DEFAULT_LANGUAGE])

/** The language the most recent `setActiveLanguage` call asked for. Loading a
 * catalogue is asynchronous, so a switch started while one is loading must win:
 * the slower, older switch then drops its own change instead of landing the
 * language nobody chose last. */
let latestRequested = DEFAULT_LANGUAGE

/** The catalogue of a shipped language, loaded on demand. */
export async function loadLocale(code: string): Promise<void> {
  if (loaded.has(code)) return
  const load = lazyCatalogues[code]
  if (!load) return
  const catalogue = (await load()).default
  await i18next.addResourceBundle(code, 'translation', catalogue, true, true)
  loaded.add(code)
}

// Synchronous init: the English catalogue is bundled, so it is ready before the
// first render and the app can be drawn immediately.
i18next.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: DEFAULT_LANGUAGE,
  fallbackLng: DEFAULT_LANGUAGE,
  load: 'currentOnly',
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
})

export const i18n = i18next

// The instance react-i18next falls back to when no provider is mounted.
setI18n(i18next)

/** Make `code` the active language, loading its catalogue if needed.
 *
 * The document's `lang` travels with it: a reader, hyphenation and spell-check
 * all follow that attribute, so it must say the language the text is in even
 * when the catalogue was already active and there is nothing to change. */
export async function setActiveLanguage(code: string): Promise<void> {
  latestRequested = code
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = code
  }
  if (code === i18next.language) return
  await loadLocale(code)
  // A newer switch asked for a different language while this catalogue loaded:
  // applying this one now would land the stale language after the newer one.
  if (latestRequested !== code) return
  await i18next.changeLanguage(code)
}
