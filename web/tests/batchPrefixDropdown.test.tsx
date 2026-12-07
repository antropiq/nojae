import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { BatchDialog } from '../src/features/workbench/batch/BatchDialog'
import { NO_BATCH_ITEMS_MESSAGE, useBatchStore } from '../src/store/batch'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat, workspaceOf } from './support/chat-harness'
import type {
  BatchPrefixEntry,
  BatchTaskEntry,
  BatchTaskListing,
} from '../src/shared/api/schema/batch'

// ---------------------------------------------------------------------------
// The lot is *chosen*, not typed: the dialog offers one option per prefix that
// has a task in the lot folder, so a lot that cannot launch is never offered.
// The prefix list is therefore the server's answer (GET /api/batch/prefixes),
// and the dialog keeps no prefix knowledge of its own.
//
// **The folder is the tab's**: both reads name it on the query string, so
// opening the dialog in tab A lists A's lot and a folder B tab offers B's. The
// dialog re-reads on open, and that re-read is what keeps a stale lot from being
// launched after the tab has moved.
// ---------------------------------------------------------------------------

//: The folder the tab in this file is on. Every numbered case starts here; the
//: two-folder cases point the tab somewhere else and prove the list followed.
const TAB_A = '/w/project-a'
const TAB_B = '/w/project-b'

const batch = () => useBatchStore.getState()

function prefixEntry(prefix: string, tasks: number, hasLot = false): BatchPrefixEntry {
  return { prefix, tasks, hasLot }
}

function listingBody({
  prefix = 'doc-',
  tasks = [],
  lot = null,
  lotNote = null,
}: {
  prefix?: string
  tasks?: BatchTaskEntry[]
  lot?: BatchTaskListing['lot']
  lotNote?: string | null
} = {}): BatchTaskListing {
  return {
    dir: 'todos',
    workspace: '/srv/proj',
    prefix,
    taskCount: Math.max(0, ...tasks.map((item) => item.number)),
    doneFolder: true,
    lot,
    lotNote,
    tasks,
    skipped: [],
    truncated: false,
  }
}

function taskEntry(number: number, name: string): BatchTaskEntry {
  return { number, name, size: 40, taskLocation: `todos/${name}`, heading: null }
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

// `prefixes` is the /api/batch/prefixes answer (null: the fetch fails);
// `listing` is the /api/batch/tasks answer. Both are recorded so a test can say
// *which* folder was listed and with which prefix.
function stubRoutes({
  prefixes = [] as BatchPrefixEntry[] | null,
  listing = null as BatchTaskListing | null,
} = {}): { prefixCalls: string[]; taskCalls: string[] } {
  const prefixCalls: string[] = []
  const taskCalls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/batch/prefixes')) {
        prefixCalls.push(key)
        if (prefixes === null) {
          return jsonResponse({ detail: 'Batch folder does not exist: todos' }, false, 404)
        }
        return jsonResponse({
          dir: 'todos',
          workspace: workspaceOf(key),
          doneFolder: true,
          prefixes,
        })
      }
      if (key.startsWith('/api/batch/tasks')) {
        taskCalls.push(key)
        return jsonResponse(listing ?? listingBody())
      }
      throw new Error(`unexpected fetch: ${key}`)
    }),
  )
  return { prefixCalls, taskCalls }
}

function pointTabAt(root: string): string {
  useWorkspaceStore.setState({ workspace: root })
  return root
}

function reset(): void {
  vi.unstubAllGlobals()
  queryClient.clear()
  // Every batch request names the tab's folder, so each case says which one it is
  // on before it asks anything.
  resetChat(TAB_A)
  pointTabAt(TAB_A)
  useChatStore.setState({ phase: 'idle', messages: [], error: null })
  useBatchStore.setState({
    open: false,
    prefix: '',
    dir: 'todos',
    prefixes: [],
    prefixesLoading: false,
    listing: null,
    loading: false,
    error: null,
    active: false,
    status: 'idle',
    pinnedAgent: null,
    pinnedWorkspace: null,
  })
}

beforeEach(reset)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

// The form is a modal: it is in the DOM only while the slice says it is open,
// which is what the composer's Batch-mode control does. The cases below have
// already re-read the lot, so opening it here adds no second read.
function renderDialog() {
  act(() => {
    useBatchStore.setState({ open: true })
  })
  return render(
    <Providers>
      <BatchDialog />
    </Providers>,
  )
}

function lotSelect(): HTMLSelectElement {
  return screen.getByRole('combobox', { name: 'Task lot' }) as HTMLSelectElement
}

function optionTexts(): string[] {
  return Array.from(lotSelect().options).map((option) => option.textContent ?? '')
}

function dialogText(): string {
  return screen.getByTestId('batch-dialog').textContent ?? ''
}

describe('the prefix dropdown', () => {
  it('offers one option per prefix the folder holds', async () => {
    stubRoutes({ prefixes: [prefixEntry('doc-', 3, true), prefixEntry('oth-', 1)] })
    await batch().refreshLot()

    renderDialog()
    // The first is the placeholder; the lots come after it.
    expect(optionTexts()).toHaveLength(3)
    expect(optionTexts()[1]).toContain('doc-')
    expect(optionTexts()[1]).toContain('3 tasks')
    expect(optionTexts()[2]).toContain('oth-')
    expect(optionTexts()[2]).toContain('1 task')
  })

  it('lists the prefixes of the folder the field names', async () => {
    const { prefixCalls } = stubRoutes({ prefixes: [] })
    useBatchStore.setState({ dir: 'work/todos' })
    await batch().refreshLot()

    expect(prefixCalls).toHaveLength(1)
    expect(prefixCalls[0]).toContain('dir=work%2Ftodos')
  })

  it('a folder that cannot be listed is an error, not an empty list', async () => {
    stubRoutes({ prefixes: null })
    await batch().refreshLot()

    expect(batch().prefixes).toEqual([])
    expect(batch().error).toContain('Batch folder does not exist')
    // The "no batch items" sentence would be a lie about a folder the app could
    // not open, so it stays hidden while the error line speaks.
    renderDialog()
    expect(dialogText()).not.toContain('There is no existing batch items')
    expect(screen.getByTestId('batch-error').textContent).toContain('does not exist')
  })

  it('a prefix whose lot is gone is dropped from the selection', async () => {
    useBatchStore.setState({
      prefix: 'ed-',
      listing: listingBody({ tasks: [taskEntry(1, 'ed-01-a.md')] }),
    })
    stubRoutes({ prefixes: [prefixEntry('doc-', 2)] })
    await batch().refreshLot()

    // The stale choice and the listing built from it are both gone: Launch would
    // otherwise run a lot the folder no longer holds.
    expect(batch().prefix).toBe('')
    expect(batch().listing).toBeNull()
  })

  it('a prefix that survived the re-fetch keeps its listing', async () => {
    useBatchStore.setState({ prefix: 'doc-' })
    const { taskCalls } = stubRoutes({ prefixes: [prefixEntry('doc-', 2)] })
    await batch().refreshLot()

    expect(batch().prefix).toBe('doc-')
    // The count is re-read too: a task moved into done/ must not be launchable a
    // second time off a stale listing.
    expect(taskCalls).toHaveLength(1)
  })

  it('picking an option lists that lot', async () => {
    const { taskCalls } = stubRoutes({
      prefixes: [prefixEntry('doc-', 2), prefixEntry('oth-', 1)],
      listing: listingBody({ prefix: 'oth-', tasks: [taskEntry(1, 'oth-01-c.md')] }),
    })
    await batch().refreshLot()
    renderDialog()

    fireEvent.change(lotSelect(), { target: { value: 'oth-' } })
    await waitFor(() => expect(taskCalls).toHaveLength(1))

    expect(batch().prefix).toBe('oth-')
    expect(taskCalls[0]).toContain('prefix=oth-')
    expect(dialogText()).toContain('Found tasks 1')
  })

  it('says what to do when the folder holds no batch item', async () => {
    stubRoutes({ prefixes: [] })
    await batch().refreshLot()

    renderDialog()
    expect(dialogText()).toContain(NO_BATCH_ITEMS_MESSAGE)
    expect(dialogText()).toContain('Todo builder agent')
    // Nothing to choose and nothing to launch.
    expect(screen.queryByRole('combobox', { name: 'Task lot' })).toBeNull()
    expect(screen.getByTestId('batch-launch')).toBeDisabled()
  })
})

describe("the dialog lists the tab's folder", () => {
  it('both reads name the tab workspace on the query string', async () => {
    // The prefix survives the re-fetch, so both reads really happen: the option
    // list first, then the lot the surviving selection names.
    const { prefixCalls, taskCalls } = stubRoutes({ prefixes: [prefixEntry('doc-', 1)] })
    useBatchStore.setState({ prefix: 'doc-' })
    await batch().refreshLot()

    // The folder travels as a query parameter, never in `dir`: `dir` is a folder
    // *inside* the workspace, and the two are different fields.
    expect(prefixCalls).toHaveLength(1)
    expect(workspaceOf(prefixCalls[0] as string)).toBe(TAB_A)
    expect(prefixCalls[0]).toContain('dir=todos')
    expect(taskCalls).toHaveLength(1)
    expect(workspaceOf(taskCalls[0] as string)).toBe(TAB_A)
    expect(taskCalls[0]).toContain('dir=todos')
  })

  it('a folder B tab offers B prefixes, never A ones', async () => {
    const { prefixCalls } = stubRoutes({ prefixes: [prefixEntry('beta-', 2)] })
    pointTabAt(TAB_B)
    await batch().refreshLot()

    expect(workspaceOf(prefixCalls[0] as string)).toBe(TAB_B)
    expect(batch().prefixes.map((item) => item.prefix)).toEqual(['beta-'])
  })

  it('a folder change re-reads instead of reusing the list', async () => {
    // A on the first read, B on the second: one stub, two folders.
    let call = 0
    const prefixCalls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (!key.startsWith('/api/batch/prefixes')) throw new Error(`unexpected fetch: ${key}`)
        prefixCalls.push(key)
        call += 1
        const prefixes = call === 1 ? [prefixEntry('alpha-', 3, true)] : [prefixEntry('beta-', 1)]
        return jsonResponse({
          dir: 'todos',
          workspace: workspaceOf(key),
          doneFolder: true,
          prefixes,
        })
      }),
    )

    // Tab A opens the dialog: A's lots.
    act(() => {
      batch().openDialog()
    })
    await waitFor(() => expect(batch().prefixes).toHaveLength(1))
    expect(batch().prefixes[0]?.prefix).toBe('alpha-')
    expect(workspaceOf(prefixCalls[0] as string)).toBe(TAB_A)

    // The user points the tab at B and re-reads. The list is re-fetched — it is
    // not carried across the folder change, which is what keeps a stale lot from
    // being launched off a list belonging to another folder.
    pointTabAt(TAB_B)
    await batch().refreshLot()
    expect(workspaceOf(prefixCalls[1] as string)).toBe(TAB_B)
    expect(batch().prefixes.map((item) => item.prefix)).toEqual(['beta-'])
  })

  it('a launch pins the folder it started on, and a later change lists the new one', async () => {
    const { prefixCalls } = stubRoutes({ prefixes: [prefixEntry('doc-', 1)] })
    await batch().refreshLot()

    // Pinned by a launch: every later read of the lot names A, even though the tab
    // has moved to B in the meantime.
    useBatchStore.setState({ pinnedWorkspace: TAB_A })
    pointTabAt(TAB_B)
    await batch().refreshLot()
    expect(workspaceOf(prefixCalls[1] as string)).toBe(TAB_A)

    // Once the run is over the pin is gone, so the dialog lists the tab's own
    // folder again — B — and offers B's lot.
    useBatchStore.setState({ pinnedWorkspace: null })
    await batch().refreshLot()
    expect(workspaceOf(prefixCalls[2] as string)).toBe(TAB_B)
  })
})

describe('the dialog no longer asks', () => {
  it('never offers the big picture as a choice — a 00 file is always included', async () => {
    stubRoutes({ prefixes: [prefixEntry('doc-', 2, true)] })
    await batch().refreshLot()
    useBatchStore.setState({
      listing: listingBody({
        tasks: [taskEntry(1, 'doc-01-a.md')],
        lot: {
          name: 'doc-00-lot.md',
          path: 'todos/doc-00-lot.md',
          size: 20,
          heading: null,
          text: 'the big picture',
        },
      }),
    })

    renderDialog()
    // The form's only checkbox is the background launch option, and the big
    // picture stays reported as a fact rather than a choice.
    expect(screen.getByRole('checkbox', { name: 'Run in background' })).toBeInTheDocument()
    expect(dialogText()).not.toContain('Include the big picture')
    expect(dialogText()).toContain('big picture: doc-00-lot.md')
  })

  it('has no explanatory paragraph about the retry budget', async () => {
    stubRoutes({ prefixes: [prefixEntry('doc-', 2)] })
    await batch().refreshLot()

    renderDialog()
    expect(dialogText()).not.toContain('one task per chat turn')
    expect(dialogText()).not.toContain('relaunched')
    // What the form needs is still there: the folder field and the count line.
    expect(screen.getByTestId('batch-dir-input')).toBeInTheDocument()
    expect(screen.getByTestId('batch-count')).toBeInTheDocument()
  })
})
