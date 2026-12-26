// The diff tab's surface: the two texts the server sent for one path (`GET
// /api/fs/diff` — the file as of HEAD on the left, the file on disk on the right),
// rendered by Monaco's own diff editor.
//
// It is a **second** Monaco surface, deliberately not the code pane's: a diff editor
// needs two models and cannot share the single model the code pane swaps between
// buffers. Nothing here decides what a diff *is* — no patch parsing, no local
// baseline — Monaco computes and renders the hunks.
//
// Two things are load-bearing and easy to break:
//
//   * the model pair is attached with `setModel` **after** construction, never as a
//     `model` option: the diff editor forwards its options into each of the two
//     editors it builds, and handing those the `{original, modified}` pair makes every
//     inner editor treat it as a diff model and build editors again — infinite
//     recursion, `RangeError: Maximum call stack size exceeded`;
//   * content changes go through the **models**, never by re-creating the surface: a
//     new model pair would throw away the computed diff, the folded unchanged runs and
//     the scroll position for what is usually one edited line.
//
// The surface is a **reader**: nothing can be typed into it, and there is no affordance
// here to move one side over the other — the two sides are the server's answer, and
// choosing what survives is done in the buffer, not in a view.
//
// Its colours and its monospace family come from the app's theme, never from a literal
// here (`monaco-theme.ts`), and both are re-read when the theme attribute moves, so a
// live diff changes with the UI.
//
// And it **reports no buffer facts**. The status bar's line, column, indentation, line
// ending and grammar belong to a buffer, and a diff tab has two texts and no buffer:
// the fields are *absent*, never the previous buffer's values. The code surface clears
// them when it goes away; clearing them again on this mount is what makes the absence
// this tab's own promise rather than a side effect of the order the two branches swap
// in.

import { useEffect, useRef } from 'react'
import { Global } from '@emotion/react'
import * as monaco from 'monaco-editor'

import { i18n, useTranslation } from '../../../shared/i18n'
import {
  ensureBuiltinValidationSilenced,
  ensureMonacoWorkers,
  monacoLanguageId,
} from '../monaco-surface'
import { ensureTomlLanguage } from '../monaco-toml'
import {
  appMonacoTheme,
  ensureMonacoTheme,
  monacoFontOptions,
  monacoWidgetStyles,
} from '../monaco-theme'
import { useEditorFactsStore } from '../../../store/editor-facts'

// The worker bootstrap, the app's TOML grammar and the two Monaco schemes are
// page-level: both Monaco surfaces need them, and a module-scoped side effect in one
// component only happens to run before the other one imports it.
ensureMonacoWorkers()
ensureTomlLanguage()
ensureBuiltinValidationSilenced()

/** Below this width a pane of two columns is unreadable, so Monaco falls back to its
 * inline (unified) view. The number is the pane's, not Monaco's default. */
export const DIFF_INLINE_BREAKPOINT = 620

/** How much of the unchanged run around a hunk stays visible when the rest is folded
 * away — enough to see that a change is inside the function it belongs to. */
export const DIFF_CONTEXT_LINES = 3

export interface MonacoDiffViewerProps {
  /** The left side: as of the last commit for a git diff, as it is on disk now for a
   * conflict comparison. The pane's note line is what says which. */
  original: string
  /** The right side: as it sits on disk. */
  modified: string
  /** Both sides take the file's own language: the grammar is what colourises the
   * changed lines. */
  language: string
  ariaLabel: string
}

/** The options that make this a *reader* of a diff rather than a second code pane: no
 * minimap (a diff already spends its width on two columns), no sticky scroll, no
 * overview ruler, and whitespace treated as a change — Git's own default for a plain
 * `git diff`, and the difference a reader came here to see. */
function diffOptions(ariaLabel: string): monaco.editor.IStandaloneDiffEditorConstructionOptions {
  return {
    automaticLayout: true,
    theme: appMonacoTheme(),
    readOnly: true,
    originalEditable: false,
    renderSideBySide: true,
    useInlineViewWhenSpaceIsLimited: true,
    renderSideBySideInlineBreakpoint: DIFF_INLINE_BREAKPOINT,
    compactMode: true,
    ignoreTrimWhitespace: false,
    renderIndicators: true,
    // The margin's revert icon and the gutter menu are both ways of *applying* one
    // side to the other. This tab is a view; the buffer is where a change is made.
    renderMarginRevertIcon: false,
    renderGutterMenu: false,
    renderOverviewRuler: false,
    hideUnchangedRegions: { enabled: true, contextLineCount: DIFF_CONTEXT_LINES },
    minimap: { enabled: false },
    stickyScroll: { enabled: false },
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    overviewRulerBorder: false,
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    smoothScrolling: true,
    padding: { top: 8, bottom: 8 },
    ...monacoFontOptions(),
    fontSize: 13,
    lineHeight: 20,
    renderWhitespace: 'none',
    ariaLabel,
    // Each side names itself, so a reader (or a screen reader) never has to guess
    // which column is which from the note line alone.
    originalAriaLabel: i18n.t('editor.area.diffOriginalSide', { label: ariaLabel }),
    modifiedAriaLabel: i18n.t('editor.area.diffModifiedSide', { label: ariaLabel }),
    scrollbar: {
      verticalScrollbarSize: 10,
      horizontalScrollbarSize: 10,
      useShadows: false,
    },
  }
}

export function MonacoDiffViewer(props: MonacoDiffViewerProps) {
  // Subscribed so a language switch re-runs the label effect below: the surface is
  // built once per tab, and nothing else about its props changes when the language
  // does.
  useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const diff = useRef<monaco.editor.IStandaloneDiffEditor | null>(null)
  const original = useRef<monaco.editor.ITextModel | null>(null)
  const modified = useRef<monaco.editor.ITextModel | null>(null)

  // The props the effects read back. Kept in a ref so the surface created once at
  // mount is built from what the tab holds *now*, and the effects below can each name
  // the one thing they apply.
  const live = useRef(props)
  useEffect(() => {
    live.current = props
  })

  useEffect(() => {
    const node = host.current
    if (!node) return

    // Absent, not stale: see the header. Done before the surface exists, so there is
    // no moment in which the bar still describes the buffer this tab replaced.
    useEditorFactsStore.getState().clearEditorFacts()

    const releaseTheme = ensureMonacoTheme()
    const language = monacoLanguageId(live.current.language)
    // The two models carry no URI of the code pane's scheme, so the language-server
    // providers never answer for them: a diff tab is not a buffer a server claims.
    original.current = monaco.editor.createModel(live.current.original, language)
    modified.current = monaco.editor.createModel(live.current.modified, language)
    const created = monaco.editor.createDiffEditor(node, diffOptions(live.current.ariaLabel))
    diff.current = created
    created.setModel({ original: original.current, modified: modified.current })

    return () => {
      releaseTheme()
      // Both halves: the editor (its DOM, its two inner editors, the ResizeObserver
      // behind `automaticLayout`) and the models (their worker-side mirrors and
      // tokenization caches).
      created.dispose()
      diff.current = null
      original.current?.dispose()
      original.current = null
      modified.current?.dispose()
      modified.current = null
    }
    // One surface per tab mount: the texts move through the effects below, never by
    // re-creating this one, and nothing reactive is read here.
  }, [])

  // Content goes through the *models*. The guard matters twice over: `setValue` throws
  // away the computed diff and the folded runs, and a re-render that changed nothing
  // must not look like an edit.
  useEffect(() => {
    const left = original.current
    const right = modified.current
    if (left && !left.isDisposed() && props.original !== left.getValue())
      left.setValue(props.original)
    if (right && !right.isDisposed() && props.modified !== right.getValue())
      right.setValue(props.modified)
  }, [props.original, props.modified])

  useEffect(() => {
    const language = monacoLanguageId(props.language)
    for (const model of [original.current, modified.current]) {
      if (model && !model.isDisposed()) monaco.editor.setModelLanguage(model, language)
    }
  }, [props.language])

  // `ariaLabel` is updatable, so switching between two diff tabs of different files
  // moves the label off the first one. The two side labels are construction-time only
  // (set in `diffOptions`), so they are not re-applied here — Monaco ignores them on
  // `updateOptions`.
  useEffect(() => {
    diff.current?.updateOptions({ ariaLabel: props.ariaLabel })
  }, [props.ariaLabel])

  return (
    <>
      {/* The DOM widgets Monaco cannot theme (the find widget a diff tab can still
          open, the hover). The same block the code pane renders — one source. */}
      <Global styles={monacoWidgetStyles} />
      {/* Monaco fills its host and never sizes it, so the host takes the pane and
          Monaco's own `automaticLayout` observes this box. The host must stay empty of
          app markup, and the testid is on it rather than on the two editors Monaco
          builds inside, which are not ours to name. */}
      <div
        ref={host}
        data-testid="editor-diff-viewer"
        style={{ width: '100%', height: '100%', minHeight: 0 }}
      />
    </>
  )
}
