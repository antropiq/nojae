import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

import { LanguageSection } from '../src/features/settings/SettingsDialog/LanguageSection'
import { Providers } from '../src/app/providers'
import { i18n, loadLocale, setActiveLanguage } from '../src/shared/i18n'
import de from '../src/shared/i18n/locales/de.json'
import { noBufferText } from '../src/store/editor-status'
import { failureEndpointSentence, setMeUpLabel } from '../src/shared/domain/wizard-rules'
import { noModelLabel } from '../src/shared/domain/agent-rules'
import {
  sessionFileDeletedHint,
  sessionFileDeletedMarker,
} from '../src/features/workbench/status/session-file-destination'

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
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response),
  )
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
    ;(i18n.store as unknown as { data: Record<string, unknown> }).data.de = {
      translation: deCatalogue,
    }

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

describe('sentences reached outside a render', () => {
  // These live in stores and pure rule modules, so they are read when the
  // sentence is asked for — never captured once at import. A module-level
  // constant would keep answering in the language that was active when the
  // module graph loaded, whatever the user then chose.
  const sentences = [noBufferText, setMeUpLabel, noModelLabel, failureEndpointSentence]

  it('answers in the language active when the sentence is asked for', async () => {
    const english = sentences.map((say) => say())

    await switchTo('fr')
    // A frozen-at-import constant would still answer with the English string,
    // and a broken lookup would answer with the key: both are refused here.
    sentences.forEach((say, index) => {
      const french = say()
      expect(french).not.toBe(english[index])
      expect(french).not.toMatch(/^(editor|settings|agents)\./)
    })

    await switchTo('en')
    expect(sentences.map((say) => say())).toEqual(english)
  })

  it('keeps the deleted hint built from the marker after a switch', async () => {
    await switchTo('fr')
    expect(sessionFileDeletedHint()).toContain(sessionFileDeletedMarker())
  })
})

describe('the document language', () => {
  it('travels with the active language, so a reader gets the text language', async () => {
    await act(async () => setActiveLanguage('de'))
    expect(document.documentElement.lang).toBe('de')
    await act(async () => setActiveLanguage('en'))
    expect(document.documentElement.lang).toBe('en')
  })
})
