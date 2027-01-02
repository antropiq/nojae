import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerView } from '../src/features/planner/PlannerView'
import { usePlannerStore } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type {
  PlannerDocumentationNode,
  PlannerTreePayload,
  PlannerTreeSpecification,
} from '../src/shared/api/schema/planner'

// The archive confirmation as the user meets it: a question and a Yes / No set, no
// write before Yes, the connector's refusal painted inside the dialog, and a success
// that re-reads the tree while leaving the chosen row alone.

const FOLDER = '/w/planner'
const STAMP = '2027-01-01T09:00:00+00:00'

const DIALOG = 'planner-archive-dialog'
const QUESTION = 'planner-archive-question'
const REFUSAL = 'planner-archive-refusal'
const YES = 'planner-archive-yes'
const NO = 'planner-archive-no'

/** The connector's own refusal sentence, as a fixture: it must come through as-is. */
const REFUSED = 'A documentation cannot go from in_progress to archived.'

function specification(id: number, title: string, status: string): PlannerTreeSpecification {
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
  }
}

function tree(specification1: PlannerTreeSpecification): PlannerTreePayload {
  return { workspace: FOLDER, specifications: [specification1] }
}

const DONE: PlannerTreeSpecification = specification(1, 'Finished work', 'done')
const ARCHIVED: PlannerTreeSpecification = specification(1, 'Finished work', 'archived')

const NODE: PlannerDocumentationNode = {
  kind: 'documentation',
  id: 1,
  title: 'Finished work',
  status: 'done',
  createdAt: STAMP,
  updatedAt: STAMP,
  content: '# Finished work',
}

interface Sent {
  url: string
  body: string | undefined
}

let sent: Sent[] = []
let treePayload: PlannerTreePayload
/** A promise the archive answer waits on, so a write can be held in flight. */
let hold: Promise<void> | null = null
let archiveStatus = 200
let archiveBody: unknown = { documentation: 1, status: 'archived' }

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response
}

function stubFetch(): void {
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const href = String(url)
      sent.push({ url: href, body: typeof init?.body === 'string' ? init.body : undefined })
      if (href.includes('/api/planner/tree')) return answer(200, treePayload)
      if (href.includes('/api/planner/node')) return answer(200, NODE)
      if (href.includes('/api/planner/archive')) {
        if (hold !== null) await hold
        return answer(archiveStatus, archiveBody)
      }
      return answer(404, { detail: 'unexpected request' })
    }),
  )
}

const calls = (fragment: string): number => sent.filter((row) => row.url.includes(fragment)).length

function refuse(): void {
  archiveStatus = 422
  archiveBody = { detail: REFUSED }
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
  await screen.findByTestId('planner-row-spec:1')
}

/** Whether the question is up: the store's prompt is the dialog's own `open`. */
function asked(): boolean {
  return usePlannerStore.getState().archivePrompt !== null
}

/** Choose the specification, then raise the archive question through the toolbar. */
async function askToArchive(): Promise<void> {
  act(() => {
    usePlannerStore.getState().select({ kind: 'documentation', id: 1 })
  })
  await act(async () => {
    fireEvent.click(screen.getByTestId('planner-toolbar-archive'))
  })
}

beforeEach(() => {
  treePayload = tree(DONE)
  hold = null
  archiveStatus = 200
  archiveBody = { documentation: 1, status: 'archived' }
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  usePlannerStore.setState({
    expanded: { '': true },
    selected: null,
    rootSelected: false,
    archivePrompt: null,
    spyPrompt: null,
  })
  queryClient.clear()
  stubFetch()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the question', () => {
  it('asks about the chosen specification and writes nothing before Yes', async () => {
    await mountShell()

    await askToArchive()

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByTestId(DIALOG)).toBeInTheDocument()
    expect(screen.getByTestId('planner-archive-title')).toHaveTextContent(
      'Archive this specification',
    )
    expect(screen.getByTestId(QUESTION)).toHaveTextContent('Archive “Finished work”?')
    // No comes before Yes, so a first-focus Enter is the non-destructive answer.
    const no = screen.getByTestId(NO)
    const yes = screen.getByTestId(YES)
    expect(no.compareDocumentPosition(yes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(calls('/api/planner/archive')).toBe(0)
  })

  it('closes on No, on Escape and on the backdrop, having written nothing', async () => {
    await mountShell()

    await askToArchive()
    expect(asked()).toBe(true)
    act(() => {
      fireEvent.click(screen.getByTestId(NO))
    })
    expect(asked()).toBe(false)

    await askToArchive()
    act(() => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    })
    expect(asked()).toBe(false)

    await askToArchive()
    // The last backdrop on screen belongs to the open dialog.
    const backdrops = document.querySelectorAll('.MuiBackdrop-root')
    expect(backdrops.length).toBeGreaterThan(0)
    act(() => {
      fireEvent.click(backdrops[backdrops.length - 1] as HTMLElement)
    })
    expect(asked()).toBe(false)

    expect(calls('/api/planner/archive')).toBe(0)
    expect(calls('/api/planner/tree')).toBe(1)
  })
})

describe('Yes', () => {
  it('writes once while the request is held, then closes and re-reads the tree', async () => {
    await mountShell()
    await askToArchive()

    let release = (): void => {}
    hold = new Promise<void>((resolve) => {
      release = resolve
    })

    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })
    await waitFor(() => expect(calls('/api/planner/archive')).toBe(1))

    expect(asked()).toBe(true)
    expect(screen.getByTestId(YES)).toBeDisabled()
    const write = sent.find((row) => row.url.includes('/api/planner/archive'))
    expect(write?.url).toContain('workspace=')
    expect(JSON.parse(write?.body ?? '{}')).toEqual({ documentation: 1 })

    // A second click cannot send a second move.
    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })
    expect(calls('/api/planner/archive')).toBe(1)

    act(() => {
      release()
    })
    await waitFor(() => expect(asked()).toBe(false))
    await waitFor(() => expect(calls('/api/planner/tree')).toBeGreaterThan(1))

    // The write moves a status, not a chosen row.
    expect(usePlannerStore.getState().selected).toEqual({ kind: 'documentation', id: 1 })
  })

  it('keeps a refusal inside the dialog and closes on No afterwards', async () => {
    await mountShell()
    refuse()
    await askToArchive()

    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })

    await waitFor(() => expect(screen.getByTestId(REFUSAL)).toHaveTextContent(REFUSED))
    expect(asked()).toBe(true)
    expect(screen.getByTestId(YES)).toBeEnabled()
    expect(calls('/api/planner/tree')).toBe(1)

    // Reading the sentence is the user's; the dialog waits for them.
    act(() => {
      fireEvent.click(screen.getByTestId(NO))
    })
    expect(asked()).toBe(false)
    expect(screen.getByTestId(REFUSAL)).toHaveTextContent('')
  })

  it('leaves the tree truthful: the archived row is no longer displayed and the archive icon is off', async () => {
    await mountShell()
    // The next tree read answers the move the write is about to make.
    treePayload = tree(ARCHIVED)
    await askToArchive()

    act(() => {
      fireEvent.click(screen.getByTestId(YES))
    })

    await waitFor(() => expect(asked()).toBe(false))
    await waitFor(() => expect(calls('/api/planner/tree')).toBeGreaterThan(1))
    // An archived specification is not displayed: the row leaves the tree.
    await waitFor(() =>
      expect(screen.queryByTestId('planner-row-spec:1')).not.toBeInTheDocument(),
    )

    expect(screen.getByTestId('planner-toolbar-archive')).toBeDisabled()
    expect(screen.getByTestId('planner-toolbar-archive').parentElement).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Archived'),
    )
  })
})
