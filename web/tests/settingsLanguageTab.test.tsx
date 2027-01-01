import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { SHIPPED_LANGUAGES, i18n } from '../src/shared/i18n'
import { useLanguageStore } from '../src/store/language'
import { useSettingsStore } from '../src/store/settings'
import { jsonResponse, resetSettings, stubSettingsRoutes } from './support/settings-harness'

// ---------------------------------------------------------------------------
// The Settings dialog's Language tab, mounted for real.
//
// The tab is a pick-list over the **shipped-language registry** — "Auto
// (browser)" plus every entry the registry carries, each in its own name — and
// choosing one goes through the language slice: the preference is persisted and
// the whole app switches over without a reload. The registry is stubbed to the
// three shipped codes so the list can be checked while only English exists.
// ---------------------------------------------------------------------------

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

/** Stub the preference pair on top of the settings routes, recording writes. */
function stubPreference(stored: string | null): { writes: string[] } {
  const writes: string[] = []
  const inner = vi.fn(async (url: unknown, init?: RequestInit) => {
    const href = String(url)
    if (href.includes('/api/preferences/language')) {
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body as string) as { language: string }
        writes.push(body.language)
        return jsonResponse({ language: body.language })
      }
      if (stored === null) throw new TypeError('Failed to fetch')
      return jsonResponse({ language: stored })
    }
    return jsonResponse({})
  })
  vi.stubGlobal('fetch', inner)
  stubSettingsRoutes()
  // The settings stub replaced fetch, so the preference mock wraps **it** and
  // every other route still falls through to the settings routes.
  const settingsFetch = globalThis.fetch
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const href = String(url)
      if (href.includes('/api/preferences/language')) return inner(url, init)
      return settingsFetch(url as string, init)
    }),
  )
  return { writes }
}

let writes: string[] = []

/** The dialog, opened on the Language tab. */
function mountLanguageTab(): void {
  render(
    <Providers>
      <SettingsDialog />
    </Providers>,
  )
  act(() => {
    useSettingsStore.getState().openDialog()
    useSettingsStore.getState().setSection('language')
  })
}

// The catalogue load is a dynamic import, which resolves on the macrotask queue
// (the module loader's own scheduling), not the microtask queue. Yield to real
// timers inside `act` so the import and the language change it feeds both land,
// however the run is scheduled.
function macrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await macrotask()
    })
  }
}

/** The option rows, as `[testid, label]`. */
function options(): [string, string][] {
  const section = document.querySelector('[data-testid="settings-language"]')
  if (!section) return []
  return [...section.querySelectorAll('[data-testid^="language-option-"]')].map((label) => [
    label.getAttribute('data-testid') ?? '',
    label.textContent ?? '',
  ])
}

/** The option whose radio is checked. */
function checked(): string[] {
  return [
    ...document.querySelectorAll(
      '[data-testid="settings-language"] [data-testid^="language-option-"]',
    ),
  ]
    .filter((label) => (label.querySelector('input') as HTMLInputElement).checked)
    .map((label) => label.getAttribute('data-testid') ?? '')
}

/** Pick an option by its code ("auto" for the browser option). */
async function pick(code: string): Promise<void> {
  const input = document.querySelector(
    `[data-testid="language-option-${code}"] input`,
  ) as HTMLInputElement
  await act(async () => {
    fireEvent.click(input)
  })
  await flush()
}

beforeEach(() => {
  resetSettings()
  writes = stubPreference('auto').writes
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  useLanguageStore.setState({ preference: null, activeLanguage: 'en' })
  // Reset i18next too: a selection made here leaves it on the chosen language,
  // and the slice never re-evaluates on its own.
  await i18n.changeLanguage('en')
})

describe('the option list', () => {
  it('lists "Auto (browser)" plus every shipped language, by its own name', async () => {
    mountLanguageTab()
    await flush()

    const expected: [string, string][] = [
      ['language-option-auto', 'Auto (browser)'],
      ...SHIPPED_LANGUAGES.map(
        (entry) => [`language-option-${entry.code}`, entry.name] as [string, string],
      ),
    ]
    expect(options()).toEqual(expected)
  })

  it('marks the stored preference as the current choice', async () => {
    mountLanguageTab()
    await flush()
    expect(checked()).toEqual(['language-option-auto'])

    await pick('fr')
    expect(checked()).toEqual(['language-option-fr'])
  })
})

describe('choosing a language', () => {
  it('persists the choice and switches the app over without a reload', async () => {
    mountLanguageTab()
    await flush()

    await pick('de')

    expect(writes).toEqual(['de'])
    expect(useLanguageStore.getState().activeLanguage).toBe('de')
    expect(i18n.language).toBe('de')
  })

  it('"Auto (browser)" persists "auto" and re-enables detection', async () => {
    mountLanguageTab()
    await flush()

    await pick('en')
    await pick('auto')

    expect(writes).toEqual(['en', 'auto'])
    expect(useLanguageStore.getState().preference).toBe('auto')
    expect(useLanguageStore.getState().activeLanguage).toBe('en')
  })
})
