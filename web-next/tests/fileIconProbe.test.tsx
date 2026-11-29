import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { FileIconProbe } from '../src/dev/file-icon-probe'
import {
  BY_EXTENSION,
  BY_NAME,
  BY_STEM,
  ICONS,
  type FileIconMark,
} from '../src/shared/domain/file-icons.generated'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

const TABLES: Record<string, Record<string, FileIconMark>> = { BY_NAME, BY_STEM, BY_EXTENSION }

function markByKey(): Array<[string, FileIconMark]> {
  return Object.entries(TABLES).flatMap(([table, entries]) =>
    Object.entries(entries).map(
      ([key, mark]) => [`${table}:${key}`, mark] as [string, FileIconMark],
    ),
  )
}

describe('the generated file-icon module', () => {
  it('holds a mark for every key of the three tables', () => {
    for (const [name, table] of Object.entries(TABLES)) {
      for (const [key, mark] of Object.entries(table)) {
        expect(mark, `${name}[${key}]`).toBeTypeOf('object')
        expect(mark.viewBox, `${name}[${key}].viewBox`).toMatch(/^[-0-9. ]+$/)
        expect(mark.markup, `${name}[${key}].markup`).toContain('<')
      }
    }
    expect(Object.keys(BY_EXTENSION).length).toBeGreaterThan(100)
    expect(Object.keys(BY_NAME).length).toBeGreaterThan(30)
    expect(Object.keys(BY_STEM).length).toBeGreaterThan(5)
  })

  it('carries the three state marks a row needs', () => {
    for (const mark of [ICONS.file, ICONS.folder, ICONS.folderOpen]) {
      expect(mark.viewBox).toMatch(/^[-0-9. ]+$/)
      expect(mark.markup).toContain('<path')
    }
  })

  it('emits no private-use code point — the marks are SVG, not font glyphs', () => {
    const text = JSON.stringify(TABLES) + JSON.stringify(ICONS)
    for (const character of text) {
      const codePoint = character.codePointAt(0) ?? 0
      const privateUse =
        (codePoint >= 0xe000 && codePoint <= 0xf8ff) ||
        (codePoint >= 0xf0000 && codePoint <= 0x10ffff)
      expect(privateUse, `U+${codePoint.toString(16)}`).toBe(false)
    }
  })

  it('keeps the marks free of anything a sanitiser would have to remove', () => {
    // The probe inlines a mark inside its own `<svg>` root, so the generator
    // must not emit a nested root, a script, a style block, an event handler or
    // a reference out of the document.
    for (const table of Object.values(TABLES)) {
      for (const mark of Object.values(table)) {
        expect(mark.markup).not.toMatch(/<svg/i)
        expect(mark.markup).not.toMatch(/<script|<style|<image/i)
        expect(mark.markup).not.toMatch(/\son[a-z]+=/i)
        expect(mark.markup).not.toMatch(/href\s*=\s*["'](?!#)/i)
      }
    }
  })

  it('namespaces every id, so two marks on one page cannot paint each other', () => {
    // An inlined SVG's ids are global to the document. `kotlin` and `maven` both
    // ship a gradient called `a`, so without a prefix one of them would be
    // painted with the other's colours. Many keys answer with the same mark, so
    // the check runs over the distinct mark objects, which the tables share by
    // reference.
    const marks = new Set<FileIconMark>(markByKey().map(([, mark]) => mark))
    const seen = new Map<string, FileIconMark>()
    for (const mark of marks) {
      const own = new Set(
        [...mark.markup.matchAll(/ id="([^"]+)"/g)].map((match) => match[1] ?? ''),
      )
      for (const id of own) {
        expect(seen.has(id), `the id ${id} is defined by two marks`).toBe(false)
        seen.set(id, mark)
      }
      const refs = [...mark.markup.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1] ?? '')
      for (const ref of refs) {
        expect(own.has(ref), `${ref} is referenced but not defined`).toBe(true)
      }
    }
    expect(seen.size).toBeGreaterThan(0)
  })
})

describe('the file icon probe page', () => {
  it('renders both colour schemes and one row per sample', () => {
    render(<FileIconProbe />)
    expect(screen.getByTestId('icon-probe-light')).toBeInTheDocument()
    expect(screen.getByTestId('icon-probe-dark')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^icon-probe-row-/)).toHaveLength(
      screen.getAllByTestId(/^icon-probe-mark-/).length,
    )
  })

  it('draws a real svg element for each mark, so the sanitiser kept it', () => {
    const { container } = render(<FileIconProbe />)
    const svgs = container.querySelectorAll('svg')
    expect(svgs.length).toBe(screen.getAllByTestId(/^icon-probe-mark-/).length)
    for (const svg of svgs) {
      expect(svg.getAttribute('viewBox')).toMatch(/^[-0-9. ]+$/)
      // A mark's first child can be a `<defs>` (the two gradient marks are);
      // what matters is that the sanitiser left drawable content behind.
      expect(svg.querySelectorAll('path, circle, rect, ellipse, polygon').length).toBeGreaterThan(0)
    }
  })
})
