import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import {
  SPECIFICATION_STATUSES,
  TASK_STATES,
  plannerCounts,
} from '../src/features/planner/planner-tree-rows'
import { usePlannerStore } from '../src/store/planner'
import { useWorkspaceStore } from '../src/store/workspace'
import type {
  PlannerNodePayload,
  PlannerTreePayload,
  PlannerTreeSpecification,
} from '../src/shared/api/schema/planner'

// The workspace root's answer: a census of this workspace's specifications per
// status and tasks per state, counted out of the tree the screen already holds.
//
// Two halves are checked: the counting as a pure function of the payload, and the
// block as the user meets it — every word listed whatever its count, and the census
// giving way to a document the moment another row is chosen.

const FOLDER = '/w/planner'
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

function tree(specifications: PlannerTreeSpecification[]): PlannerTreePayload {
  return { workspace: FOLDER, specifications }
}

/** Two specifications of different statuses, one lot in mixed states and one of a
 * single failed task: enough to leave several words at zero. */
const TREE = tree([
  specification({
    id: 3,
    title: 'Checkout',
    status: 'taskified',
    taskCount: 3,
    bigPicture: { id: 11, title: 'The map', state: 'done' },
    tasks: [
      { id: 12, position: 1, title: 'The reads', state: 'done', contentSize: 8 },
      { id: 13, position: 2, title: 'The preview', state: 'ready', contentSize: 9 },
      { id: 14, position: 3, title: 'The run', state: 'on_going', contentSize: 4 },
    ],
  }),
  specification({
    id: 4,
    title: 'Old idea',
    status: 'draft',
    taskCount: 1,
    tasks: [{ id: 21, position: 1, title: 'A try', state: 'failed', contentSize: 6 }],
  }),
])

const DOCUMENTATION: PlannerNodePayload = {
  kind: 'documentation',
  id: 3,
  title: 'Checkout',
  status: 'taskified',
  createdAt: STAMP,
  updatedAt: STAMP,
  content: '## The plan\n\n**Read only.**\n',
}

/** The two routes the screen reads, answered from the fixtures above. */
function stubRoutes(payload: PlannerTreePayload = TREE): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/planner/tree')) {
        return { ok: true, status: 200, json: async () => payload } as unknown as Response
      }
      const id = /id=(\d+)/.exec(url)?.[1]
      const node = id === String(DOCUMENTATION.id) ? DOCUMENTATION : null
      return {
        ok: node !== null,
        status: node === null ? 404 : 200,
        json: async () => node ?? {},
      } as unknown as Response
    }),
  )
}

async function mountWithRootChosen(payload: PlannerTreePayload = TREE): Promise<void> {
  stubRoutes(payload)
  usePlannerStore.setState({ expanded: { '': true }, selected: null, rootSelected: true })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-summary')
}

function count(testId: string): string {
  return screen.getByTestId(testId).textContent ?? ''
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  usePlannerStore.setState({ expanded: { '': true }, selected: null, rootSelected: false })
  queryClient.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the census, counted from the payload', () => {
  it('counts specifications per status and tasks per state over every lot', () => {
    const counts = plannerCounts(TREE)

    expect(counts.statuses).toMatchObject({ taskified: 1, draft: 1, ready: 0 })
    expect(counts.states).toMatchObject({ ready: 1, on_going: 1, done: 1, failed: 1 })
  })

  it('holds a slot for every word of both vocabularies, at zero included', () => {
    const counts = plannerCounts(tree([specification({ id: 5, status: 'archived' })]))

    for (const status of SPECIFICATION_STATUSES) {
      expect(Object.keys(counts.statuses)).toContain(status)
    }
    for (const state of TASK_STATES) {
      expect(Object.keys(counts.states)).toContain(state)
    }
    expect(counts.statuses.archived).toBe(1)
    expect(counts.statuses.taskified).toBe(0)
    expect(counts.states).toEqual({ ready: 0, on_going: 0, done: 0, failed: 0 })
  })

  it('answers all zeros for a workspace nobody has planned in', () => {
    const counts = plannerCounts(tree([]))

    expect(counts.statuses).toEqual({
      draft: 0,
      ready: 0,
      taskified: 0,
      in_progress: 0,
      done: 0,
      archived: 0,
    })
    expect(counts.states).toEqual({ ready: 0, on_going: 0, done: 0, failed: 0 })
  })
})

describe('the root’s own answer', () => {
  it('shows the census, every word listed whatever its count', async () => {
    await mountWithRootChosen()

    expect(screen.getByTestId('planner-summary-heading')).toHaveTextContent('This workspace')

    expect(count('planner-summary-specifications-count-taskified')).toBe('1')
    expect(count('planner-summary-specifications-count-draft')).toBe('1')
    expect(count('planner-summary-specifications-count-archived')).toBe('0')
    expect(count('planner-summary-tasks-count-on_going')).toBe('1')
    expect(count('planner-summary-tasks-count-failed')).toBe('1')
    expect(count('planner-summary-tasks-count-ready')).toBe('1')

    // The zero words are lines of the census, not gaps in it.
    for (const status of SPECIFICATION_STATUSES) {
      expect(screen.getByTestId(`planner-summary-specifications-${status}`)).toBeInTheDocument()
    }
    for (const state of TASK_STATES) {
      expect(screen.getByTestId(`planner-summary-tasks-${state}`)).toBeInTheDocument()
    }
  })

  it('is a block and not a rendered document', async () => {
    await mountWithRootChosen()

    expect(screen.queryByTestId('planner-preview-body')).not.toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-head')).not.toBeInTheDocument()
  })

  it('shows the zeros of an unplanned workspace rather than an error', async () => {
    await mountWithRootChosen(tree([]))

    for (const status of SPECIFICATION_STATUSES) {
      expect(count(`planner-summary-specifications-count-${status}`)).toBe('0')
    }
    for (const state of TASK_STATES) {
      expect(count(`planner-summary-tasks-count-${state}`)).toBe('0')
    }
  })

  it('gives way to the document of the row chosen after it', async () => {
    await mountWithRootChosen()

    act(() => {
      usePlannerStore.setState({ selected: { kind: 'documentation', id: 3 }, rootSelected: false })
    })

    await waitFor(() => {
      expect(screen.getByTestId('planner-preview-title')).toHaveTextContent('Checkout')
    })
    expect(screen.queryByTestId('planner-summary')).not.toBeInTheDocument()
  })
})
