import { describe, expect, it } from 'vitest'

import { theme } from '../src/app/theme'
import { colorRoles } from '../src/app/theme/roles'

describe('the theme', () => {
  it('carries both colour schemes and no palette customisation', () => {
    expect(Object.keys(theme.colorSchemes ?? {})).toEqual(['light', 'dark'])

    // What MUI answers with nothing authored: the stock palettes.
    const stock = {
      light: { primary: '#1976d2', background: '#fff', divider: 'rgba(0, 0, 0, 0.12)' },
      dark: { primary: '#90caf9', background: '#121212', divider: 'rgba(255, 255, 255, 0.12)' },
    } as const

    for (const scheme of ['light', 'dark'] as const) {
      const palette = theme.colorSchemes?.[scheme]?.palette
      expect(palette?.mode).toBe(scheme)
      expect(palette?.primary.main).toBe(stock[scheme].primary)
      expect(palette?.background.default).toBe(stock[scheme].background)
      expect(palette?.background.paper).toBe(stock[scheme].background)
      expect(palette?.divider).toBe(stock[scheme].divider)
    }
  })

  it('switches schemes on the attribute the pre-paint script writes', () => {
    expect(theme.colorSchemeSelector).toBe('data-theme')
    expect(theme.getColorSchemeSelector('dark')).toContain('[data-theme="dark"]')
  })

  it('states the typography, shape and spacing the app is built on', () => {
    expect(theme.typography.fontFamily).toBe("'Inter', system-ui, sans-serif")
    expect(theme.typography.fontSize).toBe(14)
    expect(theme.shape.borderRadius).toBe(6)
    expect(theme.spacing(1)).toBe('var(--mui-spacing, 8px)')
  })

  it('keeps density a scale some surfaces opt into, not an app-wide unit', () => {
    expect(theme.density.rowHeight).toBeLessThan(theme.density.normalRowHeight)
    expect(theme.spacing(1)).toBe('var(--mui-spacing, 8px)')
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
