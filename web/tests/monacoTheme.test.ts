import { describe, expect, it } from 'vitest'

// The derived scheme, run through the **real** Monaco theme service.
//
// The recorded fake can assert what the pane handed over; it cannot tell whether Monaco
// accepted it. Two of the three failure modes here are silent in the browser and one is
// not:
//
//   * a token colour the colour map cannot parse throws inside the theme service, so
//     `colorize` — which reads the map — is the cheapest way to see it;
//   * a colour-map entry `Color.fromHex` cannot parse does **not** throw: it becomes red,
//     one wrong colour inside an otherwise correct scheme. That is why the values are
//     normalised before they are handed over, and why both shapes are asserted here.
//   * `defineTheme` rejects an illegal name or base outright, which a fake never checks.
//
// The standalone build reads `matchMedia` at module scope, hence the shim before the
// import — the same shape `monacoLanguageMap.test.ts` uses.
window.matchMedia =
  window.matchMedia ??
  (((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia)

const monaco = await import('monaco-editor')

import {
  MONACO_DARK_THEME,
  MONACO_LIGHT_THEME,
  applyMonacoTheme,
  monacoRoleColor,
} from '../src/features/editor/monaco-theme'
import { THEME_ATTRIBUTE } from '../src/app/pre-paint'
import type { ColorRole } from '../src/app/theme/roles'

const ROLES: ColorRole[] = [
  'primary',
  'success',
  'error',
  'warning',
  'info',
  'surface',
  'raised',
  'text',
  'textMuted',
  'border',
]

describe('the derived scheme through the real theme service', () => {
  it('defines both schemes without a complaint about name or base', () => {
    expect(() => applyMonacoTheme()).not.toThrow()
  })

  it('leaves a colour map Monaco can build tokens against', async () => {
    applyMonacoTheme()
    const source = 'def greet(name):\n    return f"hi {name}"\n'
    const [themed, plain] = await Promise.all([
      monaco.editor.colorize(source, 'python', {}),
      monaco.editor.colorize(source, 'plaintext', {}),
    ])

    // The grammar still splits the source — a colour map that failed to build would have
    // thrown before this point, and one that lost every rule would colour all of it the
    // same way plaintext does.
    const classesOf = (html: string) => new Set(html.match(/\bmtk\d+\b/g) ?? [])
    expect(classesOf(plain).size).toBe(1)
    expect(classesOf(themed).size).toBeGreaterThan(1)
  })

  // The parse trap: `Color.fromHex` answers red for anything it cannot read, so a raw
  // `rgba(...)` from Material's palette would land as a red surface somewhere in the
  // editor and pass every other check.
  it('hands Monaco only values its own colour parser reads', () => {
    for (const role of ROLES) {
      expect(monacoRoleColor(role), `${role} is not a hex colour`).toMatch(
        /^#[0-9a-f]{6}([0-9a-f]{2})?$/,
      )
    }
  })

  // The scheme the pane is created with follows the attribute, and the two registered
  // names are the app's own — never a built-in one.
  it('answers with the app scheme for the scheme the document is on', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    expect(applyMonacoTheme()).toBeUndefined()
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    expect(applyMonacoTheme()).toBeUndefined()
    expect(MONACO_LIGHT_THEME).not.toBe('vs')
    expect(MONACO_DARK_THEME).not.toBe('vs-dark')
    document.documentElement.removeAttribute(THEME_ATTRIBUTE)
  })
})
