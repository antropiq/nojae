// The language slice: the stored preference, the resolved active language, and
// the one verb that changes both.
//
// The preference is install-scoped — the backend's settings store, not this
// tab's localStorage — so it survives reopening the app and pointing a tab at
// another folder. The startup rule (stored code first, browser detection
// second, English last) is the pure module in `shared/i18n`; the resolved
// language is decided once per launch and never re-evaluated mid-session by
// itself: an explicit user switch is the only thing that changes it in-session.

import { create } from 'zustand'

import {
  DEFAULT_LANGUAGE,
  SHIPPED_LANGUAGES,
  browserLanguages,
  resolveLanguage,
  setActiveLanguage,
  type StoredLanguagePreference,
} from '../shared/i18n'
import { fetchLanguagePreference, saveLanguagePreference } from '../shared/api/preferences'

const SUPPORTED_LANGUAGES: readonly string[] = SHIPPED_LANGUAGES.map((entry) => entry.code)

/** How long startup may wait for the preference read before drawing the app.
 *
 * The read carries no timeout of its own, so a backend that accepts the
 * connection and never answers would otherwise hold the first render. */
const BOOT_LANGUAGE_BUDGET_MS = 2000

export interface LanguageState {
  /** What the install stores: "auto" or a base code. Null until the boot read answers. */
  preference: StoredLanguagePreference | null
  /** The language the app is drawn in, decided at startup and applied to i18next. */
  activeLanguage: string

  /** Startup: read the preference (a failure falls back to the rule), resolve
   * the language once, and apply it to i18next. */
  initialize: () => Promise<void>
  /** An explicit user switch: persist the choice and apply it immediately.
   * "auto" persists as a choice and is applied to i18next right away; a
   * specific code applies immediately and wins on the next launch too. */
  selectLanguage: (language: StoredLanguagePreference) => Promise<void>
}

/** The newest change that has been *started*, so a slow one cannot land after a
 * newer one and leave the UI on a language nobody chose. */
let started = 0

export const useLanguageStore = create<LanguageState>()((set) => ({
  preference: null,
  activeLanguage: DEFAULT_LANGUAGE,

  initialize: async () => {
    const version = ++started
    let preference: StoredLanguagePreference
    try {
      preference = (await fetchLanguagePreference()) as StoredLanguagePreference
    } catch {
      // An absent or refused read is not a failure of the app: fall back to
      // the startup rule as if nothing had been stored.
      preference = 'auto'
    }
    // A switch made while the read was in flight is the newer word: the read
    // answers with what was stored before it, so it must not overwrite it.
    if (version < started) return
    const language = resolveLanguage(
      preference,
      browserLanguages(),
      SUPPORTED_LANGUAGES,
      DEFAULT_LANGUAGE,
    )
    set({ preference, activeLanguage: language })
    await setActiveLanguage(language)
  },

  selectLanguage: async (language) => {
    const version = ++started
    set({ preference: language })
    // A refused write yields null: the switch still applies in-session, and the
    // next launch reads the store again and corrects itself if it never landed.
    const stored = await saveLanguagePreference(language).catch(() => null)
    // A newer switch started after this one: this answer is stale, and neither
    // the preference nor the language may be written over the newer choice.
    if (version < started) return
    // The stored answer is adopted wholesale; the resolved language is never
    // re-evaluated here, so "auto" re-enables detection on the next launch.
    if (stored !== null && (stored === 'auto' || SUPPORTED_LANGUAGES.includes(stored))) {
      set({ preference: stored as StoredLanguagePreference })
    }
    // The stored answer wins when it came back; a refused write keeps the
    // choice the user just made.
    const resolved = resolveLanguage(
      stored ?? language,
      browserLanguages(),
      SUPPORTED_LANGUAGES,
      DEFAULT_LANGUAGE,
    )
    set({ activeLanguage: resolved })
    await setActiveLanguage(resolved)
  },
}))

/** Resolve and apply the language at startup, once, before the app renders.
 * Never rejects: a failed read falls back to the startup rule.
 *
 * It answers by `budgetMs` at the latest, so first paint never waits on a dead
 * backend. A read that answers after the budget is not dropped: it still
 * applies its language, the app just redrawing like any switch does.
 * A budget of 0 waits for the read alone. */
export function bootstrapLanguage(budgetMs: number = BOOT_LANGUAGE_BUDGET_MS): Promise<void> {
  const boot = useLanguageStore
    .getState()
    .initialize()
    .catch(() => undefined)
  if (budgetMs <= 0) return boot
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, budgetMs)
    // The read answered first: no timer is left to wait for.
    void boot.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}
