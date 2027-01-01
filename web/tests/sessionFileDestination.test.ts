import { describe, expect, it } from 'vitest'

import {
  sessionFileDeletedMarker,
  sessionFileRowRule,
} from '../src/features/workbench/status/session-file-destination'
import type { FsStatusEntry } from '../src/shared/api/schema/fs'

// ---------------------------------------------------------------------------
// The one rule that decides what a session-file row means. Data-driven over the
// cases the list can produce: a new kind opens the file, a tracked change opens
// the diff, a deletion opens nothing whatever the payload claims, and a kind this
// build does not know opens nothing by default.
// ---------------------------------------------------------------------------

function entry(kind: string, comparable: boolean): FsStatusEntry {
  return { path: `notes/${kind}.md`, kind, comparable }
}

type Case = {
  kind: string
  group: 'new' | 'modified'
  comparable: boolean
  destination: 'file' | 'diff'
}

const openableCases: Case[] = [
  { kind: 'untracked', group: 'new', comparable: false, destination: 'file' },
  { kind: 'added', group: 'new', comparable: false, destination: 'file' },
  { kind: 'modified', group: 'modified', comparable: true, destination: 'diff' },
  { kind: 'renamed', group: 'modified', comparable: true, destination: 'diff' },
  { kind: 'conflict', group: 'modified', comparable: true, destination: 'diff' },
]

describe('session file row destination', () => {
  it.each(openableCases)('$kind opens the $destination', (testCase) => {
    const { kind, group, comparable, destination } = testCase
    const rule = sessionFileRowRule({ entry: entry(kind, comparable), group })
    expect(rule.destination).toBe(destination)
    expect(rule.hint).toBeNull()
  })

  it('a deleted row opens nothing, even when the payload claims a committed side', () => {
    for (const comparable of [true, false]) {
      const rule = sessionFileRowRule({ entry: entry('deleted', comparable), group: 'modified' })
      expect(rule.destination).toBeNull()
      expect(rule.hint).toContain(sessionFileDeletedMarker())
    }
  })

  it.each(['copied', ''] as const)('an unknown kind ("%s") opens nothing', (kind: string) => {
    for (const comparable of [true, false]) {
      for (const group of ['new', 'modified'] as const) {
        const rule = sessionFileRowRule({ entry: entry(kind, comparable), group })
        expect(rule.destination).toBeNull()
        expect(rule.hint).not.toBeNull()
      }
    }
  })

  it('the bullet never contradicts the outcome: a green row never opens a diff', () => {
    // Whatever the kind says, a row in the new group answers only with the file.
    expect(
      sessionFileRowRule({ entry: entry('modified', true), group: 'new' }).destination,
    ).not.toBe('diff')
    // And whatever the committed-side flag says, a file answer means no committed side.
    const fileRow = sessionFileRowRule({ entry: entry('untracked', false), group: 'new' })
    expect(fileRow.destination).toBe('file')
  })

  it('takes one entry and answers, reading nothing else of it', () => {
    // An entry with extra fields the rule does not name still answers the same.
    const plain = sessionFileRowRule({ entry: entry('modified', true), group: 'modified' })
    const withOldPath = sessionFileRowRule({
      entry: {
        path: 'notes/renamed.md',
        kind: 'modified',
        comparable: true,
        oldPath: 'notes/old.md',
      },
      group: 'modified',
    })
    expect(withOldPath).toEqual(plain)
  })
})
