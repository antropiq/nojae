import { describe, expect, it } from 'vitest'

import { markerLabelKey, plannerTreeRows } from '../src/features/planner/planner-tree-rows'
import type { PlannerTreePayload, PlannerTreeSpecification } from '../src/shared/api/schema/planner'

// The tree's shape, checked on the pure function that builds it: what sits under
// what, at what depth, and in which order.
//
// The order is the read's own and is **copied, never re-sorted** — the position is
// the only order a lot carries meaning in, so a layer that sorted it again would
// display a plan that could not be run that way.

const STAMP = '2027-01-01T09:00:00+00:00'

function task(id: number, position: number, state = 'ready') {
  return { id, position, title: `Task ${id}`, state, contentSize: 4 }
}

function specification(overrides: Partial<PlannerTreeSpecification>): PlannerTreeSpecification {
  return {
    id: 1,
    title: 'Specification',
    status: 'ready',
    updatedAt: STAMP,
    contentSize: 12,
    taskCount: 0,
    bigPicture: null,
    tasks: [],
    ...overrides,
  }
}

function payload(specifications: PlannerTreeSpecification[]): PlannerTreePayload {
  return { workspace: '/w/planner', specifications }
}

describe('the shape of the planning tree', () => {
  it('roots at the workspace, then each specification with its map above its tasks', () => {
    const rows = plannerTreeRows(
      payload([
        specification({
          id: 3,
          title: 'Checkout',
          status: 'taskified',
          taskCount: 2,
          bigPicture: { id: 11, title: 'The map', state: 'ready' },
          tasks: [task(12, 1, 'done'), task(13, 2)],
        }),
        specification({ id: 4, title: 'Drafting' }),
      ]),
    )

    expect(rows.map((row) => [row.id, row.depth, row.parent])).toEqual([
      ['', 0, null],
      ['spec:3', 1, ''],
      ['task:11', 2, 'spec:3'],
      ['task:12', 3, 'task:11'],
      ['task:13', 3, 'task:11'],
      ['spec:4', 1, ''],
    ])

    // Each row is keyed the way the node read is, so a row and its body cannot
    // drift apart.
    expect(rows[1]?.node).toEqual({ kind: 'documentation', id: 3 })
    expect(rows[2]?.kind).toBe('bigPicture')
    expect(rows[2]?.node).toEqual({ kind: 'task', id: 11 })
    expect(rows[3]?.node).toEqual({ kind: 'task', id: 12 })
    // The workspace root has no store row behind it.
    expect(rows[0]?.node).toBeNull()
  })

  it('puts the tasks of a lot with no map directly under its specification', () => {
    const rows = plannerTreeRows(
      payload([specification({ id: 5, title: 'No map', tasks: [task(21, 1), task(22, 2)] })]),
    )

    expect(rows.map((row) => [row.id, row.depth, row.parent])).toEqual([
      ['', 0, null],
      ['spec:5', 1, ''],
      ['task:21', 2, 'spec:5'],
      ['task:22', 2, 'spec:5'],
    ])
  })

  it('leaves a specification with nothing below it as a leaf', () => {
    const rows = plannerTreeRows(
      payload([
        specification({ id: 6, title: 'Untouched', status: 'draft' }),
        specification({
          id: 7,
          title: 'Map only',
          bigPicture: { id: 31, title: 'The map', state: 'ready' },
        }),
      ]),
    )

    // Root, the taskless specification, the specification whose lot is a map only,
    // and that map: only the first two levels have anything to open.
    expect(rows.map((row) => [row.id, row.branch])).toEqual([
      ['', true],
      ['spec:6', false],
      ['spec:7', true],
      ['task:31', false],
    ])
  })

  it('answers the workspace alone for a folder nobody has planned in', () => {
    const rows = plannerTreeRows(payload([]))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe('')
    expect(rows[0]?.branch).toBe(false)
  })
})

describe('the order the read answered', () => {
  it('is copied out rather than sorted again', () => {
    // Oldest first, and a lot whose tasks arrive out of run order: neither is
    // re-ordered here — the read owns both orders.
    const rows = plannerTreeRows(
      payload([
        specification({
          id: 8,
          title: 'Older',
          updatedAt: '2026-01-01T09:00:00+00:00',
          bigPicture: { id: 41, title: 'The map', state: 'ready' },
          tasks: [task(43, 3), task(42, 2), task(44, 1)],
        }),
        specification({ id: 9, title: 'Newer', updatedAt: '2027-01-01T09:00:00+00:00' }),
      ]),
    )

    expect(rows.filter((row) => row.depth === 1).map((row) => row.title)).toEqual([
      'Older',
      'Newer',
    ])
    const positions = rows.filter((row) => row.kind === 'task').map((row) => row.position)
    expect(positions).toEqual([3, 2, 1])
  })
})

describe('what a row says it is', () => {
  it('marks a row with the store’s own word, and an archived one is told apart by it', () => {
    const rows = plannerTreeRows(
      payload([
        specification({ id: 10, title: 'Live', status: 'taskified' }),
        specification({ id: 11, title: 'Gone', status: 'archived' }),
      ]),
    )

    expect(rows[1]?.marker).toBe('taskified')
    expect(rows[2]?.marker).toBe('archived')
    expect(rows[2]?.muted).toBe(true)
    expect(rows[1]?.muted).toBe(false)
  })

  it('spells a marker’s word through the catalogue, and leaves an unknown one alone', () => {
    expect(markerLabelKey('in_progress')).toBe('planner.markers.inProgress')
    expect(markerLabelKey('on_going')).toBe('planner.markers.onGoing')
    expect(markerLabelKey('archived')).toBe('planner.markers.archived')
    expect(markerLabelKey('something_new')).toBeNull()
  })
})
