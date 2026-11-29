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

/**
 * The two layout preferences that are a flag rather than a size.
 *
 * Both are `localStorage` and both are written only through this store, so a
 * reload comes back to the screen the user left. They are flags and not sizes on
 * purpose: folding the dock, or taking the left column out of the flow, must
 * leave a dragged width untouched, so expanding comes back at exactly the size it
 * was left at.
 *
 * `chatLeftHidden` is the *conversation-focused* preference, and it persists. The
 * reasoning-focused half of the WorkBench's focus axis deliberately does not —
 * reloading into it would boot the app with no composer, a screen with no way to
 * speak to the model — so it is session state and lives nowhere near here.
 */
export const LAYOUT_FLAG_KEYS = ['chatLeftHidden', 'chatToolsCollapsed'] as const

export type LayoutFlagKey = (typeof LAYOUT_FLAG_KEYS)[number]

function flagStorageKey(key: LayoutFlagKey): string {
  return `nojae:${key}`
}

function loadFlag(key: LayoutFlagKey): boolean {
  try {
    return window.localStorage.getItem(flagStorageKey(key)) === '1'
  } catch {
    return false
  }
}

function saveFlag(key: LayoutFlagKey, value: boolean): void {
  try {
    window.localStorage.setItem(flagStorageKey(key), value ? '1' : '0')
  } catch {
    // Storage disabled: the layout still works for the session.
  }
}

interface SessionState {
  activeView: ActiveView
  setActiveView: (view: ActiveView) => void
  panelSizes: Partial<Record<PanelSizeKey, number>>
  setPanelSize: (key: PanelSizeKey, size: number | null) => void
  /** The WorkBench's left column (reasoning + tools) is out of the flow. */
  leftColumnHidden: boolean
  setLeftColumnHidden: (hidden: boolean) => void
  /** The tools dock is folded to its summary line. */
  dockCollapsed: boolean
  setDockCollapsed: (collapsed: boolean) => void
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

  leftColumnHidden: loadFlag('chatLeftHidden'),
  setLeftColumnHidden: (leftColumnHidden) => {
    saveFlag('chatLeftHidden', leftColumnHidden)
    set({ leftColumnHidden })
  },

  dockCollapsed: loadFlag('chatToolsCollapsed'),
  setDockCollapsed: (dockCollapsed) => {
    saveFlag('chatToolsCollapsed', dockCollapsed)
    set({ dockCollapsed })
  },
}))
