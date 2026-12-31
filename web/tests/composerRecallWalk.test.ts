// The composer's recall walk, called directly: every row of the transition table
// is a contract, and the three that are easy to get wrong are pinned on purpose —
// an empty remembered draft is a text rather than a no-op, an empty buffer is a
// no-op from every state, and a step depends only on the walk and the entries.

import { describe, expect, it } from 'vitest'

import {
  beginRecall,
  stepRecall,
  type RecallWalk,
} from '../src/features/workbench/composer/recall-walk'

// Oldest first, so the newest entry is the last one.
const ENTRIES = ['first', 'second', 'third']

const at = (position: number, remembered = 'draft'): RecallWalk => ({ position, remembered })

describe('beginning a walk', () => {
  it('lands on the newest entry and remembers the field’s text', () => {
    expect(beginRecall(ENTRIES, 'draft')).toEqual({
      walk: { position: 2, remembered: 'draft' },
      text: 'third',
    })
  })

  it('recalls nothing from an empty buffer', () => {
    expect(beginRecall([], 'draft')).toBeNull()
  })
})

describe('walking with no walk yet', () => {
  it('starts on the newest entry when walking older', () => {
    expect(stepRecall(ENTRIES, null, 'older', 'draft')).toEqual({
      walk: { position: 2, remembered: 'draft' },
      text: 'third',
    })
  })

  it('does nothing when walking newer, there is nowhere newer', () => {
    expect(stepRecall(ENTRIES, null, 'newer', 'draft')).toBeNull()
  })
})

describe('walking from the edit position', () => {
  it('loads the newest entry when walking older', () => {
    expect(stepRecall(ENTRIES, at(-1), 'older', 'draft')).toEqual({
      walk: at(-1),
      text: 'third',
    })
  })

  it('does nothing when walking newer', () => {
    expect(stepRecall(ENTRIES, at(-1), 'newer', 'draft')).toBeNull()
  })
})

describe('walking between entries', () => {
  it('steps one entry older', () => {
    expect(stepRecall(ENTRIES, at(2), 'older', 'draft')).toEqual({
      walk: at(1),
      text: 'second',
    })
  })

  it('does nothing when walking older than the oldest entry', () => {
    expect(stepRecall(ENTRIES, at(0), 'older', 'draft')).toBeNull()
  })

  it('steps one entry newer', () => {
    expect(stepRecall(ENTRIES, at(0), 'newer', 'draft')).toEqual({
      walk: at(1),
      text: 'second',
    })
  })

  it('returns to the remembered draft from the newest entry', () => {
    expect(stepRecall(ENTRIES, at(2, 'draft'), 'newer', 'draft')).toEqual({
      walk: { position: -1, remembered: 'draft' },
      text: 'draft',
    })
  })

  it('answers the empty draft as a text, not as a no-op', () => {
    const step = stepRecall(ENTRIES, at(2, ''), 'newer', '')
    expect(step).not.toBeNull()
    expect(step?.text).toBe('')
    expect(step?.walk.position).toBe(-1)
  })
})

describe('walking an empty buffer', () => {
  it('does nothing in either direction, from every state', () => {
    for (const walk of [null, at(-1), at(0), at(2)]) {
      expect(stepRecall([], walk, 'older', 'draft')).toBeNull()
      expect(stepRecall([], walk, 'newer', 'draft')).toBeNull()
    }
  })
})

describe('walking an edited recall', () => {
  it('continues from where the walk was, not from the edit', () => {
    const walk = at(2)
    // The field was edited in between; the walk cannot see it and moves on anyway.
    expect(stepRecall(ENTRIES, walk, 'older', 'edited field')).toEqual({
      walk: at(1),
      text: 'second',
    })
    expect(stepRecall(ENTRIES, walk, 'older', 'edited field')).toEqual({
      walk: at(1),
      text: 'second',
    })
  })

  it('never rewrites the remembered draft', () => {
    const walk = at(2, 'draft')
    const older = stepRecall(ENTRIES, walk, 'older', 'draft')
    expect(older?.walk.remembered).toBe('draft')
    expect(walk).toEqual(at(2, 'draft'))
  })

  it('leaves the entries alone', () => {
    const entries = [...ENTRIES]
    stepRecall(entries, at(1), 'older', 'draft')
    stepRecall(entries, at(1), 'newer', 'draft')
    expect(entries).toEqual(ENTRIES)
  })
})
