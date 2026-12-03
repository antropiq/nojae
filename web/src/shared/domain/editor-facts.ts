// The Editor status bar's *editor* half: the four facts about the buffer on
// screen — where the caret is, how the buffer indents, which line ending it uses
// and what kind of file it is.
//
// It is here, not in a component, for the same reason the Monaco surface module
// holds the reveal clamp: the surface owning the Monaco instance cannot be driven
// in jsdom, so every choice these labels embody is a pure function over values a
// model and an editor already answer. The component reads them, formats nothing,
// decides nothing.
//
// Two rules the labels keep:
//
//   * **A label is a short phrase, never a sentence** — the strip is one row of
//     chrome.
//   * **A fact that cannot be determined is `null`, never a guess** — an
//     unanswered field is absent rather than reading `Ln 0, Col 0`.
//
// Encoding is the one fact the app deliberately leaves out: the bundled editor
// has no text-encoding concept (it assumes text arrived already decoded), so the
// only honest source would be the server's read payload — a different feature.

/** A caret position, as the editor reports it: both numbers count from one. */
export type CursorPosition = { lineNumber: number; column: number }

/** The indentation a model resolved for its text. */
export type IndentationOptions = {
  insertSpaces?: boolean
  tabSize?: number
  indentSize?: number | string
}

/** One entry of the editor's language registry — the id and the names it answers to. */
export type LanguageEntry = { id?: string; aliases?: readonly (string | undefined)[] }

/**
 * The caret's place in the buffer, in the strip's own phrasing: `Ln 32, Col 23`.
 * The editor counts both from one, so no conversion happens here. A position
 * that is not two positive integers is `null`, never `Ln 0, Col 0`.
 */
export function cursorLabel(position: CursorPosition | null | undefined): string | null {
  if (!position || typeof position !== 'object') return null
  const { lineNumber, column } = position
  if (!Number.isInteger(lineNumber) || !Number.isInteger(column)) return null
  if (lineNumber < 1 || column < 1) return null
  return `Ln ${lineNumber}, Col ${column}`
}

/**
 * How the buffer indents, as *the model resolved it*: creating the model runs the
 * editor's indentation guesser over the text, so these numbers are read from the
 * file. `insertSpaces` picks the wording — `Spaces: 2` or `Tab: 4` (the width a
 * tab is drawn at).
 */
export function indentationLabel(options: IndentationOptions | null | undefined): string | null {
  if (!options || typeof options !== 'object') return null
  const tabSize =
    typeof options.tabSize === 'number' && Number.isInteger(options.tabSize)
      ? options.tabSize
      : null
  if (options.insertSpaces) {
    const indentSize = options.indentSize
    const width =
      typeof indentSize === 'number' && Number.isInteger(indentSize) ? indentSize : tabSize
    return width ? `Spaces: ${width}` : null
  }
  return tabSize ? `Tab: ${tabSize}` : null
}

/**
 * The buffer's line ending, in the two spellings an editor shows. The input is a
 * model's `getEOL()` — the sequence itself, `'\n'` or `'\r\n'` — rather than the
 * enum it answers with, so this module needs no editor import and no magic
 * number: a mixed-ending file resolves to its dominant form, which is what the
 * model reports and the pane saves back.
 */
export function eolLabel(eol: string | null | undefined): 'LF' | 'CRLF' | null {
  if (eol === '\r\n') return 'CRLF'
  if (eol === '\n') return 'LF'
  return null
}

/**
 * The file's kind, as a reader would name it: `JSON`, `Python`, `Plain Text`.
 * The name comes from the editor's language registry — the `aliases` a
 * registration carries — so the strip cannot drift from the grammar the pane
 * tokenizes with, and a new grammar needs no entry here. `languages` is the
 * registry's own listing; an id with no registration falls back to the id
 * itself, which is still a true answer.
 */
export function languageDisplayName(
  languageId: string | null | undefined,
  languages: readonly LanguageEntry[] | null | undefined,
): string | null {
  if (typeof languageId !== 'string' || !languageId) return null
  const entry = languages?.find((language) => language?.id === languageId)
  const alias = entry?.aliases?.find((name) => typeof name === 'string' && name.trim())
  return alias?.trim() || languageId
}
