import { afterEach, describe, expect, it } from 'vitest'

import { i18n, setActiveLanguage } from '../src/shared/i18n'

// Two language switches can overlap: the older one is still loading its catalogue
// when the newer one is made. The UI must end on the language chosen **last**, not
// on the slower, older switch landing after it.

/** Hold one catalogue's registration behind a gate the case releases by hand. */
function gateCatalogue(code: string): { release: () => void; restore: () => void } {
  let releaseFn: () => void = () => undefined
  const gate = new Promise<void>((resolve) => void (releaseFn = resolve))
  const original = i18n.addResourceBundle.bind(i18n)
  i18n.addResourceBundle = (async (...args: Parameters<typeof original>) => {
    const result = await original(...args)
    if (args[0] === code) await gate
    return result
  }) as unknown as typeof original
  return {
    release: releaseFn,
    restore: () => {
      i18n.addResourceBundle = original
    },
  }
}

afterEach(async () => {
  // Leave the instance on English for the next suite.
  await i18n.changeLanguage('en')
})

describe('overlapping language switches', () => {
  it('a slower switch does not land after a newer one', async () => {
    const gate = gateCatalogue('fr')
    try {
      // The French switch starts and is held while its catalogue registers; the
      // German switch is made and completes while French is still loading.
      const french = setActiveLanguage('fr')
      await setActiveLanguage('de')
      expect(i18n.language).toBe('de')

      // French finishes loading: it must not land on top of the newer choice.
      gate.release()
      await french
      expect(i18n.language).toBe('de')
    } finally {
      gate.restore()
    }
  })
})
