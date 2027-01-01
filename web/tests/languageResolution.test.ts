import { describe, expect, it } from 'vitest'

import { browserLanguages, resolveLanguage } from '../src/shared/i18n/language-resolution'

// The startup resolution rule, exercised through the browser's languages the
// way the app feeds it — the acceptance criteria of the feature spec, one
// case per criterion, plus the fallbacks.

const SUPPORTED = ['en', 'fr', 'de']

describe('browser-language detection', () => {
  it('maps a browser language to the closest supported base code', () => {
    expect(resolveLanguage(null, ['fr-FR'], SUPPORTED, 'en')).toBe('fr')
    expect(resolveLanguage('auto', ['fr-CA'], SUPPORTED, 'en')).toBe('fr')
  })

  it('falls back to English for an unsupported browser language', () => {
    expect(resolveLanguage(null, ['it', 'it-IT'], SUPPORTED, 'en')).toBe('en')
  })

  it('falls back to English when nothing is resolvable', () => {
    expect(resolveLanguage(null, [], SUPPORTED, 'en')).toBe('en')
    expect(resolveLanguage('auto', ['it'], SUPPORTED, 'en')).toBe('en')
  })

  it('reports the browser languages, most preferred first', () => {
    Object.defineProperty(window.navigator, 'languages', {
      value: ['fr-FR', 'fr'],
      configurable: true,
    })
    expect(browserLanguages()).toEqual(['fr-FR', 'fr'])
  })
})
