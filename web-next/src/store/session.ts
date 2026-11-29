import { create } from 'zustand'

/**
 * The screen the shell shows. This field replaces a router: the URL bar is
 * never touched, so two tabs on the same address can sit on two different
 * screens — and on two different folders.
 */
export type ActiveView = 'workbench' | 'editor'

/**
 * The splitters the app owns, named by the part of the screen they size. The
 * name doubles as the localStorage key, so a dragged width comes back after a
 * reload — and this store is the only writer of those keys.
 */
export const PANEL_SIZE_KEYS = [
  'chatToolsColumn',
  'chatSplit',
  'editorSidebar',
  'editorTerminal',
] as const

export type PanelSizeKey = (typeof PANEL_SIZE_KEYS)[number]

function sizeStorageKey(key: PanelSizeKey): string {
  return `nojae:${key}`
}

/**
 * A stored width, or null when nothing was dragged (the shell's CSS default
 * wins). Read at hydration and by anything that wants to know what a reload
 * would restore.
 */
export function loadPanelSize(key: PanelSizeKey): number | null {
  try {
    const raw = window.localStorage.getItem(sizeStorageKey(key))
    const value = raw === null ? Number.NaN : Number.parseInt(raw, 10)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    // Private mode / storage disabled: the split still works for the session.
    return null
  }
}

function savePanelSize(key: PanelSizeKey, value: number | null): void {
  try {
    if (value === null) window.localStorage.removeItem(sizeStorageKey(key))
    else window.localStorage.setItem(sizeStorageKey(key), String(value))
  } catch {
    // Storage disabled: the width still holds for this session.
  }
}

function hydratedPanelSizes(): Partial<Record<PanelSizeKey, number>> {
  const sizes: Partial<Record<PanelSizeKey, number>> = {}
  for (const key of PANEL_SIZE_KEYS) {
    const value = loadPanelSize(key)
    if (value !== null) sizes[key] = value
  }
  return sizes
}

interface SessionState {
  activeView: ActiveView
  setActiveView: (view: ActiveView) => void
  panelSizes: Partial<Record<PanelSizeKey, number>>
  setPanelSize: (key: PanelSizeKey, size: number | null) => void
}

export const useSessionStore = create<SessionState>()((set) => ({
  activeView: 'workbench',
  setActiveView: (activeView) => set({ activeView }),

  // Hydrated at module load, so a splitter's first paint is already the width
  // the user left it at.
  panelSizes: hydratedPanelSizes(),
  setPanelSize: (key, size) => {
    savePanelSize(key, size)
    set((state) => {
      const panelSizes = { ...state.panelSizes }
      if (size === null) delete panelSizes[key]
      else panelSizes[key] = size
      return { panelSizes }
    })
  },
}))
