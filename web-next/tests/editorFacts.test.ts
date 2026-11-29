import { describe, expect, it } from 'vitest'

import {
  cursorLabel,
  eolLabel,
  indentationLabel,
  languageDisplayName,
  type CursorPosition,
  type IndentationOptions,
  type LanguageEntry,
} from '../src/shared/domain/editor-facts'

// ---------------------------------------------------------------------------
// The status bar's *editor* half: the four facts about the buffer on screen —
// caret, indentation, line ending, file kind.
//
// The whole point of putting the formatting in a domain module is that the
// surface owning the Monaco instance cannot be driven in jsdom, so the choices
// are asserted here, on plain values: what each label says, and — more
// importantly — that a fact nobody answered is `null` rather than a plausible
// lie.
// ---------------------------------------------------------------------------

describe('the caret label', () => {
  it('spells a position the way an editor does, one-based, with no conversion', () => {
    expect(cursorLabel({ lineNumber: 32, column: 23 })).toBe('Ln 32, Col 23')
    // The editor counts from one already: `1,1` is the first character.
    expect(cursorLabel({ lineNumber: 1, column: 1 })).toBe('Ln 1, Col 1')
  })

  // A fact that cannot be determined is null, never a guess: an unanswered
  // position must not print as `Ln 0, Col 0`.
  it('answers null for anything that is not a real position', () => {
    expect(cursorLabel(null)).toBeNull()
    expect(cursorLabel(undefined)).toBeNull()
    expect(cursorLabel({} as CursorPosition)).toBeNull()
    expect(cursorLabel({ lineNumber: 0, column: 1 })).toBeNull()
    expect(cursorLabel({ lineNumber: 1, column: 0 })).toBeNull()
    expect(cursorLabel({ lineNumber: 1.5, column: 2 })).toBeNull()
    expect(cursorLabel({ lineNumber: '3', column: 4 } as unknown as CursorPosition)).toBeNull()
  })
})

describe('the indentation label', () => {
  // Creating the model runs the editor's guesser, so these numbers are read from
  // the file rather than assumed — the label only says what the model resolved.
  it('names spaces with their width, and a tab with the width it is drawn at', () => {
    expect(indentationLabel({ insertSpaces: true, indentSize: 2, tabSize: 2 })).toBe('Spaces: 2')
    expect(indentationLabel({ insertSpaces: true, indentSize: 4, tabSize: 4 })).toBe('Spaces: 4')
    expect(indentationLabel({ insertSpaces: false, indentSize: 4, tabSize: 4 })).toBe('Tab: 4')
  })

  it('falls back to the tab width when the indent width is not a number', () => {
    // `indentSize: 'tabSize'` is the editor's internal "same as the tab" marker;
    // the resolved options carry a number, but a shape without one is still
    // answerable.
    expect(indentationLabel({ insertSpaces: true, tabSize: 8 })).toBe('Spaces: 8')
  })

  it('answers null when there is nothing to say', () => {
    expect(indentationLabel(null)).toBeNull()
    expect(indentationLabel({} as IndentationOptions)).toBeNull()
    expect(indentationLabel({ insertSpaces: false })).toBeNull()
  })
})

describe('the line-ending label', () => {
  it('says LF or CRLF, from the sequence itself rather than an enum number', () => {
    expect(eolLabel('\n')).toBe('LF')
    expect(eolLabel('\r\n')).toBe('CRLF')
  })

  it('answers null for a sequence that is neither', () => {
    expect(eolLabel('')).toBeNull()
    expect(eolLabel('\r')).toBeNull()
    expect(eolLabel(undefined)).toBeNull()
    expect(eolLabel(0 as unknown as string)).toBeNull()
  })
})

describe('the file-kind label', () => {
  // The name comes from the editor's own registry, so the strip cannot drift
  // from the grammar the pane is tokenizing with.
  const LANGUAGES: LanguageEntry[] = [
    { id: 'json', aliases: ['JSON', 'json'] },
    { id: 'python', aliases: ['Python', 'py'] },
    { id: 'plaintext', aliases: ['Plain Text', 'text'] },
  ]

  it("uses the grammar's own first alias", () => {
    expect(languageDisplayName('json', LANGUAGES)).toBe('JSON')
    expect(languageDisplayName('python', LANGUAGES)).toBe('Python')
    expect(languageDisplayName('plaintext', LANGUAGES)).toBe('Plain Text')
  })

  // An id with no registration is still a true answer — the id itself — rather
  // than a blank where a file's kind should be.
  it('falls back to the id when the registry has no entry for it', () => {
    expect(languageDisplayName('toml', LANGUAGES)).toBe('toml')
    expect(languageDisplayName('json', [])).toBe('json')
    expect(languageDisplayName('json', undefined)).toBe('json')
  })

  it('answers null only when there is no id at all', () => {
    expect(languageDisplayName('', LANGUAGES)).toBeNull()
    expect(languageDisplayName(null, LANGUAGES)).toBeNull()
    expect(languageDisplayName(undefined, LANGUAGES)).toBeNull()
  })
})
