// The Planner screen's own slice: which branches of the tree are open, and which
// node the preview is about.
//
// It is **memory-only**. The two answers outlive a glance at another tab — the pane
// is hidden with `display`, never unmounted — and nothing is written to storage, so
// a reload comes back with the root open and nothing chosen.
//
// The workspace root is its own case: it is a row of the tree with no store row
// behind it, so it is a flag beside the selection rather than a pseudo-kind of it.
// The two setters keep them mutually exclusive, so the preview never has to guess
// which of the two is answering.
//
// The two toolbar prompts sit beside the selection and never move it: opening a
// prompt asks a question about a specification, it does not choose a row.

import { create } from 'zustand'

/** The workspace root's own row id: the tree's top row, and no store row behind it. */
export const PLANNER_ROOT = ''

/** What the node read is asked for: one of the three kinds, and the row's store id.
 *
 * `conversation` stays distinct from `documentation`: a specification and its
 * drafting thread are two rows keyed by one id. */
export interface PlannerSelection {
  kind: 'documentation' | 'task' | 'conversation'
  id: number
}

/** The specification a toolbar prompt was raised on: who it asks about. */
export interface PlannerPrompt {
  documentation: number
  title: string
}

export interface PlannerState {
  /** Opened branches, keyed by row id. The root starts open. */
  expanded: Record<string, true>
  /** The node the preview paints, or null while the root — or nothing — is chosen. */
  selected: PlannerSelection | null
  /** The workspace root is the chosen row. Never true beside a `selected` node. */
  rootSelected: boolean
  /** The archive confirmation is open, and the specification it asks about. */
  archivePrompt: PlannerPrompt | null
  /** The spy window is open, and the specification it was opened on. */
  spyPrompt: PlannerPrompt | null

  /** The library hands over the whole opened set; the root stays open, so the
   * workspace never disappears from under its own rows. */
  setExpandedRows: (rowIds: readonly string[]) => void
  select: (selection: PlannerSelection) => void
  selectRoot: () => void
  /** Opening a prompt is not a selection: the tree stays exactly as it was. */
  openArchivePrompt: (prompt: PlannerPrompt) => void
  closeArchivePrompt: () => void
  openSpyPrompt: (prompt: PlannerPrompt) => void
  closeSpyPrompt: () => void
}

export const usePlannerStore = create<PlannerState>()((set) => ({
  expanded: { [PLANNER_ROOT]: true },
  selected: null,
  rootSelected: false,
  archivePrompt: null,
  spyPrompt: null,

  setExpandedRows: (rowIds) =>
    set({
      expanded: {
        [PLANNER_ROOT]: true,
        ...Object.fromEntries(rowIds.map((rowId) => [rowId, true as const])),
      },
    }),

  select: (selection) => set({ selected: selection, rootSelected: false }),
  selectRoot: () => set({ selected: null, rootSelected: true }),

  openArchivePrompt: (prompt) => set({ archivePrompt: prompt }),
  closeArchivePrompt: () => set({ archivePrompt: null }),
  openSpyPrompt: (prompt) => set({ spyPrompt: prompt }),
  closeSpyPrompt: () => set({ spyPrompt: null }),
}))
