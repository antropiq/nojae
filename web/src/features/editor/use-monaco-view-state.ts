// The per-buffer view state: the scroll line and caret of every buffer this pane has
// shown, and the queue that lands a reveal on the right one.
//
// **The view state does not survive a model swap, and has to be carried.** Scroll
// position and caret belong to the *editor's* view model, which `setModel` throws away
// with the old model — that is why a tab switch used to land back at the top of the
// file. Monaco publishes exactly the two calls for this, `saveViewState()` and
// `restoreViewState()` (the pair VS Code's own multi-model editor is built on), and the
// state is a plain serialisable object, so it is filed per buffer path and re-applied
// when the buffer comes back. Nothing in-house re-derives a scroll offset: the only facts
// kept are Monaco's own, and the memory lives in the Editor store, so it outlives this
// component — a view switch keeps it (invariant 8). For a file buffer the path *is* the
// tab key, which is why the pane's `viewStates` record needs no translation here.
//
// The save happens **before** `setModel`, because `saveViewState` reads the model that
// is attached at call time — after the swap it would answer about the new one. A buffer
// with no key has nothing to file it under and is skipped.
//
// The reveal queue lives here because only this surface knows when its model swap has
// finished. A reveal cannot be applied at the moment of the row click, for two
// independent reasons: the file may not be open yet, so there is no editor to move; and
// when the file *is* open, the swap replaces the model and clears the cursor. So the
// reveal drains at the end of the swap, at the end of a content write, at mount, and on
// the next microtask — which is what lets a reveal queued for a buffer that is still
// being fetched land once its text arrives.

import { useCallback, useMemo, useRef } from 'react'
import type * as monaco from 'monaco-editor'

import { clampReveal, type RevealPosition } from './monaco-surface'
import { useEditorStore } from '../../store/editor'

/** A reveal waiting for its moment: the two coordinates, and the buffer they belong to
 * when the caller named one. */
type PendingReveal = RevealPosition & { path?: string }

export interface MonacoViewStateSurface {
  /** Queue a reveal of a search hit or a definition target. A position that is not two
   * positive integers is a no-op, never an error the pane has to handle. A `path`
   * alongside the two numbers says *which* buffer the hit belongs to: the queue then
   * waits for that buffer to be the one on screen, which is what lets a reveal asked for
   * while its file is still being fetched land on the right text. */
  reveal: (position: unknown) => void
  /** Apply the queued reveal to the model on screen, clamped to it. Called at mount and
   * after every write that cleared the cursor. */
  flush: () => void
  /** File the position of the buffer being left under its path. */
  save: (path: string | null) => void
  /** Put back the position remembered for a path, if there is one. */
  restore: (path: string | null) => void
  /** The caret back in the editor — a focus on the host div would not do it. */
  focus: () => void
}

export function useMonacoViewState(
  editorOf: () => monaco.editor.ICodeEditor | null,
  modelOf: () => monaco.editor.ITextModel | null,
  pathOf: () => string | null,
): MonacoViewStateSurface {
  const pending = useRef<PendingReveal | null>(null)

  const flush = useCallback(() => {
    const editor = editorOf()
    const model = modelOf()
    const requested = pending.current
    if (!editor || !model || !requested) return
    // A hit for a buffer that is not the one on screen stays queued: the swap that
    // brings that buffer in drains it. Without this, a reveal asked for during an open
    // would move the caret in the file the user is leaving.
    if (requested.path !== undefined && pathOf() !== requested.path) return
    const position = clampReveal(requested, model.getLineCount(), (line) =>
      model.getLineMaxColumn(line),
    )
    pending.current = null
    if (!position) return
    // This order: `setPosition` on an off-screen line does not scroll.
    editor.revealLineInCenter(position.line)
    editor.setPosition({ lineNumber: position.line, column: position.column })
  }, [editorOf, modelOf, pathOf])

  const reveal = useCallback(
    (position: unknown) => {
      const hit = position as (Partial<RevealPosition> & { path?: unknown }) | null | undefined
      if (
        !hit ||
        !Number.isInteger(hit.line) ||
        !Number.isInteger(hit.column) ||
        (hit.line as number) < 1 ||
        (hit.column as number) < 1
      ) {
        return
      }
      pending.current = {
        line: hit.line as number,
        column: hit.column as number,
        ...(typeof hit.path === 'string' ? { path: hit.path } : {}),
      }
      // Covers the case where neither a swap nor a write is scheduled: the right text is
      // already on screen, so nothing else would drain the queue.
      queueMicrotask(flush)
    },
    [flush],
  )

  const save = useCallback(
    (path: string | null) => {
      const editor = editorOf()
      if (!editor || !path) return
      // A null answer is a real answer: it clears the memory rather than leaving a
      // position from an earlier visit standing under this buffer.
      useEditorStore.getState().rememberViewState(path, editor.saveViewState())
    },
    [editorOf],
  )

  const restore = useCallback(
    (path: string | null) => {
      const editor = editorOf()
      if (!editor || !path) return
      const remembered = useEditorStore.getState().viewStateFor(path)
      if (!remembered) return
      editor.restoreViewState(remembered as monaco.editor.ICodeEditorViewState)
    },
    [editorOf],
  )

  const focus = useCallback(() => {
    editorOf()?.focus()
  }, [editorOf])

  // One stable object: the pane's effects and its imperative handle both depend on it,
  // and a new identity per render would re-run them for no reason.
  return useMemo(
    () => ({ reveal, flush, save, restore, focus }),
    [reveal, flush, save, restore, focus],
  )
}
