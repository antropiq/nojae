import { afterEach, describe, expect, it, vi } from 'vitest'

import { closestSupportedLanguage, resolveLanguage } from '../src/shared/i18n/language-resolution'
import { i18n } from '../src/shared/i18n'
import { bootstrapLanguage, useLanguageStore } from '../src/store/language'

// The startup rule and the preference round-trip: the pure resolution first,
// then the slice that reads and writes the install-scoped preference. The
// registry is stubbed to the three shipped codes so the rule can be exercised
// while only English exists.

vi.mock('../src/shared/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/i18n')>()
  return {
    ...actual,
    SHIPPED_LANGUAGES: [
      { code: 'en', name: 'English' },
      { code: 'fr', name: 'Français' },
      { code: 'de', name: 'Deutsch' },
    ],
  }
})

const SUPPORTED = ['en', 'fr', 'de']

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

/** The browser's own languages, most preferred first (navigator is not stubbable). */
function stubBrowserLanguages(languages: string[]): void {
  Object.defineProperty(window.navigator, 'languages', { value: languages, configurable: true })
}

/** Stub fetch for the preference pair, answering reads with `stored`. */
function stubPreference(stored: string | null): { writes: string[] } {
  const writes: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init: unknown) => {
      const href = String(url)
      if (href.includes('/api/preferences/language')) {
        if ((init as RequestInit | undefined)?.method === 'PUT') {
          const body = JSON.parse((init as RequestInit).body as string) as { language: string }
          writes.push(body.language)
          return jsonResponse({ language: body.language })
        }
        if (stored === null) throw new TypeError('Failed to fetch')
        return jsonResponse({ language: stored })
      }
      return jsonResponse({})
    }),
  )
  return { writes }
}

afterEach(() => {
  vi.unstubAllGlobals()
  useLanguageStore.setState({ preference: null, activeLanguage: 'en' })
  void i18n.changeLanguage('en')
})

describe('the resolution rule', () => {
  it('maps a browser language to the closest supported base code', () => {
    expect(closestSupportedLanguage('fr-FR', SUPPORTED)).toBe('fr')
    expect(closestSupportedLanguage('fr-CA', SUPPORTED)).toBe('fr')
    expect(closestSupportedLanguage('de', SUPPORTED)).toBe('de')
    expect(closestSupportedLanguage('it', SUPPORTED)).toBeNull()
  })

  it('lets a stored specific code win over the browser', () => {
    expect(resolveLanguage('de', ['fr-FR'], SUPPORTED, 'en')).toBe('de')
  })

  it('detects the browser when there is no preference or it is "auto"', () => {
    expect(resolveLanguage('auto', ['it', 'fr-CA'], SUPPORTED, 'en')).toBe('fr')
    expect(resolveLanguage(null, ['it'], SUPPORTED, 'en')).toBe('en')
  })

  it('falls back to the default for an unknown stored code', () => {
    expect(resolveLanguage('it', ['it'], SUPPORTED, 'en')).toBe('en')
  })
})

describe('the language slice', () => {
  it('resolves to the browser language when the read fails', async () => {
    stubPreference(null)
    stubBrowserLanguages(['fr-FR'])
    await useLanguageStore.getState().initialize()
    expect(useLanguageStore.getState().activeLanguage).toBe('fr')
    expect(i18n.language).toBe('fr')
  })

  it('round-trips an explicit choice to the backend and back', async () => {
    const { writes } = stubPreference('auto')
    await useLanguageStore.getState().initialize()
    await useLanguageStore.getState().selectLanguage('de')
    expect(writes).toEqual(['de'])
    expect(useLanguageStore.getState().activeLanguage).toBe('de')
    expect(i18n.language).toBe('de')

    const again = stubPreference('de')
    await useLanguageStore.getState().initialize()
    expect(useLanguageStore.getState()).toMatchObject({ preference: 'de', activeLanguage: 'de' })
    expect(again.writes).toEqual([])
  })
})

describe('the boot wait', () => {
  it('resolves once the read has answered, applying the stored language', async () => {
    stubPreference('de')
    await bootstrapLanguage()
    expect(useLanguageStore.getState().activeLanguage).toBe('de')
    expect(i18n.language).toBe('de')
  })

  it('answers within its budget when the backend never replies', async () => {
    // A request that hangs: the app must still be drawn, in the fallback language.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined)),
    )
    const startedAt = Date.now()
    await bootstrapLanguage(50)
    expect(Date.now() - startedAt).toBeLessThan(2000)
    expect(i18n.language).toBe('en')
  })

  it('applies a late answer as a switch would, after the budget expired', async () => {
    let release: (res: Response) => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve
          }),
      ),
    )
    await bootstrapLanguage(20)
    expect(i18n.language).toBe('en')

    release(jsonResponse({ language: 'de' }))
    await vi.waitFor(() => expect(i18n.language).toBe('de'))
  })
})
