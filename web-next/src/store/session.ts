import { create } from 'zustand'

/**
 * The screen the shell shows. This field replaces a router: the URL bar is
 * never touched, so two tabs on the same address can sit on two different
 * screens — and on two different folders.
 */
export type ActiveView = 'workbench' | 'editor'

interface SessionState {
  activeView: ActiveView
  setActiveView: (view: ActiveView) => void
}

export const useSessionStore = create<SessionState>()((set) => ({
  activeView: 'workbench',
  setActiveView: (activeView) => set({ activeView }),
}))
