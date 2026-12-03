import { describe, expect, it } from 'vitest'

import { theme } from '../src/app/theme'
import { colorRoles } from '../src/app/theme/roles'
import { solarizedDarkPalette } from '../src/app/theme/solarized'

describe('the theme', () => {
  it('carries both colour schemes', () => {
    expect(Object.keys(theme.colorSchemes ?? {})).toEqual(['light', 'dark'])

    // The light scheme is what MUI answers with nothing authored; the dark one is
    // Solarized, and the roles every surface reads must resolve to it.
    const light = theme.colorSchemes?.light?.palette
    expect(light?.mode).toBe('light')
    expect(light?.primary.main).toBe('#1976d2')
    expect(light?.background.default).toBe('#fff')
    expect(light?.divider).toBe('rgba(0, 0, 0, 0.12)')

    const dark = theme.colorSchemes?.dark?.palette
    expect(dark?.mode).toBe('dark')
    expect(dark?.primary.main).toBe(solarizedDarkPalette.primary.main)
    expect(dark?.background.default).toBe(solarizedDarkPalette.background.default)
    expect(dark?.text.primary).toBe(solarizedDarkPalette.text.primary)
    expect(dark?.divider).toBe(solarizedDarkPalette.divider)
  })

  it('gives the dark scheme two background tones, so a card sits above its page', () => {
    const background = theme.colorSchemes?.dark?.palette.background
    expect(background?.default).toBe('#002b36')
    expect(background?.paper).toBe('#073642')
  })

  it('keeps the dark scheme off the stock near-black', () => {
    expect(theme.colorSchemes?.dark?.palette.background.default).not.toBe('#121212')
  })

  it('switches schemes on the attribute the pre-paint script writes', () => {
    expect(theme.colorSchemeSelector).toBe('data-theme')
    expect(theme.getColorSchemeSelector('dark')).toContain('[data-theme="dark"]')
  })

})

describe('the colour roles', () => {
  it('resolves every role to a Material token variable', () => {
    for (const role of Object.keys(colorRoles) as (keyof typeof colorRoles)[]) {
      expect(theme.getCssVar(colorRoles[role])).toMatch(/^var\(--mui-palette-[a-z-]+\)$/)
    }
  })

  it('keeps a bad tool call and a connector failure on different roles', () => {
    expect(colorRoles.error).not.toBe(colorRoles.warning)
  })
})
