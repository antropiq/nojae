// The pure half of the Editor pane's language-server feature: the wire shapes
// `POST /api/lsp/query` answers with, mapped onto the types Monaco's providers
// take. No React, no request, no editor instance — the same split
// `monaco-surface.ts` makes for the reveal clamp, so the mappings are testable
// in jsdom without mounting an editor.
//
// Three rules live here and are the reason the module exists at all:
//
//   * **The `+1`/`-1` lives here and nowhere else.** LSP counts lines and
//     characters from zero, Monaco counts lines and columns from one, and both
//     count characters in UTF-16 code units — so the conversion is exactly `+1`
//     in each axis, with no encoding step and no surrogate handling. A provider
//     that re-derives it is the bug this module prevents.
//   * **The hover markdown is handed to Monaco as-is, with HTML support off.**
//     The app's rule is that all rendered HTML goes through the shared markdown
//     renderer rather than raw markup; Monaco's hover is not app markup, so the
//     rule is honoured by configuration at the provider. Do not "fix" this module
//     by adding a renderer here.
//   * **A model's URI is derived from its workspace path, and back.** The
//     derivation is a pure function of the path, so it belongs here rather than
//     in the component: a provider maps a model back to a path through it, and
//     the scheme is what the providers are registered against.
//
// The browser never speaks LSP: the shapes below are the app's own vocabulary,
// and no LSP method name or JSON-RPC frame appears in this file — the wire it
// maps is the query route's, and the hub is what speaks LSP.
//
// The diagnostics mapping lives here too: a wire item
// `{range: {start, end}, severity, message, code?, source?}` to a Monaco
// marker, plus the severity rule and the counts the Editor's status bar shows.
// It is here because this module owns the `+1`, and a marker needs it at both
// ends of a range; the rule that markers are replaced whole, so a fixed
// defect's underline disappears, is a property of `markersForDiagnostics` never
// merging with a previous list.

// The wire shapes are the query route's contract, declared once at the boundary
// (`shared/api/schema/lsp.ts`) because the store that holds the answer and this
// module that draws it both read them. They are re-exported here so the mapping
// reads as one module's vocabulary.
import type { WireDiagnostic, WirePosition, WireSeverity } from '../../shared/api/schema/lsp'

export type { WireDiagnostic, WirePosition, WireSeverity }

/** Monaco's 1-based coordinate pair. */
export interface MonacoPosition {
  lineNumber: number
  column: number
}

/** A wire location: a workspace-relative path plus the position to move to. */
export interface WireLocation {
  path: string
  line: number
  character: number
}

/** The same location in Monaco's coordinates, for a provider's answer. */
export interface MonacoLocation {
  path: string
  lineNumber: number
  column: number
}

/** A hover answer from the query route. */
export interface WireHover {
  markdown: string
  range: { start: WirePosition; end: WirePosition } | null
}

/** A Monaco marker, as `setModelMarkers` takes it. */
export interface MonacoMarker {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
  severity: number
  message: string
  /** Monaco's own marker code is a string (or a link); the wire may carry a number, so
   * the mapping turns it into the one form the API accepts. */
  code?: string
  source?: string
}

/**
 * The `status` answer the Editor's bar stores for one path — only the two fields
 * this module reads; the bar's own answer carries its reasons and its action too.
 */
export interface StatusAnswer {
  status: string
  server?: string | null
}

/** The bar's stored pair: what it asked about, and what it was answered. */
export interface StoredStatus {
  path: string | null
  answer: StatusAnswer | null
}

// The scheme every model in the Editor's code pane is created with, and the one
// the three providers are registered against — so they answer for this pane's
// models and nothing else.
//
// It is **synthetic, never `file://`**: a `file://` URI makes Monaco's built-in
// TypeScript worker try to resolve imports across files it does not have, which
// is a behaviour change nobody asked for. A synthetic scheme leaves that worker
// exactly as it is, which is also what makes it the fall-through target of a
// quiet answer.
export const EDITOR_URI_SCHEME = 'nojae-editor'

/**
 * A workspace-relative path -> the URI string the pane's model is created with.
 *
 * Stable for a path and reversible through `pathForEditorUri`. Each segment is
 * percent-encoded the way Monaco's own `toString()` encodes a path, so the two
 * spellings of one URI agree.
 */
export function editorUriFor(path: string | null | undefined): string {
  const encoded = String(path ?? '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `${EDITOR_URI_SCHEME}:/${encoded}`
}

/** Anything Monaco hands a provider that carries a URI's string form. */
interface UriLike {
  toString(): string
}

/**
 * The inverse: a model's URI — a string, or anything with a `toString` such as
 * Monaco's own `Uri` -> the workspace-relative path, or `null` when the URI is
 * not this pane's. `null` is the honest answer for a model the pane did not
 * create, and every caller treats it as "not mine" rather than as an error.
 */
export function pathForEditorUri(uri: string | UriLike | null | undefined): string | null {
  const text = typeof uri === 'string' ? uri : (uri?.toString?.() ?? '')
  const prefix = `${EDITOR_URI_SCHEME}:/`
  if (!text.startsWith(prefix)) return null
  try {
    return text
      .slice(prefix.length)
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/')
  } catch {
    // A malformed escape is not a path: the caller's answer is "not mine".
    return null
  }
}

/** LSP position -> Monaco position: exactly `+1` in each axis and nothing else. */
export function lspPositionToMonaco(position: WirePosition): MonacoPosition {
  return {
    lineNumber: position.line + 1,
    column: position.character + 1,
  }
}

/** Monaco position -> LSP position: the inverse, `-1` in each axis. */
export function monacoPositionToLsp(position: MonacoPosition): WirePosition {
  return {
    line: position.lineNumber - 1,
    character: position.column - 1,
  }
}

/**
 * A wire location -> `{path, lineNumber, column}`.
 *
 * `path` is already workspace-relative (the hub makes it so), so it travels
 * through untouched. A `null` answer — the server found no definition — is a
 * no-op returning `null`, never a throw: the gesture falls through to whatever
 * Monaco would have done on its own.
 */
export function wireLocationToMonaco(
  location: WireLocation | null | undefined,
): MonacoLocation | null {
  if (!location) return null
  const { lineNumber, column } = lspPositionToMonaco(location)
  return { path: location.path, lineNumber, column }
}

/** Monaco's hover shape, as a provider returns it. */
export interface MonacoHover {
  contents: { value: string }[]
  range: {
    startLineNumber: number
    startColumn: number
    endLineNumber: number
    endColumn: number
  } | null
}

/**
 * A wire hover -> Monaco's hover shape.
 *
 * The markdown is a string handed over verbatim (see the second rule at the top
 * of this file); the range is converted through the same `+1`, and is `null`
 * when the server named none — the markdown is still the answer. A `null` answer
 * is a no-op returning `null`.
 */
export function wireHoverToMonaco(hover: WireHover | null | undefined): MonacoHover | null {
  if (!hover) return null
  return {
    contents: [{ value: hover.markdown }],
    range: hover.range
      ? {
          startLineNumber: hover.range.start.line + 1,
          startColumn: hover.range.start.character + 1,
          endLineNumber: hover.range.end.line + 1,
          endColumn: hover.range.end.character + 1,
        }
      : null,
  }
}

/**
 * A wire location -> the arguments the pane's reveal takes (`{line, column}`,
 * 1-based). The clamp is `monaco-surface.ts`'s `clampReveal` and the reveal is
 * the pane's own method: neither is duplicated here. `null` in, `null` out.
 */
export function revealFor(
  location: WireLocation | null | undefined,
): { line: number; column: number } | null {
  const mapped = wireLocationToMonaco(location)
  return mapped ? { line: mapped.lineNumber, column: mapped.column } : null
}

// The four marker severities, by the names the wire uses, with Monaco's own
// numeric values. They are written out rather than imported from `monaco-editor`
// because this module stays free of the editor — the pin against the bundled
// enum lives in `tests/monacoLspUri.test.ts`, so a version bump that moved one
// fails there.
export const MARKER_SEVERITY: Readonly<Record<WireSeverity, number>> = Object.freeze({
  error: 8,
  warning: 4,
  info: 2,
  hint: 1,
})

/**
 * A wire severity -> Monaco's marker severity, defaulting to an error.
 *
 * The lookup is by an arbitrary string, which is what the wire sends: the
 * backend resolves an omitted or unknown severity to an error once, and this
 * repeats that answer rather than inventing a second one.
 */
export function markerSeverityFor(severity: string | null | undefined): number {
  return MARKER_SEVERITY[severity as WireSeverity] ?? MARKER_SEVERITY.error
}

/**
 * Errors and warnings are underlined, hints and information are counted only.
 *
 * Stated here once, because two consumers ask it — the markers, which are drawn
 * from this predicate, and the bar's counts, which are not.
 */
export function isUnderlined(item: { severity?: string } | null | undefined): boolean {
  const severity = markerSeverityFor(item?.severity)
  return severity === MARKER_SEVERITY.error || severity === MARKER_SEVERITY.warning
}

/** What the status bar shows for a buffer's items. */
export interface DiagnosticCounts {
  errors: number
  warnings: number
  total: number
}

/**
 * The counts the bar shows for a buffer's items: `errors`, `warnings`, and the
 * `total`.
 *
 * The total counts **every** item the server reported — hints and information
 * included — so an error/warning count alone is never mistaken for how much the
 * server said. Counted from the answer's items, not from the marker set: a hint
 * has a count and no underline.
 */
export function diagnosticCounts(
  items: readonly WireDiagnostic[] | null | undefined,
): DiagnosticCounts {
  const counts: DiagnosticCounts = { errors: 0, warnings: 0, total: 0 }
  for (const item of Array.isArray(items) ? items : []) {
    const severity = markerSeverityFor(item?.severity)
    if (severity === MARKER_SEVERITY.error) counts.errors += 1
    else if (severity === MARKER_SEVERITY.warning) counts.warnings += 1
    counts.total += 1
  }
  return counts
}

/**
 * **Is Monaco's built-in JavaScript/TypeScript engine to be silenced for this
 * buffer?**
 *
 * The answer to "does a declared server answer for this path" is not decided
 * here and must not be: it is the bar's own `status` answer, which the hub gives
 * from its own state (its off and errored vocabulary included). This function
 * only *reads* that answer, so the browser never grows a second path→server rule
 * and nothing is compressed to a boolean that loses the reasons the bar shows.
 *
 * Two arguments, because the bar's answer is **keyed by the path it was asked
 * about**: `asked` is that stored pair (`{ path, answer }` of the status store's
 * state) and `path` is the buffer on screen. An answer about any other path is
 * not an answer about this one, so it cannot silence this buffer.
 *
 * The result is either `null` — hand the question back to the defaults — or the
 * override itself, which always covers **both** halves: a file with a declared
 * server should speak with one voice.
 */
export function builtinValidationOverride(
  asked: StoredStatus | null | undefined,
  path: string | null | undefined,
): { syntactic: boolean; semantic: boolean } | null {
  if (!path || !asked || asked.path !== path) return null
  const answer = asked.answer
  if (!answer || answer.status !== 'ok' || !answer.server) return null
  return { syntactic: false, semantic: false }
}

/**
 * Whether a wire coordinate is one Monaco can be handed: two non-negative
 * integers. Anything else would be converted into a position near line 0, which
 * Monaco clamps into real code — a squiggle on innocent lines.
 */
function isWirePosition(position: unknown): position is WirePosition {
  if (!position || typeof position !== 'object') return false
  const { line, character } = position as Partial<WirePosition>
  return (
    typeof line === 'number' &&
    typeof character === 'number' &&
    Number.isInteger(line) &&
    Number.isInteger(character) &&
    line >= 0 &&
    character >= 0
  )
}

/**
 * One wire item -> one Monaco marker, or `null` for a shape this module cannot
 * map.
 *
 * Both ends go through `lspPositionToMonaco`, the one `+1`; the message travels
 * verbatim, and `code`/`source` are carried only when the server gave them — an
 * absent field stays absent rather than becoming a `null` rendered as text.
 */
export function markerForDiagnostic(item: unknown): MonacoMarker | null {
  if (!item || typeof item !== 'object') return null
  // The item arrives off the wire, so its shape is checked rather than trusted:
  // this is the boundary the module's types stop at.
  const wire = item as Partial<WireDiagnostic>
  const range = wire.range
  if (!range || !isWirePosition(range.start) || !isWirePosition(range.end)) {
    return null
  }
  const start = lspPositionToMonaco(range.start)
  const end = lspPositionToMonaco(range.end)
  const marker: MonacoMarker = {
    startLineNumber: start.lineNumber,
    startColumn: start.column,
    endLineNumber: end.lineNumber,
    endColumn: end.column,
    severity: markerSeverityFor(wire.severity),
    message: String(wire.message ?? ''),
  }
  if (wire.code != null) marker.code = String(wire.code)
  if (wire.source != null) marker.source = String(wire.source)
  return marker
}

/**
 * A buffer's whole marker set: the items worth underlining, in the server's
 * order, with the unmappable ones dropped.
 *
 * It never looks at a previous list and keeps no memory, so replacing the set
 * whole — the property that makes a fixed defect's underline disappear — is
 * structural here, not lucky.
 */
export function markersForDiagnostics(
  items: readonly WireDiagnostic[] | null | undefined,
): MonacoMarker[] {
  const markers: MonacoMarker[] = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!isUnderlined(item)) continue
    const marker = markerForDiagnostic(item)
    if (marker) markers.push(marker)
  }
  return markers
}
