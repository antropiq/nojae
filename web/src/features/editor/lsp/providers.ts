// The wiring that registers the LSP-backed Monaco features on the code pane: the
// definition provider (`Ctrl`+click and `F12`), the hover provider, the references
// provider, and the editor opener that makes a `Ctrl`+click into another file reach
// the pane that owns buffers.
//
// Everything here answers **one gesture**, through the slot beside this file, and
// every answer is mapped by `../monaco-lsp.ts` — the `+1`/`-1` is never re-derived
// here, and a provider that did so is the bug this module exists to prevent.
//
// Three rules the registrations carry:
//
//   * **One set per pane.** The three providers and the opener are registered once,
//     against this pane's synthetic URI scheme, and disposed with it. A second live
//     set answers every question twice.
//   * **A model this pane did not create is not asked about.** Every provider starts
//     by mapping the model's URI back to a path; `null` means "not mine", and the
//     answer is a quiet `null`, which lets Monaco fall through to whatever it would
//     have done on its own.
//   * **The shared-server rule is a read, not a copy.** The Tools panel's switches
//     decide which servers a question may reach, so a server switched off there is a
//     dead gesture here — and the hub's own `no_server` reason is what says so, never
//     a notice and never a hang.
//
// The hover markdown is handed to Monaco with HTML support **off**: the app's rule is
// that rendered HTML goes through the shared markdown renderer, and Monaco's hover is
// not app markup, so the rule is honoured by configuration rather than by adding a
// renderer here.
//
// Nothing here writes. The route's own editor action table names no document mutation —
// no rename, no code action, no edit — so there is no LSP edit to route through the
// pane's guarded save path, and none may be added to these three registrations.

import { useCallback } from 'react'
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
} from '../monaco-lsp'
import { useEditorStore } from '../../../store/editor'
import { useEditorLspStore, type GestureAction, type GestureRequest } from './gesture-slot'

/** The buffer's text, but only when the buffer is dirty. A clean buffer omits it and
 * the hub reads the file — the common case stays cheap, and a user who typed three
 * lines and then `Ctrl`+clicked is answered about what is on screen. */
function bufferTextFor(path: string): string | undefined {
  const record = useEditorStore.getState().recordFor(path)
  return record?.dirty ? record.text : undefined
}

/** One question, one structured answer — or `null` for every quiet outcome: no
 * server, a cold server still starting, a policy refusal, an unreachable API. A
 * provider must never see a throw and the pane must never see a notice, so every
 * non-`ok` status collapses to the same nothing here. The reason for the nothing
 * stays on the slot's answer, where the bar can name it. */
async function askLsp(
  action: GestureAction,
  path: string,
  position: monaco.Position,
): Promise<unknown> {
  const lspPosition = monacoPositionToLsp({
    lineNumber: position.lineNumber,
    column: position.column,
  })
  const request: GestureRequest = {
    action,
    path,
    line: lspPosition.line,
    character: lspPosition.character,
  }
  const text = bufferTextFor(path)
  if (text !== undefined) request.text = text

  const answer = await useEditorLspStore.getState().query(request)
  if (!answer || answer.status !== 'ok') return null
  return answer.result
}

/** The definition question, asked exactly as the `Ctrl`+click provider asks it and
 * answered as the wire spells it. Exported for the pane's `F12` command, which needs the
 * target's path to choose between a reveal and an open: one spelling of the request, so
 * the two gestures cannot drift, and the action's name is written nowhere else. */
export async function askDefinition(
  path: string,
  position: monaco.Position,
): Promise<WireLocation | null> {
  return (await askLsp('definition', path, position)) as WireLocation | null
}

/** A wire location -> Monaco's `Location`. The `+1` happened in `../monaco-lsp.ts`;
 * this only wraps the two numbers in a zero-width range at the target, which is what
 * a "go to definition" lands on. */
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

/** What the pane asks of the gesture surface. */
export interface LspGestureHandlers {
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

/** The three providers and the `Ctrl`+click opener, registered against this pane's
 * scheme. Called once per pane, disposed with it. */
export function useLspProviders(handlers: LspGestureHandlers): () => monaco.IDisposable[] {
  return useCallback(() => {
    const definitionProvider: monaco.languages.DefinitionProvider = {
      provideDefinition: async (model, position) => {
        const path = pathForEditorUri(model.uri)
        if (!path) return null
        const location = monacoLocationFor(
          (await askLsp('definition', path, position)) as WireLocation | null,
        )
        // The answer lands after the gesture, so the link is painted only while this
        // model is still the one on screen: a buffer swap mid-request must not
        // underline a word in the file that replaced it.
        if (!model.isDisposed()) handlers.link(model, position, location !== null)
        return location
      },
    }

    const hoverProvider: monaco.languages.HoverProvider = {
      provideHover: async (model, position) => {
        const path = pathForEditorUri(model.uri)
        if (!path) return null
        const hover = wireHoverToMonaco((await askLsp('hover', path, position)) as WireHover | null)
        if (!hover) return null
        return {
          contents: hover.contents.map((item) => ({ ...item, supportHtml: false })),
          ...(hover.range ? { range: hover.range } : {}),
        }
      },
    }

    const referencesProvider: monaco.languages.ReferenceProvider = {
      provideReferences: async (model, position) => {
        const path = pathForEditorUri(model.uri)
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
      // `Ctrl`+click. Monaco's own "go to definition" gesture asks the definition
      // providers and then opens the target through the editor service, which in a
      // standalone editor can only reach the model already attached — so a target in
      // another file would go nowhere. The opener is the seam for that: it is asked
      // first, and answering `true` means this pane handled the jump. A quiet answer
      // returns `false`, so the gesture falls through untouched.
      monaco.editor.registerEditorOpener({
        openCodeEditor(_source, resource, selectionOrPosition) {
          const target = pathForEditorUri(resource)
          if (!target || !selectionOrPosition) return false
          // Monaco hands a range or a position depending on the gesture, and only one
          // of the two shapes is present, so the read is on the keys that exist.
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
}
