import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { within } from '@testing-library/dom'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type { PlannerNodePayload, PlannerTreePayload } from '../src/shared/api/schema/planner'

// The drafting thread the way the whole screen carries it: the tree says only that one
// was captured, the row the tree draws is the row the preview reads, one click asks for
// one body, and a thread captured while the user was on another tab is there on the way
// back — with no reload, no polling and no refresh control.
//
// The row's own shape and the transcript's own rendering are the previous two positions'
// business; what is checked here is that the two halves agree.

const FOLDER = '/w/planner'
const REFUSED = 'This workspace does not hold that node.'

const UPDATED = '2027-01-02T09:30:00+00:00'

/** The specification's row in the tree, with or without a thread beneath it. It holds
 * one task, so its branch is a branch: a leaf has nothing to open, and a thread can
 * only appear under a row the user can see into. */
function treePayload(hasThread: boolean): PlannerTreePayload {
  return {
    workspace: FOLDER,
    specifications: [
      {
        id: 3,
        title: 'Checkout',
        status: 'taskified',
        updatedAt: UPDATED,
        contentSize: 12,
        taskCount: 1,
        hasConversation: hasThread,
        bigPicture: null,
        tasks: [{ id: 12, position: 1, title: 'The reads', state: 'ready', contentSize: 8 }],
      },
    ],
  }
}

const DOCUMENTATION: PlannerNodePayload = {
  kind: 'documentation',
  id: 3,
  title: 'Checkout',
  status: 'taskified',
  createdAt: '2026-12-30T08:00:00+00:00',
  updatedAt: UPDATED,
  content: '## The plan\n\n**Read only.**\n',
}

const THREAD: PlannerNodePayload = {
  kind: 'conversation',
  id: 3,
  documentationId: 3,
  documentationTitle: 'Checkout',
  documentationStatus: 'taskified',
  createdAt: '2026-12-30T08:00:00+00:00',
  updatedAt: UPDATED,
  agentMode: 'planner',
  droppedTurns: 0,
  turns: [
    { role: 'user', text: 'Draft the plan.' },
    { role: 'assistant', text: 'Here it is.' },
  ],
}

function response(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response
}

/** What one stub remembered: the tree it answered, read by read, and what was asked. */
interface Served {
  /** The tree bodies the stub served, in the order the reads went out. */
  trees: PlannerTreePayload[]
  /** How many tree reads have gone out. */
  treeReads: () => number
  /** Every URL asked for one kind of node. */
  asked: (kind: string) => string[]
}

/**
 * Both routes answered from one stub, which remembers what it was asked and what it
 * answered: the tree's answer comes from `treeOf`, the node's from `nodes`, and a node
 * the map does not hold is refused.
 */
function stubShell(
  treeOf: (read: number) => PlannerTreePayload,
  nodes: PlannerNodePayload[],
): Served {
  const urls: string[] = []
  const trees: PlannerTreePayload[] = []
  const byKey = new Map(nodes.map((node) => [`${node.kind}:${node.id}`, node]))
  let reads = 0

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const asked = String(url)
      urls.push(asked)
      if (!asked.includes('/planner/node')) {
        reads += 1
        const tree = treeOf(reads)
        trees.push(tree)
        return response(tree)
      }
      const kind = /kind=([^&]*)/.exec(asked)?.[1] ?? ''
      const id = /id=(\d+)/.exec(asked)?.[1] ?? ''
      const node = byKey.get(`${kind}:${id}`)
      return node === undefined ? response({ detail: REFUSED }, 422) : response(node)
    }),
  )

  return {
    trees,
    treeReads: () => reads,
    asked: (kind: string) => urls.filter((url) => url.includes(`kind=${kind}&`)),
  }
}

/** The shell with both answers at once, as one specification holding a thread. */
function stubThread(nodes: PlannerNodePayload[] = [DOCUMENTATION, THREAD]): Served {
  return stubShell(() => treePayload(true), nodes)
}

/** A gesture on a row's own line, as the pointer raises it. Scoped to the tree, so a
 * row's name is not ambiguous with the same word in the preview's head. */
function clickRow(label: string): void {
  act(() => {
    fireEvent.click(within(screen.getByTestId('planner-tree')).getByText(label))
  })
}

const body = (): HTMLElement => screen.getByTestId('planner-preview-body')

async function mountShell(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-row-spec:3')
}

/** The session store's own switch, as a tab click writes it. */
function leaveAndReturn(): void {
  act(() => {
    useSessionStore.getState().setActiveView('workbench')
  })
  act(() => {
    useSessionStore.getState().setActiveView('planner')
  })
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

describe('the row the tree draws is the row the preview reads', () => {
  it('asks the node read once for the thread, and paints that thread', async () => {
    const served = stubThread()
    await mountShell()
    clickRow('Checkout')
    clickRow('Drafting conversation')

    expect(served.asked('conversation')).toHaveLength(1)
    expect(served.asked('conversation')[0]).toContain('id=3')
    await waitFor(() => {
      expect(body().textContent).toContain('Draft the plan.')
    })
    expect(body().textContent).toContain('Here it is.')

    // The tree the row was drawn from carried no turn text: identities only.
    expect(JSON.stringify(served.trees)).not.toContain('Draft the plan.')
  })

  it('paints another row’s body over the thread, and does not re-read the thread for it', async () => {
    const served = stubThread()
    await mountShell()
    clickRow('Checkout')
    clickRow('Drafting conversation')
    await waitFor(() => {
      expect(body().textContent).toContain('Here it is.')
    })

    // Two rows share one store id and must not share one answer: the specification's
    // body is read under its own kind, and the thread is not read for it again.
    clickRow('Checkout')
    await waitFor(() => {
      expect(body().textContent).toContain('The plan')
    })
    expect(body().textContent).not.toContain('Here it is.')
    expect(served.asked('conversation')).toHaveLength(1)
  })
})

describe('a thread captured while the tab was away', () => {
  it('is there on the way back, with nothing polled in between', async () => {
    // The first read holds no thread; the re-read the return asks for holds one.
    const served = stubShell((read) => treePayload(read > 1), [DOCUMENTATION])
    await mountShell()
    clickRow('Checkout')

    expect(screen.queryByTestId('planner-row-conversation:3')).not.toBeInTheDocument()

    // Nothing is polled: the tab sitting open asks once and asks no more.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(served.treeReads()).toBe(1)

    leaveAndReturn()

    await screen.findByTestId('planner-row-conversation:3')
    expect(served.treeReads()).toBe(2)
  })
})

describe('a refused thread', () => {
  it('paints the store’s own sentence, not the workspace’s empty one', async () => {
    // The node the thread row asks for is not in the answer map, so it is refused.
    stubThread([DOCUMENTATION])
    await mountShell()
    clickRow('Checkout')
    clickRow('Drafting conversation')

    const refusal = await screen.findByTestId('planner-preview-refused')
    expect(refusal).toHaveAttribute('role', 'alert')
    expect(refusal).toHaveTextContent(REFUSED)
    expect(screen.queryByTestId('planner-preview-empty')).not.toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-no-turns')).not.toBeInTheDocument()
  })
})
