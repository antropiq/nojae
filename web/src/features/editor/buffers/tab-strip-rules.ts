// The tab strip's decisions, kept apart from the strip that draws them.
//
// A chip is three buttons in one cell (a button cannot contain another), and which
// of them appears, what it is called and what it promises are answers a test can
// give with a plain record — no DOM, no layout. The strip itself only renders what
// is decided here.
//
// The freshness marker is the one affordance that has no text of its own, so its
// meaning travels twice: as the button's title, and as a visually hidden label
// inside the chip's accessible name. A conflict the user turned down is still
// unanswered, and this marker is how the answer set is reached again.

import { density } from '../../../app/theme/density'
import type { BufferRecord, DiffRecord, FileRecord } from '../../../shared/domain/editor-buffers'

/** The strip's own minimum height. The chips stretch to it, so a chip carrying the
 * freshness marker can still grow the row — it is a `min-height`, not a fixed height.
 * The tab strip is one of the four dense surfaces, so the number is the density
 * token's and not one of the strip's own. */
export const TAB_STRIP_MIN_HEIGHT = density.rowHeight

/** The three states a chip's marker answers, and `null` for a buffer the disk agrees with. */
export type StaleMark = 'deleted' | 'stale' | null

// The marker's wording is catalogue-driven (`editor.area.stale*`), kept as key
// maps so the strip reads them with `t(...)` at render time.
/** The marker's title key, per situation — the two are not the same news. */
export const STALE_TITLE_KEYS = {
  deleted: 'editor.area.staleTitleDeleted',
  stale: 'editor.area.staleTitleStale',
} as const

/** The accessible-name key of the marker button, per situation. */
export const STALE_ARIA_KEYS = {
  deleted: 'editor.area.staleAriaDeleted',
  stale: 'editor.area.staleAriaStale',
} as const

/** The hidden label that puts the marker into the chip's accessible name. */
export const STALE_LABEL_KEYS = {
  deleted: 'editor.area.staleLabelDeleted',
  stale: 'editor.area.staleLabelStale',
} as const

/** The freshness marker a record carries, or null. Only a file buffer can be stale:
 * a diff and a preview are views, and the probe never asks about them. */
export function staleMarkOf(record: BufferRecord): StaleMark {
  if (record.kind !== 'file') return null
  if (record.deleted) return 'deleted'
  if (record.stale) return 'stale'
  return null
}

/** Only a file buffer has unsaved work, so only its chip carries the dot. */
export function isDirtyTab(record: BufferRecord): boolean {
  return record.kind === 'file' && record.dirty
}

/** The strip's own title: what the whole strip is about, plus how much of it is
 * work that exists only in this page. */
export function stripTitleKey(dirtyCount: number): string {
  return dirtyCount ? 'editor.area.stripUnsaved' : 'editor.area.stripTitle'
}

/** The chip's tooltip is the full file name, so a name ellipsised by the fixed tab
 * width can still be read in full. */
export function tabTitle(record: BufferRecord): string {
  return record.name
}

/** The close button's accessible name — the affordance a screen reader reaches for. */
export function closeLabelKey(): string {
  return 'editor.area.closeAria'
}

// -- the pane's note lines ----------------------------------------------------
//
// Each answer below is a catalogue key (with its interpolation values), so the
// wording lives in `en.json` and the rule stays here.

/** What the two columns of a diff mean, so a reader never guesses which side is the
 * truth — and never reads the left side as the truth of a conflict comparison, which
 * is the *opposite* pairing from a git diff. */
export function diffNote(tab: DiffRecord): { key: string; options?: Record<string, unknown> } {
  if (tab.source === 'conflict') return { key: 'editor.area.diffNoteConflict' }
  if (tab.status === 'deleted') return { key: 'editor.area.diffNoteDeleted' }
  if (tab.renamedFrom) {
    return {
      key: 'editor.area.diffNoteRenamed',
      options: { from: tab.renamedFrom, path: tab.path },
    }
  }
  return { key: 'editor.area.diffNoteDefault' }
}

/** A buffer whose file is gone says so in the pane, not only on its chip: presenting
 * this surface as a view of a live file would be a lie. */
export function deletedNoteKey(tab: FileRecord): string | null {
  return tab.deleted ? 'editor.area.deletedNote' : null
}

/** The preview's honesty line: the render is a snapshot of one read, and re-picking
 * Preview is the whole refresh affordance. */
export const PREVIEW_NOTE_KEY = 'editor.area.previewNote'

/** A partial is never presented as a whole. The server sets `truncated` when the
 * file grew past its cap mid-read, so this names the prefix on screen rather than
 * implying the file ends there. */
export function truncatedNote(
  truncatedAt: number | null | undefined,
  humanSize: (n: number | null | undefined) => string,
): { key: string; options: Record<string, unknown> } {
  return { key: 'editor.area.truncatedNote', options: { size: humanSize(truncatedAt) } }
}

// -- the save affordances -----------------------------------------------------

/** The two save buttons' state, read off the tab on screen. Both are about *this*
 * buffer, so a clean one has nothing to save and a view has no buffer at all. */
export function canSaveActive(tab: BufferRecord | null): tab is FileRecord {
  return tab?.kind === 'file' && tab.dirty
}

/** Names the tab's own kind, so the tooltip never claims "diff" over a preview. The
 * no-tab wording is the button's own state: the pane holding no buffer at all. */
export function saveButtonTitle(tab: BufferRecord | null): {
  key: string
  options?: Record<string, unknown>
} {
  if (!tab) return { key: 'editor.area.saveNothingTitle' }
  if (tab.kind !== 'file') {
    return { key: 'editor.area.saveViewTabTitle', options: { kind: tab.kind } }
  }
  if (tab.saving) return { key: 'editor.area.saveBusy' }
  return tab.dirty
    ? { key: 'editor.area.savePathTitle', options: { path: tab.path } }
    : { key: 'editor.area.cleanTitle', options: { name: tab.name } }
}

/** Save-all appears only when there is more than one dirty buffer: with one, the
 * plain Save button *is* save-all. */
export function showSaveAll(dirtyCount: number): boolean {
  return dirtyCount > 1
}

export function saveAllTitle(dirtyCount: number): {
  key: string
  options: Record<string, unknown>
} {
  return { key: 'editor.area.saveAllTitle', options: { count: dirtyCount } }
}

// -- the strip's keyboard model -----------------------------------------------

/** A roving tabindex: ← → step, Home/End jump, and the walk wraps so the last chip
 * is never a dead end. Returns the index to move to, or null when this keystroke is
 * nobody's. */
export function tabStepIndex(key: string, activeIndex: number, total: number): number | null {
  if (!total) return null
  const step = { ArrowRight: 1, ArrowLeft: -1 }[key]
  let target: number
  if (step !== undefined) target = activeIndex + step
  else if (key === 'Home') target = 0
  else if (key === 'End') target = total - 1
  else return null
  return (target + total) % total
}

/** The chip's id, which is also what the panel's `aria-labelledby` names. */
export function tabId(index: number): string {
  return `editor-tab-${index}`
}

export type { BufferRecord, DiffRecord, FileRecord }
