import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker'
import CssWorker from 'monaco-editor/language/css/css.worker.js?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker.js?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker'

import { MONO_FONT_FAMILY_CSS_VAR, mono } from '../../app/theme/mono'
import { THEME_ATTRIBUTE } from '../../app/pre-paint'

// Workers are configured once per page, before any editor exists: Monaco asks
// `MonacoEnvironment.getWorker(label)` at first use of each language service,
// and Vite's `?worker` suffix is what turns each worker source into a
// same-origin module worker instead of a fetch of an unbundled file.
//
// The label is chosen by Monaco, not by us: `editorWorkerService` for the core
// worker, otherwise the language id (`json`, `css`/`scss`/`less`,
// `html`/`handlebars`/`razor`, `typescript`/`javascript`). Anything unmapped
// falls back to the editor worker — a wrong worker fails the language service, a
// missing one fails the editor.
//
// It lives here rather than inside the editor component because *both* Monaco
// surfaces (the code pane and the diff viewer) need it, and a module-scoped side
// effect in one component only happens to run before the other one imports it.
export function ensureMonacoWorkers(): void {
  if (globalThis.MonacoEnvironment) return
  globalThis.MonacoEnvironment = {
    getWorker(_workerId, label) {
      switch (label) {
        case 'json':
          return new JsonWorker()
        case 'css':
        case 'scss':
        case 'less':
          return new CssWorker()
        case 'html':
        case 'handlebars':
        case 'razor':
          return new HtmlWorker()
        case 'typescript':
        case 'javascript':
          return new TsWorker()
        default:
          return new EditorWorker()
      }
    },
  }
}

// Monaco's own JavaScript/TypeScript engine validates every model it is handed, and a
// model here carries a synthetic URI: the engine sees one isolated file with no project
// behind it, so its verdicts are wrong by construction — the language server is the only
// thing that knows the project. All three diagnostics layers are off for both languages,
// for the whole page, and written **once**: re-setting the options fires the language
// service's change event, which makes the built-in adapter re-validate every model.
// Editing services (completion, hover, formatting, tokenization) are untouched.
const SILENCED_DIAGNOSTICS_OPTIONS = Object.freeze({
  noSyntaxValidation: true,
  noSemanticValidation: true,
  noSuggestionDiagnostics: true,
})

let builtinValidationSilenced = false

export function ensureBuiltinValidationSilenced(): void {
  if (builtinValidationSilenced) return
  builtinValidationSilenced = true
  monaco.typescript.typescriptDefaults.setDiagnosticsOptions(SILENCED_DIAGNOSTICS_OPTIONS)
  monaco.typescript.javascriptDefaults.setDiagnosticsOptions(SILENCED_DIAGNOSTICS_OPTIONS)
}

// Monaco's monospace text comes from the theme's own monospace token rather than
// from a literal, so a Monaco surface cannot drift from the rest of the UI's
// monospace text. It is read when asked, not captured at import: an editor can
// be created long after boot, and the theme can change under it.
export function monoFontFamily(): string {
  const fromToken = getComputedStyle(document.documentElement)
    .getPropertyValue(MONO_FONT_FAMILY_CSS_VAR)
    .trim()
  return fromToken || mono.fontFamily
}

// The colour scheme is the single source of truth for light/dark: the
// `data-theme` attribute on `<html>`, written before first paint by the
// pre-paint script and flipped by the theme provider. The mapping is one line —
// but it must be *read* at mount and re-read on every change, because an editor
// can be created long after boot. The name it answers with is a registered
// Monaco theme, so a custom theme only has to register itself and be named here.
export function monacoThemeName(): string {
  return document.documentElement.getAttribute(THEME_ATTRIBUTE) === 'light' ? 'vs' : 'vs-dark'
}

// The reveal of a search hit: the coordinates come from a *scan*, which may be
// stale by the time the buffer holds the file. Monaco's behaviour for an
// out-of-range position is not part of this contract, so the clamp happens here
// — the line capped to the model's line count, the column to that line's max
// column.
//
// It is a pure helper taking the model facts as arguments (`lineCount` and a
// `maxColumnFor(line)` callback) because the only instance that knows them lives
// inside a component jsdom cannot drive: this is the half that can be tested
// without a browser. A position that is not two positive integers (absent,
// fractional, negative, NaN, not an object) answers `null`, so a reveal that
// cannot be applied is a no-op rather than an error the pane has to handle.
export interface RevealPosition {
  line: number
  column: number
}

export function clampReveal(
  position: unknown,
  lineCount: number,
  maxColumnFor: (line: number) => number,
): RevealPosition | null {
  if (!position || typeof position !== 'object') return null
  const { line, column } = position as Partial<RevealPosition>
  if (typeof line !== 'number' || typeof column !== 'number') return null
  if (!Number.isInteger(line) || !Number.isInteger(column)) return null
  if (line < 1 || column < 1) return null
  const clampedLine = Math.min(line, Math.max(lineCount, 1))
  return { line: clampedLine, column: Math.min(column, maxColumnFor(clampedLine)) }
}

// The server sends the language id it chose for a file
// (`core/editorfs/files.py`), and an unknown extension is honestly `plaintext`.
// One id needs a different grammar than its own name: a `.vue` file tokenizes as
// its template (`html`). `toml` is registered by this app (`monaco-toml.ts`),
// because the bundle ships no grammar for it and `ini` would tokenize it wrongly.
//
// This table is deliberately independent of the tree's icon table: the server's
// id answers "which grammar colours this file", an icon answers a different
// question, and the two must not be merged into one coarse mapping.
const LANGUAGE_BY_SERVER_ID: Record<string, string> = {
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  vue: 'html',
  json: 'json',
  markdown: 'markdown',
  html: 'html',
  css: 'css',
  scss: 'scss',
  toml: 'toml',
  yaml: 'yaml',
  shell: 'shell',
  rust: 'rust',
}

export function monacoLanguageId(id: string | undefined | null): string {
  return LANGUAGE_BY_SERVER_ID[id ?? ''] ?? 'plaintext'
}
