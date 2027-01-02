import { create } from 'zustand'

import {
  TEXT_SIZE_DEFAULT_STEP,
  clampStep,
  stepFromStored,
} from '../shared/domain/text-size-ladder'

/**
 * The screen the shell shows. This field replaces a router: the URL bar is
 * never touched, so two tabs on the same address can sit on two different
 * screens — and on two different folders.
 */
export type ActiveView = 'workbench' | 'editor' | 'planner'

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
  'plannerTree',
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
 * The layout preferences that are a flag rather than a size.
 *
 * All are `localStorage` and all are written only through this store, so a
 * reload comes back to the screen the user left. They are flags and not sizes on
 * purpose: folding the dock, or taking the left column or the terminal pane out of
 * the flow, must leave a dragged size untouched, so expanding comes back at exactly
 * the size it was left at.
 *
 * `chatLeftHidden` is the hide toggle's flag: it folds the WorkBench's left
 * column out of the flow and nothing else — the focus axis, and with it the
 * composer, is untouched by it. It persists, so a reload comes back with the
 * column hidden.
 */
export const LAYOUT_FLAG_KEYS = [
  'chatLeftHidden',
  'chatToolsCollapsed',
  'editorTerminalCollapsed',
] as const

export type LayoutFlagKey = (typeof LAYOUT_FLAG_KEYS)[number]

/**
 * The WorkBench's focalisation: which surface owns the screen. Three values on
 * **one axis**, so the state that would empty the screen — both surfaces at once,
 * neither of them — cannot be represented. The exclusivity lives in the type and
 * in the one setter below, never in a CSS rule and never in two booleans a caller
 * could set together.
 *
 * The axis is memory-only and deliberately never stored: reloading into
 * `reasoning` or `conversation` would boot the app with no composer, a screen
 * with no way to speak to the model. The persisted `chatLeftHidden` flag is the
 * hide toggle's alone — it folds the left column out of the flow and leaves the
 * axis, and with it the composer, untouched.
 */
export const FOCUS_VALUES = ['normal', 'reasoning', 'conversation'] as const

export type FocusValue = (typeof FOCUS_VALUES)[number]

/** The axis, read off its one field. */
export function focusOf(state: { focusView: FocusValue }): FocusValue {
  return state.focusView
}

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

/**
 * The conversation's text size: a step on the ladder, not a measured pixel width
 * and not a flag — a theme that moves its base moves the text with it. It is a
 * view preference, so nothing about the conversation (a Restart, a folder, a
 * screen switch) writes it; only the reader's own marks do, and every write
 * stores a step, the reset target included.
 */
const TEXT_SIZE_STEP_KEY = 'nojae:chatTextSizeStep'

/**
 * The stored step, or the default when there is none, or when what is there is
 * not a place on today's ladder. Never throws: a storage-less browser still gets
 * a readable size.
 */
export function loadTextSizeStep(): number {
  try {
    return stepFromStored(window.localStorage.getItem(TEXT_SIZE_STEP_KEY))
  } catch {
    return TEXT_SIZE_DEFAULT_STEP
  }
}

function saveTextSizeStep(step: number): void {
  try {
    window.localStorage.setItem(TEXT_SIZE_STEP_KEY, String(step))
  } catch {
    // Storage disabled: the size still holds for this session.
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
  /** The Editor's terminal pane is folded to its head strip. */
  terminalCollapsed: boolean
  setTerminalCollapsed: (collapsed: boolean) => void
  /** The WorkBench's focus axis, memory-only: never written to storage. */
  focusView: FocusValue
  setFocus: (next: FocusValue) => void
  toggleFocus: () => void
  toggleLeftHidden: () => void
  /** The conversation's maximisation: the axis goes to it, or back to `normal`. */
  toggleConversationFocus: () => void
  /** Where the transcript's text size sits on the ladder. */
  textSizeStep: number
  setTextSizeStep: (step: number) => void
}

export const useSessionStore = create<SessionState>()((set, get) => ({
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

  // The terminal's fold is the same kind of preference, and it is a flag rather
  // than a size: the dragged terminal height is `panelSizes.editorTerminal`, which
  // the fold never writes, so unfolding comes back at exactly that height.
  terminalCollapsed: loadFlag('editorTerminalCollapsed'),
  setTerminalCollapsed: (terminalCollapsed) => {
    saveFlag('editorTerminalCollapsed', terminalCollapsed)
    set({ terminalCollapsed })
  },

  // -- the focus axis -------------------------------------------------------

  focusView: 'normal',

  // Every change of the axis goes through this one setter, so the two toggles
  // below are shortcuts for it rather than a second decision about what each
  // state means. The axis never writes the persisted flag: the hide toggle owns
  // that flag alone, and the composer stays on screen whatever the axis does.
  setFocus: (next) => {
    if (!FOCUS_VALUES.includes(next)) return
    set({ focusView: next })
  },

  // A second click on the control restores. From `conversation` it maximises in
  // the same step: the reasoning panel is not on screen while the conversation
  // owns it, so one gesture is the way back.
  toggleFocus: () => {
    const state = get()
    state.setFocus(focusOf(state) === 'reasoning' ? 'normal' : 'reasoning')
  },

  // The hide toggle: the flag's own gesture. It folds the left column out of the
  // flow and leaves the axis — and with it the conversation and the composer —
  // untouched.
  toggleLeftHidden: () => {
    const state = get()
    state.setLeftColumnHidden(!state.leftColumnHidden)
  },

  // The conversation column's own maximise mark: one click hands the axis to
  // the conversation, a second one gives it back.
  toggleConversationFocus: () => {
    const state = get()
    state.setFocus(focusOf(state) === 'conversation' ? 'normal' : 'conversation')
  },

  // Hydrated at module load, so the transcript's first paint is already the size
  // the reader left it at.
  textSizeStep: loadTextSizeStep(),

  // The one writer of the key. It clamps first, so no caller can put a step off
  // the ladder on disk, and it always writes: returning to the default stores the
  // default rather than dropping the key.
  setTextSizeStep: (step) => {
    const clamped = clampStep(step)
    saveTextSizeStep(clamped)
    set({ textSizeStep: clamped })
  },
}))

/**
 * The dock fold, and the rule that refuses it mid-inference.
 *
 * Folding resizes the box the reasoning timeline paints into, and that box is
 * measured once per inference and then frozen: a fold mid-reply would leave the
 * stream flowing in the window computed before it. The dock's button is disabled
 * for the reader; this is the guard that holds for every writer. The busy verdict
 * is the caller's — the chat store's own rule — read at the moment of the write.
 */
export function foldDock(collapsed: boolean, busy: boolean): void {
  if (busy) return
  useSessionStore.getState().setDockCollapsed(collapsed)
}
