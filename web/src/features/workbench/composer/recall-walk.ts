// What the composer's recall chord puts in the field, decided as pure data.
//
// A walk is a position beside the entries plus the draft the field held when the
// walk began, so a recalled entry can be edited and walked past without losing the
// text the user was writing. The walk is never rewritten in place and the entries
// are only read: the caller keeps the value this module answers, which is why the
// whole gesture can be reasoned about without a field, a store or a key event.
//
// A boundary answers null, and the caller then changes nothing at all — not the
// field, not the caret, not the staged strip.

/** Where the walk stands: -1 is the edit position, 0..n-1 index the entries. */
export interface RecallWalk {
  position: number
  remembered: string
}

/** Which way the chord walks: older is Ctrl+ArrowUp, newer is Ctrl+ArrowDown. */
export type RecallDirection = 'older' | 'newer'

/** One chord's answer: the walk to keep, and the whole text to put in the field. */
export interface RecallStep {
  walk: RecallWalk
  text: string
}

/** The entry the walk landed on; every caller has already checked the buffer. */
function entryAt(entries: readonly string[], index: number): string {
  return entries[index] ?? ''
}

/**
 * Begin a walk on the newest entry, remembering the draft the field holds. Null
 * when there is nothing to recall: an empty buffer is the same case as a boundary.
 */
export function beginRecall(entries: readonly string[], draft: string): RecallStep | null {
  if (entries.length === 0) return null
  const position = entries.length - 1
  return { walk: { position, remembered: draft }, text: entryAt(entries, position) }
}

/**
 * One step of the walk, or null when the boundary is reached and nothing should
 * change. The draft is read only while no walk has begun yet: afterwards the
 * remembered text is the one the walk began with, whatever the field holds now.
 */
export function stepRecall(
  entries: readonly string[],
  walk: RecallWalk | null,
  direction: RecallDirection,
  draft: string,
): RecallStep | null {
  if (entries.length === 0) return null
  const newest = entries.length - 1
  if (walk === null) {
    // Nowhere newer to go from the newest entry, and no draft to remember yet.
    return direction === 'older' ? beginRecall(entries, draft) : null
  }
  if (direction === 'older') {
    if (walk.position === -1) return { walk: { ...walk }, text: entryAt(entries, newest) }
    if (walk.position === 0) return null
    const position = walk.position - 1
    return { walk: { ...walk, position }, text: entryAt(entries, position) }
  }
  if (walk.position === -1) return null
  if (walk.position === newest) {
    // Back to the draft, an empty one included: that is a text, not a no-op.
    return { walk: { ...walk, position: -1 }, text: walk.remembered }
  }
  const position = walk.position + 1
  return { walk: { ...walk, position }, text: entryAt(entries, position) }
}
