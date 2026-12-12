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

import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'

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

const catalogues = { en, fr, de, es }

/** The catalogue of a shipped language, loaded on demand. */
export async function loadLocale(code: string): Promise<void> {
  const catalogue = catalogues[code as keyof typeof catalogues]
  if (!catalogue) return
  await i18next.addResourceBundle(code, 'translation', catalogue, true, true)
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
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = code
  }
  if (code === i18next.language) return
  await loadLocale(code)
  await i18next.changeLanguage(code)
}