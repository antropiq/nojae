// The code pane's editor surface, bundled with the Editor tab's lazy chunk — Monaco
// and its workers are heavy and the WorkBench tab is the default screen.
//
// Two things here are load-bearing and easy to break:
//
//   * Monaco owns the DOM inside the host. It is created once and never re-created on
//     a prop change: a content swap goes through the model (`setValue`), the language
//     through `setModelLanguage`. Re-creating the editor per file would throw away
//     scroll position, view state and the worker session every click. A *buffer swap* is
//     a model swap, not an editor one — that half lives in `use-monaco-models.ts`, and
//     the per-buffer scroll line and caret in `use-monaco-view-state.ts`.
//   * The surface's colours and its monospace family come from the app's theme, never
//     from a literal here (`monaco-theme.ts`, `monaco-surface.ts`). Both are re-read
//     when the theme attribute moves, so a live editor changes with the UI.
//
// The problems this pane shows are Monaco's own marker decorations: `setMarkers` hands a
// set over and Monaco draws it. Two checks are manual, because neither is visible to a
// jsdom suite: a marked range shows its message, and with the pane read-only — start a
// chat reply — the underline is still there. The second is the regression this feature is
// most likely to suffer: at Monaco's default, `renderValidationDecorations` hides every
// marker exactly then, which is why the option is set explicitly below.
//
// A third surface sits beside them: Monaco's own JavaScript/TypeScript engine draws marks
// too, and for a buffer a declared server answers for, the two would disagree about one
// file. That engine is silenced **per buffer**, and only while a server claims the path —
// the section on the sweep below says why per buffer rather than per language.

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { Global } from '@emotion/react'
import * as monaco from 'monaco-editor'

import { ensureMonacoWorkers, monacoLanguageId } from '../monaco-surface'
import { ensureTomlLanguage } from '../monaco-toml'
import {
  builtinValidationOverride,
  revealFor,
  wireLocationToMonaco,
  type MonacoLocation,
} from '../monaco-lsp'
import {
  DEFINITION_LINK_CLASS,
  appMonacoTheme,
  ensureMonacoTheme,
  monacoFontOptions,
  monacoWidgetStyles,
} from '../monaco-theme'
import { cursorLabel } from '../../../shared/domain/editor-facts'
import { useEditorFactsStore } from '../../../store/editor-facts'
import { useEditorStatusStore } from '../../../store/editor-status'
import { useEditorStore } from '../../../store/editor'
import { useMonacoModels, pathOfModel } from '../use-monaco-models'
import { askDefinition, useLspProviders } from '../lsp/providers'
import { useMonacoViewState } from '../use-monaco-view-state'

// The worker bootstrap, the app's TOML grammar and the two Monaco schemes are
// page-level: both Monaco surfaces (this pane and the diff viewer) need them, and a
// module-scoped side effect in one component only happens to run before the other one
// imports it.
ensureMonacoWorkers()
ensureTomlLanguage()

/** The methods the rest of the feature calls: the reveal of a search hit, the focus
 * return after a quick-open pick, and the marker set. */
export interface MonacoEditorHandle {
  revealPosition: (position: unknown) => void
  focus: () => void
  setMarkers: (markers: monaco.editor.IMarkerData[]) => void
}

export interface MonacoEditorProps {
  content: string
  language: string
  /** The buffer's workspace-relative path. It is what the model's URI is derived from,
   * and therefore what a provider maps a model back to: without it there is no way to
   * say *which* file a Ctrl+click is about. Empty means "no buffer named yet", which is
   * a model with no URI and no provider answering for it. It is also the key the scroll
   * line and caret are filed under: for a file buffer the tab key *is* the path. */
  path: string
  /** Read-only by default: the safe shape is the one this component starts in, and the
   * *pane* decides when it changes (the Editor mode's rule — editable while the
   * WorkBench is idle). `readOnly`+`domReadOnly` gate the editing, and the effect below
   * flips both hot when the mode changes. Saving is wired either way (Ctrl+S and the
   * header's buttons are window/pane level), so a read-only pane can still be a pane with
   * unsaved work in it. */
  readonly: boolean
  ariaLabel: string
  /** The Ctrl+P chord, claimed *inside* Monaco through its command API: a window-level
   * `keydown` cannot reliably beat Monaco's own keybinding service, and the pane is where
   * the user is when the need arises. Absent until the pane has a dialog to raise — a
   * chord that consumes the key and answers nothing is worse than the browser's own
   * Print, and the pane's chord rule leaves `quick-open` to the finder for the same
   * reason. */
  onQuickOpen?: (() => void) | undefined
  /** A definition answer naming another file. This surface never opens a buffer — the
   * pane owns that — so the target is handed over rather than reached for here. */
  onDefinition: (target: MonacoLocation) => void
  /** The buffer's text moved because the user typed. Routed into the record and its
   * dirty flag by the pane's one writer, which answers the read/write gate. */
  onTextChange: (text: string) => void
}

// **The one caller of Monaco's model-marker API in the whole app.** A set arrives from
// outside — the module that decides *when* lives beside this pane, not in it — and this
// surface applies it to the model that is on screen at apply time. Nothing else marks a
// model, and no set is remembered here: a buffer swap disposes the previous model and
// drops its marks with it, so this call must be made again for a buffer that comes back
// rather than being cached against a model.
//
// **Replacement is whole** — Monaco's own semantics for `setModelMarkers`: the set handed
// over becomes the model's entire marker set for this owner, so an empty set clears the
// buffer. That is what makes a fixed defect's underline vanish; merging is how a stale
// squiggle survives its fix. There is deliberately no diffing step here "to avoid
// flicker".
//
// How a marked range renders is Monaco's: it positions and keyboard-handles that itself.
// No handler and no second text source may be added for it — the message is a plain
// string and Monaco escapes it like any other marker text.
const MARKER_OWNER = 'nojae-editor'

// The built-in engine publishes its whole output for a model under the model's language
// id as the owner, and the built-in language service is named by those same two ids —
// one list says both, so the owners and the defaults cannot drift apart.
const BUILTIN_MARKER_OWNERS = Object.freeze(['typescript', 'javascript'])

function builtinDefaultsFor(languageId: string) {
  const services = monaco.typescript
  if (!services) return null
  if (languageId === BUILTIN_MARKER_OWNERS[0]) return services.typescriptDefaults ?? null
  if (languageId === BUILTIN_MARKER_OWNERS[1]) return services.javascriptDefaults ?? null
  return null
}

export const MonacoEditor = forwardRef<MonacoEditorHandle, MonacoEditorProps>(
  function MonacoEditor(props, ref) {
    const host = useRef<HTMLDivElement>(null)
    const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
    const model = useRef<monaco.editor.ITextModel | null>(null)
    // The Ctrl-hover link's decoration collection: owned by the editor, so
    // `editor.dispose()` takes it with the rest. It hangs off the *editor* rather than
    // the model, so a buffer swap does not carry a stale underline to the new file.
    const link = useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
    // Whether the built-in engine is currently silenced for the model on screen. Per
    // model, not per pane: a buffer swap moves it with the buffer.
    const builtinSuppressed = useRef(false)
    // The props the listeners registered once at mount read back, and the swap effect
    // reads when it builds a model. Kept in a ref so a closure over the first render's
    // props is not how a pane ends up answering about the file it was born on. Assigned
    // by an effect declared first, so it is current for every other effect of the same
    // commit.
    const live = useRef(props)
    useEffect(() => {
      live.current = props
    })

    const editorOf = useCallback(() => editor.current, [])
    const modelOf = useCallback(() => model.current, [])
    const pathOf = useCallback(() => pathOfModel(model.current), [])
    const view = useMonacoViewState(editorOf, modelOf, pathOf)

    // --- the Ctrl-hover link -------------------------------------------------
    //
    // Monaco's own indicator cannot be used here: after a provider answers, its
    // contribution asks the text-model service for the **target** document, to show a
    // preview of it. In a standalone editor that service only answers for models that
    // already exist, so an ordinary answer — a name defined in another file, or outside
    // the workspace entirely — throws `Model not found`, the decoration is never applied,
    // and the user gets no indicator at all. The underline therefore stays this pane's to
    // paint.
    //
    // It is painted from the answer the pane already holds, and the gesture is what asks:
    // Monaco calls a definition provider on Ctrl+hover and on Ctrl+click alike, so
    // painting here costs **no second request** — the underline is a reading of an answer
    // the gesture produced anyway. A hover that resolves nothing paints nothing, which is
    // the point: the underline means a target exists.
    const clearLink = useCallback(() => {
      const collection = link.current
      if (!collection || collection.length === 0) return
      collection.clear()
    }, [])

    // Underline the word at `position`, or withdraw the underline when there is no word
    // to name (a pointer resting on whitespace).
    const paintLink = useCallback(
      (target: monaco.editor.ITextModel, position: monaco.Position) => {
        const word = target.getWordAtPosition(position)
        if (!word || !link.current) {
          clearLink()
          return
        }
        link.current.set([
          {
            range: new monaco.Range(
              position.lineNumber,
              word.startColumn,
              position.lineNumber,
              word.endColumn,
            ),
            options: { inlineClassName: DEFINITION_LINK_CLASS },
          },
        ])
      },
      [clearLink],
    )

    const handlers = useMemo(
      () => ({
        // The buffer's text has one writer: the pane's, which answers the read/write
        // gate, so a surface that ignored its read-only state cannot put bytes into the
        // record through the back door.
        onText: (text: string) => live.current.onTextChange(text),
      }),
      // Everything the handlers read is a ref, so this identity is stable and the model
      // surface is built once per pane.
      [],
    )

    const models = useMonacoModels(handlers)

    // What the language-server providers may ask of the pane. Everything they read is a
    // ref or a stable callback, so the registration set is built once per pane.
    const gestures = useMemo(
      () => ({
        currentPath: () => pathOfModel(model.current),
        reveal: (position: { line: number; column: number }) => view.reveal(position),
        definition: (target: MonacoLocation) => live.current.onDefinition(target),
        link: (target: monaco.editor.ITextModel, position: monaco.Position, painted: boolean) => {
          if (painted) paintLink(target, position)
          else clearLink()
        },
      }),
      [clearLink, paintLink, view],
    )

    const registerProviders = useLspProviders(gestures)

    // The modifier's own release, from anywhere on the page. Only the two keys that make
    // a Ctrl+click a Ctrl+click are watched: releasing any other key must not withdraw an
    // underline the pointer is still making true.
    const onWindowKeyUp = useCallback(
      (event: KeyboardEvent) => {
        if (event.key === 'Control' || event.key === 'Meta') clearLink()
      },
      [clearLink],
    )

    // --- the built-in engine, silenced per buffer -----------------------------
    //
    // Monaco's own JavaScript/TypeScript engine draws marks too, and on a buffer a
    // declared server answers for the two engines would disagree about one file. The
    // built-in switch is **per language** — the TypeScript mode's diagnostics options and
    // the validation providers it registers — so flipping it would delete the only marks a
    // `.ts` buffer has when no declared server claims it. The rule here is therefore **per
    // buffer**: the built-in engine is silenced for the model on screen, and only that
    // model, while a declared server answers for that buffer's path.
    //
    // *Which server answers* is not decided here. It is the status field's own answer
    // (`store/editor-status.ts` — the hub's reply to the `status` action, off and errored
    // vocabulary included), read **live** at the moment of the sweep and never captured at
    // mount: a server that finishes starting, a hub restart or a switch moved in the Tools
    // panel changes that answer while the model stays the same model. So no second
    // path→server rule is written here, and nothing is compressed to a boolean: the
    // answer's reason is still the bar's to show.
    //
    // The silencing is per **marker owner**, the nearest thing to a per-model override this
    // build of Monaco offers: it publishes no model-side diagnostics-provider registration,
    // so what a model's own validation *is* cannot be overridden, but the built-in engine
    // publishes its whole output under the owner. Dropping that entry for **this model and
    // no other** removes both halves at once — the syntax check and the semantic one — so
    // one file speaks with one voice, and a neighbouring `.ts` buffer nothing claims keeps
    // its marks.
    //
    // Restoring is the same rule's other half. The engine's own revalidation is requested —
    // its diagnostics options re-set to the value they already carry, which is the
    // documented "recompute diagnostics" trigger of the language service — so the marks
    // return without a re-created model, a re-opened document or a reload.
    //
    // **A marker set is never removed, replaced or overridden here.** The declared server's
    // marks are ours (`MARKER_OWNER`) and this sweep only ever names the built-in owners:
    // the two are different channels.
    const clearBuiltinMarkers = useCallback((target: monaco.editor.ITextModel) => {
      for (const owner of BUILTIN_MARKER_OWNERS) {
        const published = monaco.editor.getModelMarkers({ owner, resource: target.uri })
        if (!published || published.length === 0) continue
        monaco.editor.setModelMarkers(target, owner, [])
      }
    }, [])

    // Ask the built-in engine to recompute this model's marks. Re-setting the options it
    // already holds is the language service's own "diagnostics are stale" trigger: the
    // value does not change, so nothing about the engine's answer does — it only repaints
    // what an unclaimed buffer should be showing anyway.
    const requestBuiltinRevalidation = useCallback((target: monaco.editor.ITextModel) => {
      const defaults = builtinDefaultsFor(target.getLanguageId())
      if (!defaults?.getDiagnosticsOptions || !defaults?.setDiagnosticsOptions) return
      defaults.setDiagnosticsOptions(defaults.getDiagnosticsOptions())
    }, [])

    // Re-evaluate the one rule for the model on screen: silence it while a declared server
    // answers for its path, hand the question back to the defaults when one stops. Called
    // at every moment the answer can move — mount, a buffer swap, the status answer
    // landing, and the built-in engine publishing afresh.
    const sweepBuiltinSuppression = useCallback(() => {
      const target = model.current
      if (!target) return
      if (builtinValidationOverride(useEditorStatusStore.getState(), pathOfModel(target))) {
        builtinSuppressed.current = true
        clearBuiltinMarkers(target)
        return
      }
      if (!builtinSuppressed.current) return
      builtinSuppressed.current = false
      requestBuiltinRevalidation(target)
    }, [clearBuiltinMarkers, requestBuiltinRevalidation])

    // The definition gesture, shared by F12 and by the Ctrl+click opener the model
    // surface registers, so the two cannot disagree: ask, map, then land the caret. A
    // target in this file goes through the pane's own reveal (its queue and its clamp — a
    // buffer may still be being fetched); a target in another file is handed to the pane,
    // which owns opening buffers.
    //
    // An empty answer is a no-op: no throw, no notice, no visible change. F12 is *our*
    // command, so it simply does nothing — handing the keystroke back to Monaco's own
    // action would raise its "No definition found" message, which is a notice this pane
    // never shows. Ctrl+click needs no such care: it is Monaco's own gesture, so a `null`
    // from our provider already lets it fall through to whatever it would have done on its
    // own — for TypeScript and JavaScript, the built-in worker's definition, i.e. exactly
    // today's behaviour.
    const goToDefinition = useCallback(async () => {
      const surface = editor.current
      const target = model.current
      if (!surface || !target) return
      const path = pathOfModel(target)
      const position = surface.getPosition()
      if (!path || !position) return
      const answer = await askDefinition(path, position)
      if (!answer) return
      if (answer.path === path) {
        const reveal = revealFor(answer)
        if (reveal) view.reveal(reveal)
        return
      }
      const elsewhere = wireLocationToMonaco(answer)
      if (elsewhere) live.current.onDefinition(elsewhere)
    }, [view])

    // --- mount: the editor, once ---------------------------------------------

    useEffect(() => {
      const hostNode = host.current
      if (!hostNode) return

      const releaseTheme = ensureMonacoTheme()
      const created = models.create(live.current.path, live.current.content, live.current.language)
      model.current = created
      editor.current = monaco.editor.create(hostNode, {
        model: created,
        automaticLayout: true,
        theme: appMonacoTheme(),
        readOnly: live.current.readonly,
        domReadOnly: live.current.readonly,
        ariaLabel: live.current.ariaLabel,
        // Monaco's native EditContext input surface is still marked experimental. The legacy
        // hidden textarea is the longer-tested path; it is used here while the non-US keyboard
        // behaviour of the EditContext path is being checked.
        editContext: false,
        // The viewer shape: no sticky scroll, which costs width this pane does not have
        // next to the tree and the terminal strip. The minimap is the exception worth
        // paying that width for: it is how you scrub a long file, so it never autohides (an
        // autohidden minimap is a slider you cannot grab) and its slider is always shown
        // rather than only on hover. It draws colour blocks instead of glyphs — unreadable
        // at this scale, and they cost render time. `maxColumn` is the width budget for
        // this narrow pane.
        minimap: {
          enabled: true,
          autohide: 'none',
          showSlider: 'always',
          renderCharacters: false,
          maxColumn: 80,
        },
        stickyScroll: { enabled: false },
        // The lanes are where Monaco puts a problem that is off screen, so they are on:
        // "how bad is this file, and roughly where" is exactly the question a long file
        // raises. The gutter icon column stays off — a per-line icon duplicates a mark
        // already visible on the line itself and costs horizontal space this pane cannot
        // spare. Only the cursor mark is suppressed.
        overviewRulerLanes: 2,
        hideCursorInOverviewRuler: true,
        overviewRulerBorder: false,
        scrollBeyondLastLine: false,
        renderLineHighlight: 'line',
        glyphMargin: false,
        // **Not the default, on purpose.** Monaco's default is `'editable'`, whose filter is
        // literally "hide validation decorations when the editor is read-only" — and this
        // pane *is* read-only while a chat reply streams, i.e. exactly when someone is
        // reading code rather than editing it. Leave this at the default and every squiggle
        // vanishes during a live reply: the feature works in testing and fails in use.
        renderValidationDecorations: 'on',
        folding: true,
        wordWrap: 'off',
        smoothScrolling: true,
        padding: { top: 8, bottom: 8 },
        ...monacoFontOptions(),
        fontSize: 13,
        lineHeight: 20,
        renderWhitespace: 'none',
        scrollbar: {
          verticalScrollbarSize: 10,
          horizontalScrollbarSize: 10,
          useShadows: false,
        },
      })

      link.current = editor.current.createDecorationsCollection()

      // The underline stops being true when the pointer moves without the modifier, on any
      // edit, whenever the pane scrolls, and when the buffer changes. Each of these
      // withdraws it; a later Ctrl+hover paints it again from a fresh answer. Registered on
      // the editor, so they cost nothing after dispose.
      editor.current.onMouseMove((event) => {
        if (!link.current?.length) return
        if (!event.event.ctrlKey && !event.event.metaKey) clearLink()
      })
      editor.current.onDidChangeModelContent(clearLink)
      editor.current.onDidScrollChange(clearLink)
      editor.current.onDidChangeModel(clearLink)
      // The release is heard on the **window**, not on the editor: the modifier is let go
      // wherever the focus happens to be (the pointer hovered the pane, it never had to
      // focus it), and Monaco's own `onKeyUp` only fires while the editor holds focus.
      // Listening on the editor alone leaves the underline painted after the key is up,
      // which is the indicator stuck on.
      window.addEventListener('keyup', onWindowKeyUp)

      // The quick-open chord: Ctrl+P inside the pane raises the dialog. Registered through
      // the command API — the one path that beats Monaco's internal keybinding service —
      // and `preventDefault` is implied: a command that runs has consumed the keystroke,
      // so Print never fires while the pane holds focus. Only while the pane has a dialog
      // to raise: a chord that takes the key and answers nothing is the worse choice.
      if (live.current.onQuickOpen) {
        editor.current.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () =>
          live.current.onQuickOpen?.(),
        )
      }
      // F12, the keyboard half of "go to definition", registered the same way and for the
      // same reason. Ctrl+click needs no keybinding of its own — it is Monaco's own gesture
      // for this — so it is claimed through the editor opener instead, and both reach the
      // same answer.
      editor.current.addCommand(monaco.KeyCode.F12, () => void goToDefinition())

      const disposables = registerProviders()

      // The built-in engine's own publication is another moment its answer can move: it
      // repaints after every edit's debounce, so a suppressed model's set is dropped as it
      // appears rather than polled for. Registered beside the providers and disposed with
      // them, so a remount leaves exactly one live set — two would clear each other's model
      // twice per publish. A resource this pane does not own is ignored.
      const markersSubscription = monaco.editor.onDidChangeMarkers((resources) => {
        const target = model.current
        if (!target) return
        const mine = target.uri.toString()
        if (!resources.some((uri) => uri.toString() === mine)) return
        if (!builtinValidationOverride(useEditorStatusStore.getState(), pathOfModel(target))) {
          return
        }
        builtinSuppressed.current = true
        clearBuiltinMarkers(target)
      })

      // A pane that mounts on a buffer whose server answer is already held silences the
      // built-in engine without waiting for the next status read.
      sweepBuiltinSuppression()

      // The caret's own channel: the one fact that moves per keystroke. Registered on the
      // editor like the events above, so it is disposed with it; the report is one
      // comparison in the store when the position has not moved.
      editor.current.onDidChangeCursorPosition((event) => {
        const path = pathOfModel(editor.current?.getModel())
        if (!path) return
        useEditorFactsStore.getState().reportCursor(path, cursorLabel(event.position))
      })

      // The four facts for the buffer the pane was born on, once the editor exists (a
      // report made earlier could not have named a caret).
      models.report(created, editor.current.getPosition())
      view.flush()

      return () => {
        releaseTheme()
        // The position of the buffer on screen goes with the surface, filed under its
        // path: a diff tab or a preview replaces the code pane, and coming back to the
        // file is a return to where it was left, not to the top of it. The memory is the
        // store's, so it outlives this unmount.
        const leaving = pathOfModel(model.current)
        const surface = editor.current
        if (leaving && surface) {
          useEditorStore.getState().rememberViewState(leaving, surface.saveViewState())
        }
        window.removeEventListener('keyup', onWindowKeyUp)
        markersSubscription.dispose()
        for (const disposable of disposables) disposable.dispose()
        builtinSuppressed.current = false
        // The collection belongs to the editor, which disposes it — dropping the reference
        // is all that is left, so a remount never paints through a handle from the previous
        // editor.
        link.current = null
        editor.current?.dispose()
        editor.current = null
        model.current?.dispose()
        model.current = null
        // No code surface is on screen any more (a diff tab, a preview tab, the last tab
        // closing): the facts go with it rather than being left describing a buffer nobody
        // can see.
        useEditorFactsStore.getState().clearEditorFacts()
      }
      // One editor per pane: the buffer it shows moves through the effects below, never by
      // re-creating this one.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // --- a buffer swap: the model moves, the editor does not ------------------

    const shownPath = useRef(props.path)
    useEffect(() => {
      const surface = editor.current
      if (!surface || shownPath.current === props.path) return
      shownPath.current = props.path
      const previous = model.current
      // The outgoing buffer's position, filed under the path it belongs to, **before**
      // `setModel`: `saveViewState` reads the model that is attached at call time. A
      // buffer with no path named has nothing to file it under and is skipped.
      view.save(pathOfModel(previous))

      const created = models.create(props.path, props.content, props.language)
      model.current = created
      surface.setModel(created)
      previous?.dispose()

      // Back to where this buffer was last read or edited. Applied before the reveal below,
      // so a deliberate "go to this hit" still wins over the remembered position — a reveal
      // is a request about where to *be*, and the restored state is only where the user
      // *was*.
      view.restore(props.path)
      // The answer moves with the buffer: the previous model's answer is never applied to
      // the new one, and the new buffer may be one no server claims, in which case its
      // built-in marks stay exactly as they are.
      builtinSuppressed.current = false
      sweepBuiltinSuppression()
      // The four facts move with the buffer: the indentation, the line ending and the kind
      // are the *new* model's, never the previous one's residue. `restoreViewState` moved
      // the caret, so this report is the one that puts the remembered line in the status
      // bar.
      models.report(created, surface.getPosition())
      // The swap cleared the cursor, exactly as `setValue` does, so a reveal queued for this
      // buffer is applied here — the first moment the new model is the one on screen.
      view.flush()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.path, models, sweepBuiltinSuppression, view])

    // Content: go through the model, never `create` again. The guard matters: `setValue`
    // clears the undo stack and the cursor/selection, so it must not run when the text
    // already matches (an unrelated re-render, a reload that changed nothing, the buffer
    // swap above that built the model with this very text, or the edit the pane stored
    // back out of what this surface emitted).
    //
    // **A tab switch moves `path` and `content` in the same commit, and this effect can be
    // reached first.** Writing the incoming buffer's text into the model that is on screen
    // would then be doubly wrong: it is not a buffer swap at all, and `setValue` wipes the
    // caret and the scroll offset of the file the user is leaving — before the swap effect
    // above gets to save them, which is why a switch used to lose the position even once
    // the save/restore existed. So the guard is the *buffer's identity*, not only the text:
    // a change that belongs to another path is the swap's to apply, through the model the
    // swap creates. (`pathOfModel` and not the previous prop, because the props have
    // already moved, and `|| null` so "no buffer named yet" agrees with itself: the model's
    // own path is `null` for an unnamed buffer while the prop is the empty string.)
    //
    // Line endings need no handling here beyond letting the model do it: `setValue` builds
    // the model's EOL from the text it is given (the majority of `\r\n` over `\n`), so a
    // CRLF file keeps CRLF, the caret's Enter inserts CRLF, and every `getValue()` the pane
    // saves back is written with that EOL. The server never normalises — what the model says
    // is what lands. The one thing that does not survive is a file with *mixed* endings,
    // which the model resolves to its dominant form on load: the same normalising any
    // editor with a single EOL per buffer does, and a reason the save goes through the mtime
    // guard rather than trusting the buffer to be byte-identical.
    useEffect(() => {
      const target = model.current
      if (!target || target.isDisposed()) return
      if (pathOfModel(target) !== (props.path || null)) return
      if (target.getValue() === props.content) return
      const release = models.markExternal(target)
      try {
        target.setValue(props.content)
      } finally {
        release()
      }
      // A new text re-resolves the model's own facts — the line ending above all, since
      // `setValue` rebuilds it from the text it is handed.
      models.report(target, editor.current?.getPosition() ?? null)
      // `setValue` cleared the cursor, so a reveal queued for this buffer (a hit clicked
      // while its file was still being fetched) is applied here — the first moment the new
      // text is in the model. Draining anywhere earlier is the synchronous-reveal bug the
      // queue exists to avoid.
      view.flush()
    }, [props.content, props.path, models, view])

    useEffect(() => {
      const target = model.current
      if (target && !target.isDisposed()) {
        monaco.editor.setModelLanguage(target, monacoLanguageId(props.language))
      }
    }, [props.language])

    useEffect(() => {
      const surface = editor.current
      if (!surface) return
      surface.updateOptions({ readOnly: props.readonly, domReadOnly: props.readonly })
    }, [props.readonly])

    // `ariaLabel` is a construction-time option, so switching the active buffer (same
    // editor, new file) would otherwise leave the screen-reader label stuck on the first
    // file opened. It rides the same `updateOptions` path.
    useEffect(() => {
      editor.current?.updateOptions({ ariaLabel: props.ariaLabel })
    }, [props.ariaLabel])

    // The server answer can move while the buffer does not: a hub restart, a server that
    // finishes starting, a switch moved in the Tools panel. Read **live** — this effect
    // re-runs the one rule, so the override's answer changes with the state and the model
    // is never re-created, re-opened or reloaded to make it take effect. Two dependencies:
    // the path the answer is keyed by, and the envelope itself.
    const statusPath = useEditorStatusStore((state) => state.path)
    const statusAnswer = useEditorStatusStore((state) => state.answer)
    useEffect(() => {
      sweepBuiltinSuppression()
    }, [statusPath, statusAnswer, sweepBuiltinSuppression])

    useImperativeHandle(
      ref,
      () => ({
        revealPosition: (position: unknown) => view.reveal(position),
        focus: () => view.focus(),
        setMarkers: (markers) => {
          const target = model.current
          // No buffer named yet (an empty path) has nothing to mark: a no-op, never a
          // throw. The model is read *here* rather than captured, and its own URI is what
          // says which buffer it is, so a set applied after a swap reaches the new model
          // and a path-less one reaches nothing.
          if (!target || target.isDisposed() || !pathOfModel(target)) return
          monaco.editor.setModelMarkers(target, MARKER_OWNER, markers ?? [])
        },
      }),
      [view],
    )

    return (
      <>
        {/* The DOM widgets the colour map cannot reach (find/replace, the suggest widget,
            the hover) and the Ctrl-hover underline. */}
        <Global styles={monacoWidgetStyles} />
        {/* The host is the element Monaco builds inside: it must stay empty of app markup.
            Monaco fills its host and never sizes it, so the host takes the pane and
            Monaco's own `automaticLayout` observes this box. A spec scopes its queries to
            the pane's own `editor-code-surface`, which is this element's parent. */}
        <div ref={host} style={{ width: '100%', height: '100%', minHeight: 0 }} />
      </>
    )
  },
)
