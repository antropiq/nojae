import { describe, expect, it } from 'vitest'

import {
  markerLabelKey,
  plannerCounts,
  plannerTreeRows,
} from '../src/features/planner/planner-tree-rows'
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
    hasConversation: false,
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

  it('answers the workspace alone when every specification is archived', () => {
    const rows = plannerTreeRows(
      payload([specification({ id: 12, title: 'Gone', status: 'archived' })]),
    )
    expect(rows.map((row) => row.id)).toEqual([''])
    expect(rows[0]?.branch).toBe(false)
  })
})

describe('the drafting conversation row', () => {
  it('sits first under its specification, above the map and the tasks', () => {
    const rows = plannerTreeRows(
      payload([
        specification({
          id: 20,
          title: 'Drafted',
          status: 'taskified',
          taskCount: 2,
          hasConversation: true,
          bigPicture: { id: 51, title: 'The map', state: 'ready' },
          tasks: [task(52, 1), task(53, 2)],
        }),
      ]),
    )

    expect(rows.map((row) => [row.id, row.depth, row.parent])).toEqual([
      ['', 0, null],
      ['spec:20', 1, ''],
      ['conversation:20', 2, 'spec:20'],
      ['task:51', 2, 'spec:20'],
      ['task:52', 3, 'task:51'],
      ['task:53', 3, 'task:51'],
    ])
  })

  it('is a leaf, carries neither a marker nor a position, and is keyed by its own kind', () => {
    const rows = plannerTreeRows(
      payload([specification({ id: 21, title: 'Drafted', hasConversation: true })]),
    )
    const own = rows[1]
    const thread = rows[2]

    // One store id, two rows: the kind is what tells the tree's tinting apart.
    expect(own?.node).toEqual({ kind: 'documentation', id: 21 })
    expect(thread?.node).toEqual({ kind: 'conversation', id: 21 })
    expect(thread?.kind).toBe('conversation')
    expect(thread?.title).toBe('')
    expect(thread?.marker).toBeNull()
    expect(thread?.position).toBeNull()
    expect(thread?.branch).toBe(false)
    // A thread and no lot still leaves its specification a branch.
    expect(own?.branch).toBe(true)
  })

  it('is absent when nothing was captured, and alone under a lot-less specification', () => {
    const without = plannerTreeRows(payload([specification({ id: 22, title: 'No thread' })]))
    expect(without.map((row) => row.id)).toEqual(['', 'spec:22'])

    const alone = plannerTreeRows(
      payload([
        specification({ id: 23, title: 'Only a thread', hasConversation: true }),
        specification({ id: 24, title: 'And no thread' }),
      ]),
    )
    expect(alone.map((row) => [row.id, row.depth, row.parent])).toEqual([
      ['', 0, null],
      ['spec:23', 1, ''],
      ['conversation:23', 2, 'spec:23'],
      ['spec:24', 1, ''],
    ])
  })

  it('is absent with an archived specification, whose whole branch is not displayed', () => {
    const rows = plannerTreeRows(
      payload([
        specification({ id: 25, title: 'Live', hasConversation: true }),
        specification({
          id: 26,
          title: 'Gone',
          status: 'archived',
          hasConversation: true,
          bigPicture: { id: 61, title: 'The map', state: 'ready' },
          tasks: [task(62, 1)],
        }),
      ]),
    )

    // The archived specification and everything below it are not drawn at all.
    expect(rows.map((row) => row.id)).toEqual(['', 'spec:25', 'conversation:25'])
  })

  it('leaves the census untouched — a thread is not a work item', () => {
    const withThread = specification({ id: 27, title: 'Drafted', hasConversation: true })
    const without = specification({ id: 27, title: 'Drafted' })

    expect(plannerCounts(payload([withThread]))).toEqual(plannerCounts(payload([without])))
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
  it('marks a row with the store’s own word, and an archived one is not displayed', () => {
    const rows = plannerTreeRows(
      payload([
        specification({ id: 10, title: 'Live', status: 'taskified' }),
        specification({ id: 11, title: 'Gone', status: 'archived' }),
      ]),
    )

    expect(rows[1]?.marker).toBe('taskified')
    expect(rows.map((row) => row.id)).toEqual(['', 'spec:10'])
  })

  it('spells a marker’s word through the catalogue, and leaves an unknown one alone', () => {
    expect(markerLabelKey('in_progress')).toBe('planner.markers.inProgress')
    expect(markerLabelKey('on_going')).toBe('planner.markers.onGoing')
    expect(markerLabelKey('archived')).toBe('planner.markers.archived')
    expect(markerLabelKey('something_new')).toBeNull()
  })
})
