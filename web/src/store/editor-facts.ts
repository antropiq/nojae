// The Editor status bar's *editor* half: the caret, indentation, line ending and
// grammar of the buffer on screen.
//
// It is a **sink, not a reader**: none of the four can be answered without the Monaco
// instance, which owns the model and is the only thing that sees a caret move. The
// surface reports and this store holds; the strip (FE-38) renders what is here.
//
// The labels are formatted at report time (`shared/domain/editor-facts.ts`) and the
// state holds strings: a fresh object per keystroke would repaint the strip even when
// nothing it shows changed, while a string compares by value.
//
// **A fact is keyed by the path it describes**, and a report for another path is
// dropped. The surface clears this when it goes away (a diff tab, a preview tab, the
// last tab closing), so an empty state and "no buffer on screen" are the same thing:
// the bar shows nothing rather than the file it used to show.

import { create } from 'zustand'

export interface EditorFactsSnapshot {
  /** The path these facts are about, or null when no code surface is on screen. */
  path: string | null
  /** `'Ln 32, Col 23'` — the caret, one-based, Monaco's own numbers. */
  cursor: string | null
  /** `'Spaces: 2'` / `'Tab: 4'` — as the model resolved it for this buffer. */
  indentation: string | null
  /** `'LF'` / `'CRLF'` — the buffer's dominant sequence. */
  eol: string | null
  /** `'JSON'` / `'Python'` — the grammar's own name, from Monaco's registry. */
  language: string | null
}

export interface EditorFacts {
  path?: string | null
  cursor?: string | null
  indentation?: string | null
  eol?: string | null
  language?: string | null
}

export interface EditorFactsStore extends EditorFactsSnapshot {
  /** Report every fact for a buffer, plus the path they belong to: one call covers
   * the surface mounting, a buffer swap, and a model's options/language/line ending
   * moving under it. */
  reportFile: (facts: EditorFacts) => void
  /** Report the caret alone, guarded by the path, so a cursor event arriving after
   * its buffer was replaced cannot paint over the new one. */
  reportCursor: (path: string | null, cursor: string | null) => void
  /** No code surface on screen: forget every fact rather than leaving the previous
   * buffer's numbers under no buffer at all. */
  clearEditorFacts: () => void
}

const EMPTY: EditorFactsSnapshot = {
  path: null,
  cursor: null,
  indentation: null,
  eol: null,
  language: null,
}

export const useEditorFactsStore = create<EditorFactsStore>()((set, get) => ({
  ...EMPTY,

  reportFile: (facts) =>
    set({
      path: facts.path ?? null,
      cursor: facts.cursor ?? null,
      indentation: facts.indentation ?? null,
      eol: facts.eol ?? null,
      language: facts.language ?? null,
    }),

  reportCursor: (path, cursor) => {
    if (!path || path !== get().path) return
    set({ cursor: cursor ?? null })
  },

  clearEditorFacts: () => set({ ...EMPTY }),
}))
