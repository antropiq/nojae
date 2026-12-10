import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

import { LanguageSection } from '../src/features/settings/SettingsDialog/LanguageSection'
import { Providers } from '../src/app/providers'
import { i18n, loadLocale } from '../src/shared/i18n'
import de from '../src/shared/i18n/locales/de.json'

// The language switch, end to end at the interface level: one section mounted
// for real, and the wording it draws checked in English, French, German — and
// again after a key is removed from a catalogue, which must fall back to the
// English string and never to the raw key.

/** The component under test, mounted the way the app mounts it. */
function mountSurface(): void {
  render(
    <Providers>
      <LanguageSection />
    </Providers>,
  )
}

/** Switch the active language: the catalogue is loaded, then it is applied. */
async function switchTo(code: string): Promise<void> {
  await act(async () => {
    await loadLocale(code)
    await i18n.changeLanguage(code)
  })
}

beforeEach(() => {
  // No backend in this suite: the section only reads the catalogue.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response))
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  // Restore the German catalogue a case may have altered, on English.
  await act(async () => {
    await i18n.removeResourceBundle('de', 'translation')
    await loadLocale('de')
    await i18n.changeLanguage('en')
  })
})

describe('switching the language re-renders the interface text', () => {
  it('draws the "Auto (browser)" option in each shipped language, immediately', async () => {
    mountSurface()
    expect(screen.getByText('Auto (browser)')).toBeInTheDocument()

    await switchTo('fr')
    expect(screen.getByText('Auto (navigateur)')).toBeInTheDocument()
    expect(screen.queryByText('Auto (browser)')).not.toBeInTheDocument()

    await switchTo('de')
    expect(screen.getByText('Auto (Browser)')).toBeInTheDocument()
    expect(screen.queryByText('Auto (navigateur)')).not.toBeInTheDocument()

    await switchTo('es')
    expect(screen.getByText('Auto (navegador)')).toBeInTheDocument()
    expect(screen.queryByText('Auto (Browser)')).not.toBeInTheDocument()
  })
})

describe('a missing key in a non-English catalogue', () => {
  it('falls back to the English string and never displays the raw key', async () => {
    // The German catalogue with this one key dropped, exactly as deleting the
    // line from de.json would. The copy keeps the shared module instance intact.
    const deCatalogue = JSON.parse(JSON.stringify(de)) as {
      settings: { language: Record<string, string> }
    }
    delete deCatalogue.settings.language.groupAria
    ;(i18n.store as unknown as { data: Record<string, unknown> }).data.de = { translation: deCatalogue }

    await act(async () => {
      await i18n.changeLanguage('de')
    })

    mountSurface()

    // The missing key falls back to the English string, silently: the group's
    // accessible name is the English "App language", not the German one.
    expect(screen.getByRole('radiogroup')).toHaveAccessibleName('App language')
    // Every other German string is untouched.
    expect(screen.getByText('Auto (Browser)')).toBeInTheDocument()
    // The raw key is never on screen.
    expect(document.body.textContent).not.toContain('settings.language.')
  })
})