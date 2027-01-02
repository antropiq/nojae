import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { useBackgroundStore } from '../src/store/background'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type { PlannerTreePayload, PlannerTreeSpecification } from '../src/shared/api/schema/planner'

// The toolbar as the user meets it: two icons that are always there, that answer for
// the specification the selection resolves to, that say why when they are off, and
// that write a prompt and nothing else when they are clicked.
//
// The reasons are read off each icon's own tooltip, which a disabled button carries on
// its wrapper: a disabled MUI button takes no pointer events, so the wrapper is the
// part a reader — and a hover — reaches.

const FOLDER = '/w/planner'
const STAMP = '2027-01-01T09:00:00+00:00'

const ARCHIVE = 'planner-toolbar-archive'
const SPY = 'planner-toolbar-spy'

function specification(
  id: number,
  title: string,
  status: string,
  extra: Partial<PlannerTreeSpecification> = {},
): PlannerTreeSpecification {
  return {
    id,
    title,
    status,
    updatedAt: STAMP,
    contentSize: 40,
    taskCount: 0,
    hasConversation: false,
    bigPicture: null,
    tasks: [],
    ...extra,
  }
}

// One specification per status; the In progress one carries a lot with a map and two
// tasks, so a map or a task selection can be resolved back to it.
const TREE: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    specification(1, 'Finished work', 'done'),
    specification(2, 'Half written', 'draft'),
    specification(3, 'Ready work', 'ready'),
    specification(4, 'Taskified work', 'taskified'),
    specification(5, 'Running work', 'in_progress', {
      taskCount: 2,
      bigPicture: { id: 101, title: 'The map', state: 'ready' },
      tasks: [
        { id: 102, position: 1, title: 'The reads', state: 'done', contentSize: 8 },
        { id: 103, position: 2, title: 'The preview', state: 'ready', contentSize: 9 },
      ],
    }),
    specification(6, 'Gone work', 'archived'),
  ],
}

const urls: string[] = []

function stubTree(body: PlannerTreePayload = TREE): void {
  urls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      urls.push(String(url))
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }),
  )
}

/** The tree read this workspace was asked about. */
function treeReads(): number {
  return urls.filter((url) => url.includes('/api/planner/tree')).length
}

/** The workspace's background slice, holding a lot running on one specification. */
function runningLot(documentation: number, lot: string, workspace = FOLDER): void {
  act(() => {
    useBackgroundStore.setState({
      progressWorkspace: workspace,
      progress: {
        running: true,
        documentationId: documentation,
        lot,
        agent: 'task',
        taskTotal: 2,
        currentTask: null,
        currentTaskPosition: null,
        status: 'running',
        workspace,
      },
    })
  })
}

function select(kind: 'documentation' | 'task', id: number): void {
  act(() => {
    usePlannerStore.getState().select({ kind, id })
  })
}

/** The sentence an icon carries: its tooltip, on the wrapper that keeps showing it
 * while the button is off. */
function reasonOf(testId: string): string {
  const wrapper = screen.getByTestId(testId).parentElement
  return wrapper?.getAttribute('aria-label') ?? ''
}

async function mountShell(): Promise<void> {
  useSessionStore.setState({ activeView: 'planner' })
  stubTree()
  await act(async () => {
    render(
      <Providers>
        <PlannerView />
      </Providers>,
    )
  })
  await screen.findByTestId('planner-row-spec:1')
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  usePlannerStore.setState({
    expanded: { '': true },
    selected: null,
    rootSelected: false,
    archivePrompt: null,
    spyPrompt: null,
  })
  useBackgroundStore.setState({ progressWorkspace: null, progress: null })
  queryClient.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the band above the tree', () => {
  it('holds the two icons, both drawn even with nothing chosen', async () => {
    await mountShell()

    const toolbar = screen.getByTestId('planner-toolbar')
    expect(toolbar).toHaveAttribute('role', 'toolbar')
    expect(screen.getByTestId('planner-tree-pane').contains(toolbar)).toBe(true)
    // Above the rows: the toolbar comes before the tree in the pane's own order.
    expect(toolbar.compareDocumentPosition(screen.getByTestId('planner-tree'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )

    expect(screen.getByRole('button', { name: 'Archive the specification' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Watch the running lot' })).toBeDisabled()
    // Archive first, spy second.
    const archive = screen.getByTestId(ARCHIVE)
    const spy = screen.getByTestId(SPY)
    expect(archive.compareDocumentPosition(spy)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('says why each is off while nothing is chosen, or the root is', async () => {
    await mountShell()

    expect(reasonOf(ARCHIVE)).toContain('No specification selected to archive')
    expect(reasonOf(SPY)).toContain('No specification selected to watch')

    act(() => {
      usePlannerStore.getState().selectRoot()
    })

    expect(reasonOf(ARCHIVE)).toContain('No specification selected to archive')
  })
})

describe('the archive icon', () => {
  it('is on for a Done specification only', async () => {
    await mountShell()

    select('documentation', 1)
    expect(screen.getByTestId(ARCHIVE)).toBeEnabled()

    const words: Array<[number, string]> = [
      [2, 'Draft'],
      [3, 'Ready'],
      [4, 'Taskified'],
      [5, 'In progress'],
      [6, 'Archived'],
    ]
    for (const [id, word] of words) {
      select('documentation', id)
      expect(screen.getByTestId(ARCHIVE)).toBeDisabled()
      expect(reasonOf(ARCHIVE)).toContain(word)
    }
  })

  it('answers for the specification a chosen task or map belongs to', async () => {
    await mountShell()

    // The map and a task of the In progress lot both resolve to that specification,
    // so the icon answers for *its* status rather than for the row's own.
    select('task', 101)
    expect(reasonOf(ARCHIVE)).toContain('In progress')
    select('task', 103)
    expect(reasonOf(ARCHIVE)).toContain('In progress')
  })
})

describe('the spy icon', () => {
  it('is on for a running lot of the selected In progress specification', async () => {
    runningLot(5, 'Running work')
    await mountShell()

    select('documentation', 5)
    expect(screen.getByTestId(SPY)).toBeEnabled()
    expect(screen.getByTestId(ARCHIVE)).toBeDisabled()
  })

  it('says why it is off: no lot, another lot, or the wrong status', async () => {
    await mountShell()
    select('documentation', 5)

    expect(reasonOf(SPY)).toContain('No background job detected')

    runningLot(1, 'Finished work')
    expect(reasonOf(SPY)).toContain('Finished work')

    // A lot running elsewhere does not open this specification's own trace.
    runningLot(3, 'Ready work')
    expect(reasonOf(SPY)).toContain('Ready work')
    expect(screen.getByTestId(SPY)).toBeDisabled()

    // A Done specification has no running lot to watch, whatever runs here.
    select('documentation', 1)
    expect(reasonOf(SPY)).toContain('Done')
  })

  it('takes a lot running on another workspace as no lot at all', async () => {
    runningLot(5, 'Running work', '/w/somewhere-else')
    await mountShell()

    select('documentation', 5)
    expect(reasonOf(SPY)).toContain('No background job detected')
  })
})

describe('clicking an icon', () => {
  it('raises the archive prompt and moves nothing else', async () => {
    await mountShell()
    select('documentation', 1)

    act(() => {
      usePlannerStore.getState().setExpandedRows(['spec:1'])
    })
    const before = usePlannerStore.getState()

    act(() => {
      fireEvent.click(screen.getByTestId(ARCHIVE))
    })

    const after = usePlannerStore.getState()
    expect(after.archivePrompt).toEqual({ documentation: 1, title: 'Finished work' })
    expect(after.spyPrompt).toBeNull()
    expect(after.selected).toEqual(before.selected)
    expect(after.rootSelected).toBe(before.rootSelected)
    expect(after.expanded).toEqual(before.expanded)
  })

  it('raises the spy prompt and moves nothing else', async () => {
    runningLot(5, 'Running work')
    await mountShell()
    select('documentation', 5)
    const before = usePlannerStore.getState()

    act(() => {
      fireEvent.click(screen.getByTestId(SPY))
    })

    const after = usePlannerStore.getState()
    expect(after.spyPrompt).toEqual({ documentation: 5, title: 'Running work' })
    expect(after.archivePrompt).toBeNull()
    expect(after.selected).toEqual(before.selected)
    expect(after.rootSelected).toBe(before.rootSelected)
    expect(after.expanded).toEqual(before.expanded)
  })
})

describe('the band’s own cost', () => {
  it('shares the tree’s one read and polls nothing', async () => {
    await mountShell()

    await waitFor(() => expect(treeReads()).toBe(1))
    const before = treeReads()

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(treeReads()).toBe(before)
    expect(usePlannerStore.getState().archivePrompt).toBeNull()
  })
})
