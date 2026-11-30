// The code pane's model handling: one model per path, and the three language-server
// providers that answer for it.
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
// The providers are registered against that scheme, so they answer for this pane's
// models and nothing else.
//
// The three providers and the opener are registered **once per pane**, not per model: a
// second registration would answer every question twice, so the returned list is the
// guard as well as the teardown.
//
// The position conversion (`+1`/`-1`) is never re-derived here: it is `monaco-lsp.ts`'s
// and it happens there, once.

import { useCallback, useMemo, useRef } from 'react'
import * as monaco from 'monaco-editor'

import {
  EDITOR_URI_SCHEME,
  editorUriFor,
  monacoPositionToLsp,
  pathForEditorUri,
  wireHoverToMonaco,
  wireLocationToMonaco,
  type MonacoLocation,
  type WireHover,
  type WireLocation,
} from './monaco-lsp'
import { monacoLanguageId } from './monaco-surface'
import {
  cursorLabel,
  eolLabel,
  indentationLabel,
  languageDisplayName,
} from '../../shared/domain/editor-facts'
import { postLspQuery } from '../../shared/api/lsp'
import { lspQueryEnvelope } from '../../shared/api/schema/lsp'
import { useEditorFactsStore } from '../../store/editor-facts'
import { useEditorStore } from '../../store/editor'
import { useHubStore } from '../../store/hubs'
import { useWorkspaceStore } from '../../store/workspace'

/** The path a model belongs to, or `null` for a model this pane did not create. Every
 * provider starts here, so a model from another surface is never asked about. */
export function pathOfModel(model: monaco.editor.ITextModel | null | undefined): string | null {
  return model ? pathForEditorUri(model.uri) : null
}

/** The buffer's text, but only when the buffer is dirty. A clean buffer omits it and
 * the hub reads the file — the common case stays cheap, and a user who typed three
 * lines and then Ctrl+clicked is answered about what is on screen. */
function bufferTextFor(path: string): string | undefined {
  const record = useEditorStore.getState().recordFor(path)
  return record?.dirty ? record.text : undefined
}

// The conversation-scoped allowlist, read from the Tools panel's own state — the same
// rule the status field reads, from the same single source, so the two cannot drift:
// `null` means "send no filter" (a failed snapshot must not blind the pane), otherwise
// the ids whose switch is on. A server switched off in the panel is a dead gesture in
// the Editor too, which is the shared-server rule.
function allowedServerIds(): string[] | null {
  const lsp = useHubStore.getState().lsp
  if (!lsp.loaded) return null
  return Object.keys(lsp.enabled).filter((id) => lsp.enabled[id] === true)
}

/** One question, one structured answer — or `null` for every quiet outcome: no server,
 * a cold server still starting, a policy refusal, an unreachable API. A provider must
 * never see a throw and the pane must never see a notice, so every non-`ok` status
 * collapses to the same nothing here.
 *
 * Exported because the pane's F12 command asks the same question as the definition
 * provider: one spelling of the request, so the two gestures cannot drift. */
export async function askLsp(
  action: 'definition' | 'hover' | 'references',
  path: string,
  position: monaco.Position,
): Promise<unknown> {
  const allowed = allowedServerIds()
  const text = bufferTextFor(path)
  const lspPosition = monacoPositionToLsp({
    lineNumber: position.lineNumber,
    column: position.column,
  })
  let payload: unknown
  try {
    payload = await postLspQuery(useWorkspaceStore.getState().workspace, {
      action,
      path,
      line: lspPosition.line,
      character: lspPosition.character,
      ...(allowed === null ? {} : { lspEnabled: allowed }),
      ...(text === undefined ? {} : { text }),
    })
  } catch {
    return null
  }
  const parsed = lspQueryEnvelope.safeParse(payload)
  if (!parsed.success || parsed.data.status !== 'ok') return null
  return parsed.data.result
}

/** A wire location -> Monaco's `Location`. The `+1` happened in `monaco-lsp.ts`; this
 * only wraps the two numbers in a zero-width range at the target, which is what a
 * "go to definition" lands on. */
function monacoLocationFor(
  location: WireLocation | null | undefined,
): monaco.languages.Location | null {
  const mapped = wireLocationToMonaco(location)
  if (!mapped) return null
  return {
    uri: monaco.Uri.parse(editorUriFor(mapped.path)),
    range: new monaco.Range(mapped.lineNumber, mapped.column, mapped.lineNumber, mapped.column),
  }
}

/** What the pane asks its model surface to do for it. */
export interface MonacoModelHandlers {
  /** The buffer's text changed under the model, and it was not the pane that asked. */
  onText: (text: string) => void
  /** The buffer on screen right now — the opener and the reveal need it. */
  currentPath: () => string | null
  /** Queue a reveal into the buffer on screen. */
  reveal: (position: { line: number; column: number }) => void
  /** A definition answer naming *another* file: the pane owns opening buffers, so the
   * target is handed over rather than reached for here. */
  definition: (target: MonacoLocation) => void
  /** The Ctrl-hover indicator: paint the word a click would jump from, or withdraw it.
   * The underline is the pane's decoration, not Monaco's. */
  link: (model: monaco.editor.ITextModel, position: monaco.Position, painted: boolean) => void
}

export interface MonacoModelSurface {
  /** The model for a path, with the URI a provider maps back to it. A path-less model
   * (no buffer named yet) keeps Monaco's own generated URI, which no provider answers
   * for. One listener set per model, guarded against the pane's own writes. */
  create: (path: string, content: string, language: string) => monaco.editor.ITextModel
  /** The three providers and the Ctrl+click opener, registered against this pane's
   * scheme. Called once per pane, disposed with it. */
  register: () => monaco.IDisposable[]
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

  const register = useCallback(() => {
    const definitionProvider: monaco.languages.DefinitionProvider = {
      provideDefinition: async (model, position) => {
        const path = pathOfModel(model)
        if (!path) return null
        const answer = (await askLsp('definition', path, position)) as WireLocation | null
        const location = monacoLocationFor(answer)
        // The answer lands after the gesture, so the link is painted only while this
        // model is still the one on screen: a buffer swap mid-request must not
        // underline a word in the file that replaced it.
        if (!model.isDisposed()) handlers.link(model, position, location !== null)
        return location
      },
    }

    const hoverProvider: monaco.languages.HoverProvider = {
      provideHover: async (model, position) => {
        const path = pathOfModel(model)
        if (!path) return null
        const hover = wireHoverToMonaco((await askLsp('hover', path, position)) as WireHover | null)
        if (!hover) return null
        // HTML support **off**: the server's markdown is escaped rather than
        // interpreted. The app's rule is that all rendered HTML goes through the shared
        // markdown renderer; Monaco's hover is not app markup, so the rule is honoured
        // by configuration here — and this component renders nothing.
        return {
          contents: hover.contents.map((item) => ({ ...item, supportHtml: false })),
          ...(hover.range ? { range: hover.range } : {}),
        }
      },
    }

    const referencesProvider: monaco.languages.ReferenceProvider = {
      provideReferences: async (model, position) => {
        const path = pathOfModel(model)
        if (!path) return null
        const result = await askLsp('references', path, position)
        if (!Array.isArray(result)) return null
        return result
          .map((item) => monacoLocationFor(item as WireLocation))
          .filter((item): item is monaco.languages.Location => item !== null)
      },
    }

    const selector = { scheme: EDITOR_URI_SCHEME }
    return [
      monaco.languages.registerDefinitionProvider(selector, definitionProvider),
      monaco.languages.registerHoverProvider(selector, hoverProvider),
      monaco.languages.registerReferenceProvider(selector, referencesProvider),
      // Ctrl+click. Monaco's own "go to definition" gesture asks the definition
      // providers and then opens the target through the editor service, which in a
      // standalone editor can only reach the model already attached — so a target in
      // another file would go nowhere. The opener is the seam for that: it is asked
      // first, and answering `true` means this pane handled the jump. A quiet answer
      // returns `false`, so the gesture falls through untouched.
      monaco.editor.registerEditorOpener({
        openCodeEditor(_source, resource, selectionOrPosition) {
          const target = pathForEditorUri(resource)
          if (!target || !selectionOrPosition) return false
          // Monaco hands a range or a position depending on the gesture, and only one of
          // the two shapes is present, so the read is on the keys that exist.
          const place = selectionOrPosition as monaco.IRange & monaco.IPosition
          const line = place.startLineNumber ?? place.lineNumber
          const column = place.startColumn ?? place.column
          if (!Number.isInteger(line) || !Number.isInteger(column)) return false
          if (target === handlers.currentPath()) {
            handlers.reveal({ line, column })
          } else {
            handlers.definition({ path: target, lineNumber: line, column })
          }
          return true
        },
      }),
    ]
  }, [handlers])

  return useMemo(
    () => ({
      create,
      register,
      report,
      markExternal: (model: monaco.editor.ITextModel) => {
        external.add(model)
        return () => external.delete(model)
      },
    }),
    [create, register, report, external],
  )
}
