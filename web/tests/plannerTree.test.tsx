import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { usePlannerStore } from '../src/store/planner'
import { useWorkspaceStore } from '../src/store/workspace'
import type { PlannerTreePayload } from '../src/shared/api/schema/planner'

// The tree as the user meets it: the rows the read answered, a task's run order in
// its own row, a click that chooses a row, a branch that opens — and the workspace
// root, named by its folder and told its absolute path.
//
// The state is the planner store's, not the component's, so it is read back from
// there: that is what makes the pane come back as it was left when the tab is
// switched away and shown again.

const FOLDER = '/w/planner'

const TREE: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    {
      id: 3,
      title: 'Checkout',
      status: 'taskified',
      updatedAt: '2027-01-01T09:00:00+00:00',
      contentSize: 40,
      taskCount: 2,
      hasConversation: false,
      bigPicture: { id: 11, title: 'The map', state: 'ready' },
      tasks: [
        { id: 12, position: 1, title: 'The reads', state: 'done', contentSize: 8 },
        { id: 13, position: 2, title: 'The preview', state: 'ready', contentSize: 9 },
      ],
    },
    {
      id: 4,
      title: 'Old idea',
      status: 'archived',
      updatedAt: '2026-01-01T09:00:00+00:00',
      contentSize: 12,
      taskCount: 0,
      hasConversation: false,
      bigPicture: null,
      tasks: [],
    },
  ],
}

/** One answer for the tree route, whatever the folder it was asked about. */
function stubTree(body: PlannerTreePayload = TREE): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response),
  )
}

function row(id: string): HTMLElement {
  return screen.getByTestId(`planner-row-${id}`)
}

/** A gesture on a row's own line, as the pointer raises it. */
function clickRow(label: string): void {
  act(() => {
    fireEvent.click(screen.getByText(label))
  })
}

/** The same tree, with a drafting thread captured for the first specification. */
const WITH_THREAD: PlannerTreePayload = {
  ...TREE,
  specifications: TREE.specifications.map((specification) =>
    specification.id === 3 ? { ...specification, hasConversation: true } : specification,
  ),
}

async function mountShell(body: PlannerTreePayload = TREE): Promise<void> {
  stubTree(body)
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-row-spec:3')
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

describe('the rows the read answered', () => {
  it('draws the workspace, its displayed specifications, and only the branches left open', async () => {
    await mountShell()

    // The root is the tab's folder by its own name, and the live specification is
    // there; the archived one is not displayed at all.
    expect(row('root')).toHaveTextContent('planner')
    expect(row('spec:3')).toHaveTextContent('Checkout')
    expect(screen.queryByTestId('planner-row-spec:4')).not.toBeInTheDocument()

    // What sits below a closed branch is not drawn: the shape is the store's open
    // branches, not the payload's.
    expect(screen.queryByTestId('planner-row-task:11')).not.toBeInTheDocument()
  })

  it('shows a task’s run position once its lot is open', async () => {
    await mountShell()

    // The tasks sit under the lot's map, so both branches open before they are read.
    clickRow('Checkout')
    clickRow('The map')

    expect(screen.getByTestId('planner-row-task:12')).toHaveTextContent('The reads')
    expect(screen.getByTestId('planner-row-position-task:12')).toHaveTextContent('1')
    expect(screen.getByTestId('planner-row-position-task:13')).toHaveTextContent('2')
  })

  it('does not draw an archived specification, while a live one keeps its marker', async () => {
    await mountShell()

    expect(screen.queryByTestId('planner-row-spec:4')).not.toBeInTheDocument()
    expect(screen.getByTestId('planner-row-marker-spec:3')).toHaveTextContent('Taskified')
  })
})

describe('the drafting conversation row', () => {
  it('is drawn with the catalogue’s own name, above the lot’s map', async () => {
    await mountShell(WITH_THREAD)

    clickRow('Checkout')
    expect(row('conversation:3')).toHaveTextContent('Drafting conversation')
    expect(row('task:11')).toHaveTextContent('The map')
  })

  it('tints its own row rather than its specification’s', async () => {
    await mountShell(WITH_THREAD)

    // Choosing the specification tints that row, and leaves the thread beside it.
    clickRow('Checkout')
    expect(usePlannerStore.getState().selected).toEqual({ kind: 'documentation', id: 3 })
    expect(row('spec:3')).toHaveAttribute('aria-selected', 'true')
    expect(row('conversation:3')).toHaveAttribute('aria-selected', 'false')

    clickRow('Drafting conversation')
    expect(usePlannerStore.getState().selected).toEqual({ kind: 'conversation', id: 3 })
    expect(row('conversation:3')).toHaveAttribute('aria-selected', 'true')
    expect(row('spec:3')).toHaveAttribute('aria-selected', 'false')
  })
})

describe('choosing a row', () => {
  it('writes the node the read is asked for', async () => {
    await mountShell()

    clickRow('Checkout')
    expect(usePlannerStore.getState().selected).toEqual({ kind: 'documentation', id: 3 })

    clickRow('The map')
    expect(usePlannerStore.getState().selected).toEqual({ kind: 'task', id: 11 })
  })

  it('chooses the workspace root as its own case', async () => {
    await mountShell()

    clickRow('planner')

    expect(usePlannerStore.getState().rootSelected).toBe(true)
    expect(usePlannerStore.getState().selected).toBeNull()
    // The root's tooltip is the folder's absolute path, which no title says.
    expect(row('root')).toHaveAttribute('title', FOLDER)
  })
})

describe('opening a branch', () => {
  it('keeps what is open in the store, the root staying open', async () => {
    await mountShell()

    clickRow('Checkout')
    expect(usePlannerStore.getState().expanded).toEqual({ '': true, 'spec:3': true })

    clickRow('The map')
    expect(usePlannerStore.getState().expanded).toEqual({
      '': true,
      'spec:3': true,
      'task:11': true,
    })
  })
})
