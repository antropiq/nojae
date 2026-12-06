// The WorkBench asking the Editor to open one changed file: the handoff between the
// two screens, carried as state rather than as a call between components.
//
// The request is the session file list's: the path, and the kind of tab its row means
// — a file buffer or a diff, per the row's destination rule. The Editor reads it when
// it is able, the screen it switched to being the Editor's own field of state, and
// clears it once taken so neither a re-render nor a remount replays it.
//
// It carries no instruction to stage, commit, save, revert or close anything: the list
// stays read-only.

import { create } from 'zustand'

import type { SessionFileDestination } from '../features/workbench/status/session-file-destination'

interface SessionFileOpenState {
  /** The pending request, or null once taken or never raised. */
  request: { path: string; destination: SessionFileDestination } | null
  /** A second click on another row replaces the pending one. */
  requestOpen: (path: string, destination: SessionFileDestination) => void
  /** Take the request and clear it in one step; returns null when none is pending. */
  takeOpenRequest: () => { path: string; destination: SessionFileDestination } | null
}

export const useSessionFileOpenStore = create<SessionFileOpenState>()((set, get) => ({
  request: null,
  requestOpen: (path, destination) => set({ request: { path, destination } }),
  takeOpenRequest: () => {
    const request = get().request
    if (request) set({ request: null })
    return request
  },
}))
