import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { THEME_ATTRIBUTE, THEME_STORAGE_KEY } from '../src/app/pre-paint'
import { stubAudioPlayback } from './support/audio-stub'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

// The shell carries the session-sound toggle, whose autoplay unlock reaches for
// a media element on the first click. jsdom has no media playback.
beforeEach(() => {
  stubAudioPlayback()
})

// jsdom answers no `matchMedia`, and the colour-scheme provider asks for one.
// In the browser that question is answered by the OS; the inline script in
// `index.html` is what paints the attribute before the bundle runs.
function stubMatchMedia(prefersDark: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('dark') && prefersDark,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

function attributeValue(): string | null {
  return document.documentElement.getAttribute(THEME_ATTRIBUTE)
}

describe('the theme toggle', () => {
  it('flips the scheme without a reload and remembers the choice', async () => {
    window.localStorage.clear()
    stubMatchMedia(false)
    render(
      <Providers>
        <App />
      </Providers>,
    )

    const toggle = screen.getByTestId('theme-toggle')
    await waitFor(() => expect(attributeValue()).toBe('light'))
    expect(toggle).toHaveAttribute('aria-label', 'Switch to dark theme')

    await userEvent.click(toggle)
    await waitFor(() => expect(attributeValue()).toBe('dark'))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(screen.getByTestId('theme-toggle')).toHaveAttribute(
      'aria-label',
      'Switch to light theme',
    )

    await userEvent.click(screen.getByTestId('theme-toggle'))
    await waitFor(() => expect(attributeValue()).toBe('light'))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    window.localStorage.clear()
  })

  it('starts from the choice the browser already stored', async () => {
    window.localStorage.clear()
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    stubMatchMedia(false)
    render(
      <Providers>
        <App />
      </Providers>,
    )

    await waitFor(() => expect(attributeValue()).toBe('dark'))
    expect(screen.getByTestId('theme-toggle')).toHaveAttribute(
      'aria-label',
      'Switch to light theme',
    )

    window.localStorage.clear()
  })
})
