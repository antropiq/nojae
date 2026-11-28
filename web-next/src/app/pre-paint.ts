// The theme contract shared by the two writers of one decision: the inline
// script in `index.html`, which runs before the bundle so there is no flash,
// and MUI's theme provider, which reads and writes the same key and the same
// attribute. The script cannot import this module — importing means waiting for
// the bundle — so it restates these rules, and this file is what it must stay
// in step with.

export const THEME_STORAGE_KEY = 'nojae:theme'
export const THEME_ATTRIBUTE = 'data-theme'

export type ThemeChoice = 'light' | 'dark'

function storedChoice(): ThemeChoice | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    // Private mode / storage disabled: the app still has a theme, it just
    // cannot remember the one the user picked.
    return null
  }
}

function prefersDark(): boolean {
  if (typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** The saved choice wins; otherwise the OS preference answers. */
export function resolveThemeChoice(): ThemeChoice {
  return storedChoice() ?? (prefersDark() ? 'dark' : 'light')
}
