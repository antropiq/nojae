import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type { PlannerNodePayload, PlannerTreePayload } from '../src/shared/api/schema/planner'

// The Planner's three answers, and the rule that separates them: the first read holds
// a placeholder, a workspace nobody has planned in answers "nothing yet", and a refused
// read answers with the store's own sentence — never with the empty one.
//
// The fourth thing checked here is freshness: coming back to the tab re-reads the tree
// while the rows already on screen stay there, so switching tabs never blanks it.

const FOLDER = '/w/planner'
const REFUSAL = 'This workspace is not readable.'

const TREE: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    {
      id: 3,
      title: 'Checkout',
      status: 'ready',
      updatedAt: '2027-01-01T09:00:00+00:00',
      contentSize: 40,
      taskCount: 0,
      hasConversation: false,
      bigPicture: null,
      tasks: [],
    },
  ],
}

const EMPTY: PlannerTreePayload = { workspace: FOLDER, specifications: [] }

const NODE: PlannerNodePayload = {
  kind: 'documentation',
  id: 3,
  title: 'Checkout',
  status: 'ready',
  createdAt: '2027-01-01T08:00:00+00:00',
  updatedAt: '2027-01-01T09:00:00+00:00',
  content: '# Checkout',
}

function response(body: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response
}

/** A stub that answers on demand, so a read's middle is observable. */
function stubHeldAnswers(body: unknown) {
  const urls: string[] = []
  const held: Array<() => void> = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url: RequestInfo | URL) => {
      urls.push(String(url))
      return new Promise<Response>((resolve) => held.push(() => resolve(response(body))))
    }),
  )
  return {
    urls,
    held: () => held.length,
    /** Answer every request the stub is holding. */
    release: () => held.splice(0).forEach((release) => release()),
  }
}

/** Both routes answered at once: the tree, and the node a chosen row asks for. */
function stubTree(body: PlannerTreePayload): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      response(String(url).includes('/planner/node') ? NODE : body),
    ),
  )
}

async function mountShell(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
}

/** The session store's own switch, as a tab click writes it. */
function leaveTab(): void {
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

describe('the three answers are different', () => {
  it('holds a placeholder while the first read is on its way', async () => {
    const stub = stubHeldAnswers(TREE)
    await mountShell()

    expect(screen.getByTestId('planner-tree-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('planner-tree')).not.toBeInTheDocument()

    stub.release()

    await screen.findByTestId('planner-row-spec:3')
    expect(screen.queryByTestId('planner-tree-loading')).not.toBeInTheDocument()
    expect(screen.getByTestId('planner-row-spec:3')).toHaveTextContent('Checkout')
  })

  it('answers a workspace nobody has planned in with its root and one sentence', async () => {
    stubTree(EMPTY)
    await mountShell()

    await screen.findByTestId('planner-row-root')
    // The workspace is the only row of its own, and the preview says there is nothing yet.
    expect(screen.getAllByRole('treeitem')).toHaveLength(1)
    expect(screen.getByTestId('planner-preview-empty')).toHaveTextContent(
      'Nothing to read yet — this workspace holds no specification.',
    )
  })

  it('answers a refusal with the store’s own sentence, and never with the empty one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ detail: REFUSAL }, 500) as Response),
    )
    await mountShell()

    expect(await screen.findByTestId('planner-tree-refused')).toHaveTextContent(REFUSAL)
    // A failure is not "there is nothing here": neither the tree nor the empty line.
    expect(screen.queryByRole('tree')).not.toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-empty')).not.toBeInTheDocument()
  })
})

describe('freshness', () => {
  it('re-reads on the way back to the tab and keeps the rows on screen meanwhile', async () => {
    const stub = stubHeldAnswers(TREE)
    await mountShell()
    stub.release()

    await screen.findByTestId('planner-row-spec:3')
    expect(stub.urls).toHaveLength(1)

    leaveTab()

    // The re-read is on its way and the rows the screen already held are still there:
    // nothing blanks and the placeholder never comes back.
    expect(stub.urls).toHaveLength(2)
    expect(stub.held()).toBe(1)
    stub.release()
    await screen.findByTestId('planner-row-spec:3')
    expect(screen.getByTestId('planner-row-spec:3')).toBeInTheDocument()
    expect(screen.queryByTestId('planner-tree-loading')).not.toBeInTheDocument()
  })
})

describe('what assistive technology is handed', () => {
  it('hands a tree, and a labelled preview region the keyboard can reach', async () => {
    stubTree(TREE)
    await mountShell()
    await screen.findByTestId('planner-row-spec:3')

    expect(screen.getByRole('tree', { name: 'Planning tree' })).toBeInTheDocument()

    act(() => {
      fireEvent.click(screen.getByText('Checkout'))
    })
    await waitFor(() =>
      expect(screen.getByTestId('planner-preview-title')).toHaveTextContent('Checkout'),
    )

    // The region is named by what it shows, and the keyboard can land on it.
    const region = screen.getByRole('region', { name: 'Checkout' })
    region.focus()
    expect(region).toHaveFocus()
  })
})
