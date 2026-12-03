// The Editor's mode: whether the code pane currently promises an editable surface,
// and what the badge that states it says.
//
// It is a pure function of four facts because one answer is both *shown* in the file
// tree's header and *enforced* on the code pane — two components, one rule — and the
// wording of the badge belongs with the rule, not with either component. The server
// enforces it on every write route too, so this is the badge's source, not the
// boundary.
//
// The pane is read-only while a reply streams or a batch runs: the model is the only
// other writer of these files and must not race a human in the same buffer. A view
// tab (a diff, a preview) is read-only whatever the chat is doing, because it has no
// buffer to type into and an *editable* badge would be a promise the pane cannot keep.
//
// The badge sits in the navigator header, where there is room for it (the tab strip
// shrinks as buffers pile up), and its title explains the two states a pane-wide
// label cannot: an unsaved buffer behind an editable badge, and a write that was just
// refused for this path.

import { phaseInFlight, type ChatPhase } from './inference-state'
import type { BufferKind } from './editor-buffers'

export type EditorMode = 'read_write' | 'read_only'

/** The four facts the mode reads, and the two the badge's title adds. */
export interface EditorModeFacts {
  /** The active tab's kind: `'file'` (an editable buffer) or a view's kind. */
  activeKind: BufferKind | null
  phase: ChatPhase
  /** A lot owns the conversation between its task turns, which is when `phase` is
   * back to 'idle' and the model may still be mid-edit here. */
  batchActive: boolean
  /** The active record's own freshness and write-feedback state. */
  dirty: boolean
  stale: boolean
  deleted: boolean
  /** The refusal this path is under, quoted from the notice the write raised. */
  refusal: string | null
}

/** A view has no buffer to type into, so the badge's editable promise is a file's. */
export function isViewTab(activeKind: BufferKind | null): boolean {
  return activeKind !== null && activeKind !== 'file'
}

export function editorModeOf(facts: EditorModeFacts): EditorMode {
  if (isViewTab(facts.activeKind)) return 'read_only'
  // Idle *and* no lot running: between two task turns `phase` is 'idle' while the
  // next turn is already queued and the model may be mid-edit here.
  return facts.phase === 'idle' && !facts.batchActive ? 'read_write' : 'read_only'
}

export function paneReadonly(facts: EditorModeFacts): boolean {
  return editorModeOf(facts) === 'read_only'
}

export function isEditable(facts: EditorModeFacts): boolean {
  return editorModeOf(facts) === 'read_write'
}

export function badgeLabelOf(facts: EditorModeFacts): string {
  return isEditable(facts) ? 'read-write' : 'read-only'
}

/** The badge's title: the pane-wide state, in the order a reader reaches for it —
 * why the mode is what it is, then what is true of this buffer, then the last word
 * on "why did my Ctrl+S do nothing?". */
export function badgeTitleOf(facts: EditorModeFacts): string {
  const editable = isEditable(facts)
  const parts: string[] = []

  if (facts.activeKind === 'diff') {
    parts.push('Read-only — this tab is a diff: the committed side and the one on disk.')
  } else if (facts.activeKind === 'preview') {
    parts.push('Read-only — this tab shows the rendered Markdown of the file.')
  } else if (facts.batchActive) {
    parts.push(
      'Read-only — a batch is running and its tasks edit these files. Saving is refused until the lot stops.',
    )
  } else if (editable) {
    parts.push(
      'Editable — the WorkBench is idle. Unsaved edits are kept in the tab, not written to disk yet.',
    )
  } else {
    parts.push(
      'Read-only — a WorkBench reply is running and may be editing these files. Saving is refused until it ends.',
    )
  }

  // The badge is where a pane-wide state is explained, so the buffer's freshness
  // rides here too: the chip says which tab, this says what it means.
  if (facts.activeKind === 'file') {
    // The language server answers whether the pane is editable or locked, and this
    // is the only badge to say so in.
    parts.push(
      'Ctrl+click, hover and find-references still work — the language server answers in both modes.',
    )
    // The one pane-wide indicator of unsaved work that survives a tab switch, and
    // the wording follows the mode: "Ctrl+S" on a locked pane would lie.
    if (facts.dirty) {
      parts.push(
        editable
          ? 'This buffer has changes that are not on disk yet (Ctrl+S writes them).'
          : 'This buffer has changes that are not on disk, and cannot be written until the pane is editable.',
      )
    }
    if (facts.deleted) {
      parts.push('This file is gone from disk; the buffer is all that is left of it.')
    } else if (facts.stale) {
      parts.push('This file changed on disk while it is open here.')
    }
    // The last word on "why did my Ctrl+S do nothing?": the refusal this path is
    // under, quoted from the notice the write raised.
    if (facts.refusal) parts.push(facts.refusal)
  }

  return parts.join(' ')
}

/** The phase-only half of the rule, for a caller that has no batch state to read. */
export function replyRunning(phase: ChatPhase): boolean {
  return phaseInFlight(phase)
}
