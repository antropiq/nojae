import { describe, expect, it, vi } from 'vitest'

import { plannerNodeQuery, plannerTreeQuery } from '../src/shared/api/planner'
import { queryKeys } from '../src/shared/api/keys'
import { queryClient } from '../src/app/query-client'
import { plannerNodePayload, plannerTreePayload } from '../src/shared/api/schema/planner'

// The two planner payloads, checked against what `src/core/planner_read.py`
// actually answers.
//
// The invariant that matters is the absence of a body from the tree: a
// specification, its map and each task travel as identities only. A `content` key
// arriving anyway is dropped here rather than read, so the tree can never quietly
// grow into a hundred markdown bodies.

const STAMP = '2027-01-01T09:00:00+00:00'

/** One well-formed tree row: a specification, its map and two tasks. */
function treeRow() {
  return {
    id: 3,
    title: 'Checkout',
    status: 'taskified',
    updatedAt: STAMP,
    contentSize: 12,
    taskCount: 2,
    bigPicture: { id: 11, title: 'The map', state: 'ready' },
    tasks: [
      { id: 12, position: 1, title: 'First', state: 'done', contentSize: 7 },
      { id: 13, position: 2, title: 'Second', state: 'ready', contentSize: 8 },
    ],
  }
}

function treeAnswer(row: object = treeRow()): unknown {
  return { workspace: '/srv/app', specifications: [row] }
}

describe('the planner tree payload', () => {
  it('parses a specification with its map and its tasks in run order', () => {
    const parsed = plannerTreePayload.safeParse(treeAnswer())
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    const [specification] = parsed.data.specifications
    expect(specification?.taskCount).toBe(2)
    expect(specification?.bigPicture?.title).toBe('The map')
    expect(specification?.tasks.map((task) => task.position)).toEqual([1, 2])
  })

  it('reads a lot with no map as a null, not as a missing row', () => {
    const row = treeRow()
    const parsed = plannerTreePayload.safeParse(
      treeAnswer({ ...row, bigPicture: null, tasks: [], taskCount: 0 }),
    )

    expect(parsed.success).toBe(true)
    expect(parsed.success && parsed.data.specifications[0]?.bigPicture).toBeNull()
  })

  it('carries no body, however the answer is dressed', () => {
    const row = treeRow()
    const dressed = {
      ...row,
      content: '# The specification',
      bigPicture: { ...row.bigPicture, content: '# The map' },
      tasks: row.tasks.map((task) => ({ ...task, content: '# First' })),
    }

    const parsed = plannerTreePayload.safeParse(treeAnswer(dressed))
    expect(parsed.success).toBe(true)
    if (!parsed.success) return

    const [specification] = parsed.data.specifications
    expect(specification && 'content' in specification).toBe(false)
    expect(specification?.bigPicture && 'content' in specification.bigPicture).toBe(false)
    const [task] = specification?.tasks ?? []
    expect(task && 'content' in task).toBe(false)
  })
})

describe('the planner node payload', () => {
  it('parses a task with its remarks and the specification that owns it', () => {
    const parsed = plannerNodePayload.safeParse({
      kind: 'task',
      id: 13,
      title: 'Second',
      state: 'done',
      position: 2,
      isBigPicture: false,
      createdAt: STAMP,
      updatedAt: STAMP,
      content: '# The task body',
      remarks: '- 2027-01-02T09:00:00+00:00 the retry ran it',
      documentationId: 3,
      documentationTitle: 'Checkout',
      documentationStatus: 'taskified',
    })

    expect(parsed.success).toBe(true)
    if (!parsed.success || parsed.data.kind !== 'task') return
    expect(parsed.data.documentationTitle).toBe('Checkout')
    expect(parsed.data.documentationStatus).toBe('taskified')
    expect(parsed.data.remarks).toContain('the retry ran it')
  })

  it('parses a documentation node without any task-only field', () => {
    const parsed = plannerNodePayload.safeParse({
      kind: 'documentation',
      id: 3,
      title: 'Checkout',
      status: 'ready',
      createdAt: STAMP,
      updatedAt: STAMP,
      content: '# The specification',
    })

    expect(parsed.success).toBe(true)
    if (!parsed.success || parsed.data.kind !== 'documentation') return
    for (const field of ['state', 'position', 'isBigPicture', 'remarks', 'documentationId']) {
      expect(field in parsed.data).toBe(false)
    }
  })

  it('refuses a kind the union does not name', () => {
    expect(plannerNodePayload.safeParse({ kind: 'workspace', id: 3 }).success).toBe(false)
    expect(plannerNodePayload.safeParse({ id: 3, content: '# orphan' }).success).toBe(false)
  })
})

describe('the two reads', () => {
  const ROOT = '/w/planner'

  it('name the key their folder is part of', () => {
    expect(plannerTreeQuery(ROOT).queryKey).toEqual(queryKeys.plannerTree(ROOT))
    expect(plannerNodeQuery(ROOT, 'task', 13).queryKey).toEqual(
      queryKeys.plannerNode(ROOT, 'task', 13),
    )
    for (const declaration of [plannerTreeQuery(ROOT), plannerNodeQuery(ROOT, 'task', 13)]) {
      expect(declaration.queryKey).toContain(ROOT)
    }
  })

  it('asks the routes they are named for, with the folder on the field', async () => {
    const asked: string[] = []
    const answer = (body: unknown) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
        asked.push(String(url))
        return Promise.resolve({ ok: true, status: 200, json: async () => body } as Response)
      })
    }

    // Asked the way a holder asks it: the declaration spread into a query.
    answer(treeAnswer())
    await queryClient.fetchQuery(plannerTreeQuery(ROOT))
    answer({
      kind: 'documentation',
      id: 3,
      title: 'Checkout',
      status: 'ready',
      createdAt: STAMP,
      updatedAt: STAMP,
      content: '# The specification',
    })
    await queryClient.fetchQuery(plannerNodeQuery(ROOT, 'documentation', 3))

    expect(asked[0]).toContain('/api/planner/tree?workspace=')
    expect(asked[1]).toContain('/api/planner/node?kind=documentation&id=3&workspace=')
    queryClient.clear()
  })
})
