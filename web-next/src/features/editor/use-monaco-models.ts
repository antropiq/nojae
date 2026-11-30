// The code pane's model handling: one model per path, and the facts the status bar
// reads from a model.
//
// **A model per path, not one model renamed.** Monaco has no "rename a model's URI"
// call, and the model's URI has to name the buffer on screen or every provider answers
// about the previous file. So a buffer swap creates a model with the new path's URI and
// disposes the old one — the one place the pane departs from its "one model, swapped
// through `setValue`" rule. The *editor* is still created once and never re-created,
// which is the invariant that matters: scroll position, view state and the worker
// session survive a swap, and only the model (and its undo stack) is replaced.
//
// The URI's scheme is synthetic (`monaco-lsp.ts`'s `EDITOR_URI_SCHEME`), never
// `file://`: a `file://` URI makes Monaco's built-in TypeScript worker try to resolve
// imports across files it does not have, which is a behaviour change nobody asked for.
// The language-server providers are registered against that scheme, so they answer for
// this pane's models and nothing else — that half of the feature lives in `lsp/`.
//
// The position conversion (`+1`/`-1`) is never re-derived here: it is `monaco-lsp.ts`'s
// and it happens there, once.

import { useCallback, useMemo, useRef } from 'react'
import * as monaco from 'monaco-editor'

import { editorUriFor, pathForEditorUri } from './monaco-lsp'
import { monacoLanguageId } from './monaco-surface'
import {
  cursorLabel,
  eolLabel,
  indentationLabel,
  languageDisplayName,
} from '../../shared/domain/editor-facts'
import { useEditorFactsStore } from '../../store/editor-facts'

/** The path a model belongs to, or `null` for a model this pane did not create. Every
 * provider starts here, so a model from another surface is never asked about. */
export function pathOfModel(model: monaco.editor.ITextModel | null | undefined): string | null {
  return model ? pathForEditorUri(model.uri) : null
}

/** What the pane asks of its model surface. The gesture handlers — the reveal, the
 * definition target, the Ctrl-hover link — belong to `lsp/providers.ts`, which is the
 * only thing that needs them. */
export interface MonacoModelHandlers {
  /** The buffer's text changed under the model, and it was not the pane that asked. */
  onText: (text: string) => void
}

export interface MonacoModelSurface {
  /** The model for a path, with the URI a provider maps back to it. A path-less model
   * (no buffer named yet) keeps Monaco's own generated URI, which no provider answers
   * for. One listener set per model, guarded against the pane's own writes. */
  create: (path: string, content: string, language: string) => monaco.editor.ITextModel
  /** The model's own facts, reported for the bar. The surface is the only thing that
   * can see them, so it is the only thing that reports them. */
  report: (model: monaco.editor.ITextModel | null, cursor: monaco.Position | null) => void
  /** Hold the edit guard over a write the pane asked for, so the model's own listener
   * stays silent for it. Returns the release. */
  markExternal: (model: monaco.editor.ITextModel) => () => void
}

export function useMonacoModels(handlers: MonacoModelHandlers): MonacoModelSurface {
  // The pane's own writes to a model — a reload, a buffer swap — are not user edits.
  // Keyed by the model, because a swap can overlap the previous model's listeners.
  const external = useRef(new WeakSet<monaco.editor.ITextModel>()).current

  const report = useCallback(
    (model: monaco.editor.ITextModel | null, cursor: monaco.Position | null) => {
      if (!model || model.isDisposed()) return
      const path = pathOfModel(model)
      if (!path) return
      const options = model.getOptions()
      useEditorFactsStore.getState().reportFile({
        path,
        // The caret is the editor's fact, not the model's; a report made while no
        // editor exists yet simply has none, and the mount reports again once it does.
        cursor: cursorLabel(cursor),
        indentation: indentationLabel(options),
        eol: eolLabel(model.getEOL()),
        language: languageDisplayName(model.getLanguageId(), monaco.languages.getLanguages()),
      })
    },
    [],
  )

  const create = useCallback(
    (path: string, content: string, language: string) => {
      const uri = path ? monaco.Uri.parse(editorUriFor(path)) : undefined
      const created = monaco.editor.createModel(content, monacoLanguageId(language), uri)
      // One listener set per model: the guard keeps the pane's own writes (a reload, a
      // buffer swap) from echoing back as an edit. Real edits are exactly the text
      // changes the pane did *not* cause — so each one is surfaced once, with the
      // model's text. (The loop still closes: the pane stores what it emits, the write
      // effect then sees the text already equals `model.getValue()` and skips.)
      created.onDidChangeContent((event) => {
        // A line ending is a fact the bar shows and nothing else watches: Monaco
        // reports it on the content channel, which is the only place it arrives.
        // Reported before the edit guard, because a line-ending change is not a user
        // edit of the text.
        if (event.isEolChange) report(created, null)
        if (external.has(created)) return
        handlers.onText(created.getValue())
      })
      // The two facts that move without the buffer changing: an indentation Monaco has
      // re-resolved, and a language the pane set. Each is one string in the bar, so a
      // report that changes nothing writes nothing.
      created.onDidChangeOptions(() => report(created, null))
      created.onDidChangeLanguage(() => report(created, null))
      return created
    },
    [external, handlers, report],
  )

  return useMemo(
    () => ({
      create,
      report,
      markExternal: (model: monaco.editor.ITextModel) => {
        external.add(model)
        return () => external.delete(model)
      },
    }),
    [create, report, external],
  )
}
