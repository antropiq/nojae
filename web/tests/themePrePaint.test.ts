import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveThemeChoice, THEME_ATTRIBUTE, THEME_STORAGE_KEY } from '../src/app/pre-paint'

type Listener = (event: { matches: boolean }) => void

/**
 * jsdom answers no `matchMedia`, and the theme resolution asks for it. `set`
 * changes what the OS prefers and notifies the listeners, which is the
 * live-follow behaviour.
 */
function stubMatchMedia(matches: boolean) {
  const listeners = new Set<Listener>()
  let current = matches
  window.matchMedia = (() => ({
    get matches() {
      return current
    },
    addEventListener: (_type: string, listener: Listener) => {
      listeners.add(listener)
    },
    removeEventListener: (_type: string, listener: Listener) => {
      listeners.delete(listener)
    },
  })) as unknown as typeof window.matchMedia

  return {
    set(value: boolean) {
      current = value
      listeners.forEach((listener) => listener({ matches: value }))
    },
  }
}

beforeEach(() => {
  window.localStorage.clear()
  stubMatchMedia(false)
})

describe('the theme choice before first paint', () => {
  it('follows the OS preference while nothing is stored', () => {
    expect(resolveThemeChoice()).toBe('light')
    stubMatchMedia(true)
    expect(resolveThemeChoice()).toBe('dark')
  })

  it('lets the stored choice win over the OS preference', () => {
    stubMatchMedia(true)
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    expect(resolveThemeChoice()).toBe('light')

    stubMatchMedia(false)
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    expect(resolveThemeChoice()).toBe('dark')
  })

  it('ignores a stored value that is not a theme', () => {
    stubMatchMedia(true)
    window.localStorage.setItem(THEME_STORAGE_KEY, 'blue')
    expect(resolveThemeChoice()).toBe('dark')
  })

  it('still answers when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage is disabled')
    })
    stubMatchMedia(true)
    expect(resolveThemeChoice()).toBe('dark')
  })

  it('falls back to light when the browser cannot answer the preference', () => {
    // Without the guard, a missing matchMedia would throw before anything is
    // painted.
    window.matchMedia = undefined as unknown as typeof window.matchMedia
    expect(resolveThemeChoice()).toBe('light')
  })

  it('names the key and the attribute the inline script writes', () => {
    expect(THEME_STORAGE_KEY).toBe('nojae:theme')
    expect(THEME_ATTRIBUTE).toBe('data-theme')
  })
})
