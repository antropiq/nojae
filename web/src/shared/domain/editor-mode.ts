// The Editor's mode: whether the code pane currently promises an editable surface,
// and what the badge that states it says.
//
// It is a pure function of the folder's facts because one answer is both *shown* in
// the file tree's header and *enforced* on the code pane — two components, one rule —
// and the wording of the badge belongs with the rule, not with either component.
//
// Two reasons remain, and neither is a reply: a view tab (a diff, a preview) has no
// buffer to type into, and a running batch lot owns the folder between its task
// turns. A reply streaming is not one of them — the human may write while an agent
// works, and the per-file mtime guard is what protects the agent's edit.
//
// The badge sits in the navigator header, where there is room for it (the tab strip
// shrinks as buffers pile up), and its title explains the two states a pane-wide
// label cannot: an unsaved buffer behind an editable badge, and a write that was just
// refused for this path.

import type { BufferKind } from './editor-buffers'

export type EditorMode = 'read_write' | 'read_only'

/** The facts the mode reads, and the two the badge's title adds. */
export interface EditorModeFacts {
  /** The active tab's kind: `'file'` (an editable buffer) or a view's kind. */
  activeKind: BufferKind | null
  /** A lot owns the conversation between its task turns, which is when the model may
   * still be mid-edit here — and the user left it running unattended. */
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
  return facts.batchActive ? 'read_only' : 'read_write'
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
  } else {
    parts.push(
      'Editable — unsaved edits are kept in the tab, not written to disk yet.',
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
