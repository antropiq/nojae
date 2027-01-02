import { describe, expect, it } from 'vitest'

import {
  archiveGate,
  spyGate,
  targetSpecification,
} from '../src/features/planner/planner-toolbar-rules'
import type { PlannerTreePayload, PlannerTreeSpecification } from '../src/shared/api/schema/planner'

// The toolbar's rules on the pure functions that hold them: which specification the
// two icons act on, and why each is off when it is.

const STAMP = '2027-01-01T09:00:00+00:00'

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

function task(id: number, position: number) {
  return { id, position, title: `Task ${id}`, state: 'ready', contentSize: 4 }
}

// One specification per status, plus a lot with a map and two tasks.
const PLANNED = specification({
  id: 42,
  title: 'Planned',
  status: 'in_progress',
  taskCount: 2,
  hasConversation: true,
  bigPicture: { id: 400, title: 'The map', state: 'ready' },
  tasks: [task(401, 1), task(402, 2)],
})
const DONE = specification({ id: 43, title: 'Finished', status: 'done' })
const OTHER = specification({ id: 44, title: 'Elsewhere', status: 'in_progress' })
const PAYLOAD: PlannerTreePayload = {
  workspace: 'workspace',
  specifications: [
    specification({ id: 45, title: 'Draft', status: 'draft' }),
    PLANNED,
    specification({ id: 46, title: 'Ready' }),
    specification({ id: 47, title: 'Taskified', status: 'taskified' }),
    DONE,
    specification({ id: 48, title: 'Gone', status: 'archived' }),
  ],
}

describe('the target the two icons act on', () => {
  it('is the selected specification itself', () => {
    expect(targetSpecification(PAYLOAD, { kind: 'documentation', id: 42 }, false)?.title).toBe(
      'Planned',
    )
  })

  it('is the specification a selected map, task or drafting thread belongs to', () => {
    expect(targetSpecification(PAYLOAD, { kind: 'task', id: 400 }, false)?.id).toBe(42)
    expect(targetSpecification(PAYLOAD, { kind: 'task', id: 402 }, false)?.id).toBe(42)
    expect(targetSpecification(PAYLOAD, { kind: 'conversation', id: 42 }, false)?.id).toBe(42)
  })

  it('is nothing for the workspace root, no selection, an unknown id or a payload still loading', () => {
    expect(targetSpecification(PAYLOAD, null, true)).toBeNull()
    expect(targetSpecification(PAYLOAD, null, false)).toBeNull()
    expect(targetSpecification(PAYLOAD, { kind: 'documentation', id: 999 }, false)).toBeNull()
    expect(targetSpecification(PAYLOAD, { kind: 'task', id: 999 }, false)).toBeNull()
    expect(targetSpecification(undefined, { kind: 'documentation', id: 42 }, false)).toBeNull()
  })
})

describe('the archive gate', () => {
  it('is on for a Done specification', () => {
    expect(archiveGate(DONE)).toEqual({ enabled: true })
  })

  it('is off with its reason for every other status, and for no target', () => {
    expect(archiveGate(null)).toEqual({ enabled: false, reason: 'noTarget' })
    for (const status of ['draft', 'ready', 'taskified', 'in_progress', 'archived']) {
      expect(archiveGate(specification({ id: 42, title: 'Planned', status }))).toEqual({
        enabled: false,
        reason: 'wrongStatus',
        status,
      })
    }
  })
})

describe('the spy gate', () => {
  const runningOn = { documentation: 42, lot: 'Planned' }

  it('is on when the target is In progress and the lot runs on it', () => {
    expect(spyGate(PLANNED, runningOn)).toEqual({ enabled: true })
  })

  it('is off with its reason for each condition that fails', () => {
    expect(spyGate(null, runningOn)).toEqual({ enabled: false, reason: 'noTarget' })
    expect(spyGate(DONE, null)).toEqual({ enabled: false, reason: 'wrongStatus', status: 'done' })
    expect(spyGate(OTHER, null)).toEqual({ enabled: false, reason: 'noLot' })
    expect(spyGate(PLANNED, { documentation: 44, lot: 'Elsewhere' })).toEqual({
      enabled: false,
      reason: 'otherSpecification',
      lot: 'Elsewhere',
    })
  })

  it('answers the first failing condition when two fail at once', () => {
    // A Done target and a lot running elsewhere: the status is judged before the lot.
    expect(spyGate(DONE, { documentation: 44, lot: 'Elsewhere' })).toEqual({
      enabled: false,
      reason: 'wrongStatus',
      status: 'done',
    })
  })
})
