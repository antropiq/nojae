import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { BatchDialog } from '../src/features/workbench/batch/BatchDialog'
import { useBatchStore } from '../src/store/batch'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { i18n } from '../src/shared/i18n'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import { resetChat, workspaceOf } from './support/chat-harness'
import { SERVED_CONNECTORS, servedRunner } from './support/batch-harness'
import type {
  BatchDocumentationEntry,
  BatchLot,
  BatchLotTask,
  BatchRequiredConnector,
} from '../src/shared/api/schema/batch'

// ---------------------------------------------------------------------------
// The lot is *chosen*, not typed: the dialog offers one option per `taskified`
// documentation of the workspace, so a lot that cannot launch is never offered.
// The list is therefore the server's answer (GET /api/batch/documentations), and
// the dialog keeps no lot knowledge of its own.
//
// **The workspace is the tab's**: both reads name it on the query string, so
// opening the dialog in tab A lists A's lots and a folder B tab offers B's. The
// dialog re-reads on open, and that re-read is what keeps a stale lot from being
// launched after the tab has moved.
// ---------------------------------------------------------------------------

//: The folder the tab in this file is on. Every numbered case starts here; the
//: two-folder cases point the tab somewhere else and prove the list followed.
const TAB_A = '/w/project-a'
const TAB_B = '/w/project-b'

const batch = () => useBatchStore.getState()

function documentationEntry(id: number, title: string, taskCount: number): BatchDocumentationEntry {
  return { id, title, taskCount }
}

function taskEntry(position: number, title = `Task ${position}`): BatchLotTask {
  return { id: 100 + position, position, title, state: 'ready', content: `# ${title}` }
}

function lotBody({
  tasks = [] as BatchLotTask[],
  bigPicture = null as string | null,
} = {}): BatchLot {
  return {
    id: 7,
    title: 'Checkout',
    status: 'taskified',
    bigPicture:
      bigPicture === null
        ? null
        : { id: 7, title: 'The map', state: 'ready', content: bigPicture },
    tasks,
    taskCount: tasks.length,
  }
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body }
}

// `documentations` is the /api/batch/documentations answer (null: the fetch
// fails); `lot` is the /api/batch/tasks answer. Both are recorded so a test can
// say *which* workspace was read and for which documentation.
function stubRoutes({
  documentations = [] as BatchDocumentationEntry[] | null,
  requiredConnectors = null as BatchRequiredConnector[] | null,
  lot = null as BatchLot | null,
} = {}): { documentationCalls: string[]; taskCalls: string[] } {
  const documentationCalls: string[] = []
  const taskCalls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      if (key.startsWith('/api/batch/documentations')) {
        documentationCalls.push(key)
        if (documentations === null) {
          return jsonResponse({ detail: 'The planning store could not be read' }, false, 422)
        }
        return jsonResponse({
          workspace: workspaceOf(key),
          documentations,
          requiredConnectors: requiredConnectors ?? SERVED_CONNECTORS,
          runnerAgent: servedRunner(),
        })
      }
      if (key.startsWith('/api/batch/tasks')) {
        taskCalls.push(key)
        return jsonResponse({ workspace: workspaceOf(key), ...(lot ?? lotBody()) })
      }
      throw new Error(`unexpected fetch: ${key}`)
    }),
  )
  return { documentationCalls, taskCalls }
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
    documentation: null,
    documentations: [],
    requiredConnectors: [],
    documentationsLoading: false,
    lot: null,
    loading: false,
    error: null,
    active: false,
    status: 'idle',
    pinnedAgent: null,
    pinnedDocumentation: null,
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

describe('the documentation dropdown', () => {
  it('offers one option per taskified documentation, with its task count', async () => {
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 3), documentationEntry(8, 'Reports', 1)],
    })
    await batch().refreshLot()

    renderDialog()
    // The first is the placeholder; the lots come after it.
    expect(optionTexts()).toHaveLength(3)
    expect(optionTexts()[1]).toContain('Checkout')
    expect(optionTexts()[1]).toContain('3 tasks')
    expect(optionTexts()[2]).toContain('Reports')
    expect(optionTexts()[2]).toContain('1 task')
  })

  // The same read answers the other half of what a launch needs: which agent its
  // task turns run in. The dialog keeps it beside the options, because a lot has
  // no agent of its own and the client spells none.
  it('keeps the runner agent the lots run in beside the options it serves', async () => {
    stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 1)] })

    await act(async () => {
      batch().openDialog()
    })
    await waitFor(() => expect(batch().documentations).toHaveLength(1))

    expect(batch().runnerAgent).toEqual(servedRunner())
  })

  it('keeps the connectors the server requires beside the options it serves', async () => {
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 1)],
      requiredConnectors: [{ id: 'served-only', what: 'do the served thing' }],
    })
    await batch().refreshLot()

    // The dialog's guard reads this list; the frontend keeps no copy of its own.
    expect(batch().requiredConnectors).toEqual([
      { id: 'served-only', what: 'do the served thing' },
    ])
  })

  it('a workspace whose store cannot be read is an error, not an empty list', async () => {
    stubRoutes({ documentations: null })
    await batch().refreshLot()

    expect(batch().documentations).toEqual([])
    // A read that failed served nothing, so the guard has nothing to judge.
    expect(batch().requiredConnectors).toEqual([])
    expect(batch().error).toContain('planning store')
    // The "no runnable lot" sentence would be a lie about a workspace the app
    // could not read, so it stays hidden while the error line speaks.
    renderDialog()
    expect(dialogText()).not.toContain(i18n.t('workbench.batch.noItems'))
    expect(screen.getByTestId('batch-error').textContent).toContain('planning store')
  })

  it('a documentation that left taskified is dropped from the selection', async () => {
    useBatchStore.setState({
      documentation: 9,
      lot: lotBody({ tasks: [taskEntry(1)] }),
    })
    stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 2)] })
    await batch().refreshLot()

    // The stale choice and the lot built from it are both gone: Launch would
    // otherwise run a lot the workspace no longer offers.
    expect(batch().documentation).toBeNull()
    expect(batch().lot).toBeNull()
  })

  it('a documentation that survived the re-fetch keeps its lot', async () => {
    useBatchStore.setState({ documentation: 7 })
    const { taskCalls } = stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 2)] })
    await batch().refreshLot()

    expect(batch().documentation).toBe(7)
    // The lot is re-read too: a task marked `done` since must not run again off a
    // stale lot.
    expect(taskCalls).toHaveLength(1)
  })

  it('picking an option reads that lot', async () => {
    const { taskCalls } = stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 2), documentationEntry(8, 'Reports', 1)],
      lot: lotBody({ tasks: [taskEntry(1)] }),
    })
    await batch().refreshLot()
    renderDialog()

    fireEvent.change(lotSelect(), { target: { value: '8' } })
    await waitFor(() => expect(taskCalls).toHaveLength(1))

    expect(batch().documentation).toBe(8)
    expect(taskCalls[0]).toContain('documentation=8')
    expect(dialogText()).toContain('Found tasks 1')
  })

  it('selecting a lot fills the count line and enables Launch', async () => {
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 2)],
      lot: lotBody({ tasks: [taskEntry(1), taskEntry(2)] }),
    })
    await batch().refreshLot()
    renderDialog()
    // Nothing is chosen yet, so there is nothing to run.
    expect(screen.getByTestId('batch-launch')).toBeDisabled()

    fireEvent.change(lotSelect(), { target: { value: '7' } })
    await waitFor(() => expect(batch().lot).not.toBeNull())

    expect(dialogText()).toContain('Found tasks 2')
    expect(screen.getByTestId('batch-launch')).toBeEnabled()
    // Launch and the background choice stay on screen and move together.
    expect(screen.getByRole('checkbox', { name: 'Run in background' })).toBeEnabled()
  })

  it('a lot a run left behind is launchable again', async () => {
    // The documentation reads `in_progress`, and the task whose turn died with
    // the run still reads `on_going`: the restart counts it as work.
    const stale = { ...taskEntry(1), state: 'on_going' as const }
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 2)],
      lot: { ...lotBody({ tasks: [stale, taskEntry(2)] }), status: 'in_progress' },
    })
    await batch().refreshLot()
    renderDialog()

    fireEvent.change(lotSelect(), { target: { value: '7' } })
    await waitFor(() => expect(batch().lot).not.toBeNull())

    expect(dialogText()).toContain('Found tasks 2')
    expect(screen.getByTestId('batch-launch')).toBeEnabled()
  })

  it('a lot with nothing left to run keeps Launch disabled', async () => {
    const done = { ...taskEntry(1), state: 'done' as const }
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 1)],
      lot: lotBody({ tasks: [done] }),
    })
    await batch().refreshLot()
    renderDialog()

    fireEvent.change(lotSelect(), { target: { value: '7' } })
    await waitFor(() => expect(batch().lot).not.toBeNull())

    expect(dialogText()).toContain(i18n.t('workbench.batch.noReadyHint'))
    expect(screen.getByTestId('batch-launch')).toBeDisabled()
  })

  it('choosing a lot fills the lines it already shows instead of adding some', async () => {
    stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 2)],
      lot: lotBody({ tasks: [taskEntry(1)], bigPicture: 'the big picture' }),
    })
    await batch().refreshLot()
    renderDialog()

    // The lines the form shows before anything is chosen: the placeholder of both
    // the count and the map. Choosing a lot fills them — the dialog does not
    // resize as an interaction reveals content.
    const before = {
      count: screen.getByTestId('batch-count').textContent,
      picture: screen.getByTestId('batch-picture').textContent,
    }
    fireEvent.change(lotSelect(), { target: { value: '7' } })
    await waitFor(() => expect(dialogText()).toContain('big picture: The map'))

    expect(before.count).toBe('—')
    expect(before.picture).toBe('—')
    expect(screen.getByTestId('batch-picture').textContent).toBe('big picture: The map')
    expect(screen.getByTestId('batch-count')).toHaveTextContent('Found tasks 1')
  })

  it('offers no folder field — a lot is a documentation, not a directory', async () => {
    stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 2)] })
    await batch().refreshLot()
    renderDialog()

    // The form's own fields: the lot's dropdown, the count line, the background
    // choice. No text field asks for a folder, and nothing shows a directory path.
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(dialogText()).not.toContain('todos')
  })

  it('says what to do when the workspace holds no runnable lot', async () => {
    stubRoutes({ documentations: [] })
    await batch().refreshLot()

    renderDialog()
    // The next step is a document, not a file: the Architect drafts and locks it,
    // Todo builder turns it into a lot.
    expect(dialogText()).toContain(i18n.t('workbench.batch.noItems'))
    expect(dialogText()).toContain('Architect')
    expect(dialogText()).toContain('Todo builder')
    expect(dialogText()).not.toContain('todos')
    // Nothing to choose and nothing to launch.
    expect(screen.queryByRole('combobox', { name: 'Task lot' })).toBeNull()
    expect(screen.getByTestId('batch-launch')).toBeDisabled()
  })
})

describe("the dialog lists the tab's workspace", () => {
  it('both reads name the tab workspace on the query string', async () => {
    // The selection survives the re-fetch, so both reads really happen: the
    // option list first, then the lot the surviving selection names.
    const { documentationCalls, taskCalls } = stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 1)],
    })
    useBatchStore.setState({ documentation: 7 })
    await batch().refreshLot()

    expect(documentationCalls).toHaveLength(1)
    expect(workspaceOf(documentationCalls[0] as string)).toBe(TAB_A)
    expect(taskCalls).toHaveLength(1)
    expect(workspaceOf(taskCalls[0] as string)).toBe(TAB_A)
    expect(taskCalls[0]).toContain('documentation=7')
  })

  it('a workspace B tab offers B lots, never A ones', async () => {
    const { documentationCalls } = stubRoutes({
      documentations: [documentationEntry(12, 'Release notes', 2)],
    })
    pointTabAt(TAB_B)
    await batch().refreshLot()

    expect(workspaceOf(documentationCalls[0] as string)).toBe(TAB_B)
    expect(batch().documentations.map((item) => item.title)).toEqual(['Release notes'])
  })

  it('a workspace change re-reads instead of reusing the list', async () => {
    // A on the first read, B on the second: one stub, two workspaces.
    let call = 0
    const documentationCalls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (!key.startsWith('/api/batch/documentations')) {
          throw new Error(`unexpected fetch: ${key}`)
        }
        documentationCalls.push(key)
        call += 1
        const documentations =
          call === 1
            ? [documentationEntry(7, 'Checkout', 3)]
            : [documentationEntry(12, 'Release notes', 1)]
        return jsonResponse({
          workspace: workspaceOf(key),
          documentations,
          requiredConnectors: SERVED_CONNECTORS,
          runnerAgent: servedRunner(),
        })
      }),
    )

    // Tab A opens the dialog: A's lots.
    act(() => {
      batch().openDialog()
    })
    await waitFor(() => expect(batch().documentations).toHaveLength(1))
    expect(batch().documentations[0]?.title).toBe('Checkout')
    expect(workspaceOf(documentationCalls[0] as string)).toBe(TAB_A)

    // The user points the tab at B and re-reads. The list is re-fetched — it is
    // not carried across the workspace change, which is what keeps a stale lot
    // from being launched off a list belonging to another folder.
    pointTabAt(TAB_B)
    await batch().refreshLot()
    expect(workspaceOf(documentationCalls[1] as string)).toBe(TAB_B)
    expect(batch().documentations.map((item) => item.title)).toEqual(['Release notes'])
  })

  it('a launch pins the workspace it started on, and a later change lists the new one', async () => {
    const { documentationCalls } = stubRoutes({
      documentations: [documentationEntry(7, 'Checkout', 1)],
    })
    await batch().refreshLot()

    // Pinned by a launch: every later read of the lot names A, even though the tab
    // has moved to B in the meantime.
    useBatchStore.setState({ pinnedWorkspace: TAB_A })
    pointTabAt(TAB_B)
    await batch().refreshLot()
    expect(workspaceOf(documentationCalls[1] as string)).toBe(TAB_A)

    // Once the run is over the pin is gone, so the dialog lists the tab's own
    // workspace again — B — and offers B's lots.
    useBatchStore.setState({ pinnedWorkspace: null })
    await batch().refreshLot()
    expect(workspaceOf(documentationCalls[2] as string)).toBe(TAB_B)
  })
})

describe('the dialog no longer asks', () => {
  it('never offers the big picture as a choice — the map is always sent', async () => {
    stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 1)] })
    await batch().refreshLot()
    useBatchStore.setState({
      lot: lotBody({ tasks: [taskEntry(1)], bigPicture: 'the big picture' }),
    })

    renderDialog()
    // The form's only checkbox is the background launch option, and the map stays
    // reported as a fact rather than a choice.
    expect(screen.getByRole('checkbox', { name: 'Run in background' })).toBeInTheDocument()
    expect(dialogText()).not.toContain('Include the big picture')
    expect(dialogText()).toContain('big picture: The map')
  })

  it('has no explanatory paragraph about the retry budget', async () => {
    stubRoutes({ documentations: [documentationEntry(7, 'Checkout', 2)] })
    await batch().refreshLot()

    renderDialog()
    expect(dialogText()).not.toContain('one task per chat turn')
    expect(dialogText()).not.toContain('relaunched')
    // What the form needs is still there: the count line.
    expect(screen.getByTestId('batch-count')).toBeInTheDocument()
  })
})
