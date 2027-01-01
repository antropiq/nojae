import { describe, expect, it } from 'vitest'

import { SHIPPED_LANGUAGES } from '../src/shared/i18n'
import en from '../src/shared/i18n/locales/en.json'

// The shipped catalogues hold the same shape as the English reference: every
// language carries every key, and interpolates the same parameters. A gap here
// would silently fall back to English on screen, so it is checked against the
// registry rather than against a hardcoded language list.

/** Every leaf key of a catalogue, dotted, and the parameters it interpolates. */
function leaves(value: unknown, prefix = ''): Map<string, string[]> {
  const found = new Map<string, string[]>()
  if (typeof value !== 'object' || value === null) return found
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof child === 'object' && child !== null) {
      for (const [leaf, params] of leaves(child, path)) found.set(leaf, params)
    } else {
      found.set(
        path,
        [...String(child).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? ''),
      )
    }
  }
  return found
}

/** The parameters as a comparable string — order carries no meaning. */
function sorted(params: string[]): string {
  return [...params].sort().join()
}

const reference = leaves(en)

type LanguageCode = (typeof SHIPPED_LANGUAGES)[number]['code']

/** The maximise mark's verb, per shipped language — the reset must not share it. */
const RESTORE_VERBS: Record<LanguageCode, string> = {
  en: 'Restore',
  fr: 'Restaurer',
  de: 'wiederherstellen',
  es: 'Restaurar',
}

describe('every shipped catalogue holds the reference shape', () => {
  it.each(SHIPPED_LANGUAGES)('$code carries every English key', async ({ code }) => {
    const catalogue = leaves((await import(`./../src/shared/i18n/locales/${code}.json`)).default)
    const missing = [...reference.keys()].filter((key) => !catalogue.has(key))
    expect(missing, `${code} is missing keys`).toEqual([])
  })

  it.each(SHIPPED_LANGUAGES)('$code interpolates the same parameters', async ({ code }) => {
    const catalogue = leaves((await import(`./../src/shared/i18n/locales/${code}.json`)).default)
    const mismatched = [...reference.entries()]
      .filter(([key]) => catalogue.has(key))
      .filter(([key, params]) => sorted(catalogue.get(key)!) !== sorted(params))
      .map(([key]) => key)
    expect(mismatched, `${code} interpolates different parameters`).toEqual([])
  })
})

describe('the text-size marks keep their wording apart', () => {
  // Two marks share the 12 px gutter: they must not answer to the same verb, and
  // the busy lock must be the same sentence the live view already uses.
  it.each(SHIPPED_LANGUAGES)('$code locks for busy on the live view sentence', async ({ code }) => {
    const gutter = (await import(`./../src/shared/i18n/locales/${code}.json`)).default.workbench
      .focusGutter
    expect(gutter.textLockedBusyTitle).toBe(gutter.liveLockedTitle)
  })

  it.each(SHIPPED_LANGUAGES)('$code never says "restore" for the reset', async ({ code }) => {
    const gutter = (await import(`./../src/shared/i18n/locales/${code}.json`)).default.workbench
      .focusGutter
    const reset = `${gutter.textResetLabel} ${gutter.textResetTitle}`
    expect(reset.toLowerCase(), `${code} reset wording`).not.toContain(
      RESTORE_VERBS[code].toLowerCase(),
    )
  })
})
