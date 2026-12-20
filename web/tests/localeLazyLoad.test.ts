import { afterEach, describe, expect, it } from 'vitest'

import { i18n, loadLocale } from '../src/shared/i18n'

// Catalogues other than English are loaded on demand, not bundled into the first
// paint: a language's resources are absent from i18next until `loadLocale` asks
// for them, and present afterwards. English is the bundled fallback and is always
// there.

/** Whether a language's translation resources are registered with i18next. */
function hasResources(code: string): boolean {
  const data = (i18n.store as unknown as { data: Record<string, unknown> }).data
  return Boolean((data[code] as { translation?: unknown } | undefined)?.translation)
}

afterEach(async () => {
  // Leave the instance on English for the next suite.
  await i18n.changeLanguage('en')
})

describe('non-English catalogues load on demand', () => {
  it('registers a catalogue only after loadLocale is called', async () => {
    // Start from a clean slate for this language.
    await i18n.removeResourceBundle('es', 'translation')
    expect(hasResources('es')).toBe(false)

    await loadLocale('es')

    expect(hasResources('es')).toBe(true)
  })

  it('keeps English available without any load', () => {
    expect(hasResources('en')).toBe(true)
  })
})
