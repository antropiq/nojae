import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

// The Mermaid hydration is spied on, not replaced: what is under test here is that a
// closed fence is handed over for hydration, and that the diagram is painted by the
// app's own seam rather than by anything local to this panel.
const hydrateMermaid = vi.hoisted(() => vi.fn())

vi.mock('../src/shared/render/mermaid', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/render/mermaid')>()
  return { ...actual, hydrateMermaid }
})

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { PlannerPreview } from '../src/features/planner/PlannerPreview'
import { PlannerView } from '../src/features/planner/PlannerView'
import { usePlannerStore, type PlannerSelection } from '../src/store/planner'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import type { PlannerNodePayload, PlannerTreePayload } from '../src/shared/api/schema/planner'

// The panel as the user meets it: a node chosen in the tree, its body painted through
// the one renderer, a head naming kind + title + standing, and a task's remarks below.
//
// The chat-template delimiters are built from a character so this file never spells a
// complete control token either — the same convention the renderer's own guard test
// uses.

const FOLDER = '/w/planner'
const TABLE_WRAP = 'markdown-table-scroll'
const PIPE = '|'
const controlToken = (name: string) => `<${PIPE}${name}${PIPE}>`

const CREATED = '2026-12-30T08:00:00+00:00'
const UPDATED = '2027-01-02T09:30:00+00:00'

const SPECIFICATION: PlannerNodePayload = {
  kind: 'documentation',
  id: 3,
  title: 'Checkout',
  status: 'taskified',
  createdAt: CREATED,
  updatedAt: UPDATED,
  content: '## The plan\n\n**Read only.**\n',
}

const BIG_PICTURE: PlannerNodePayload = {
  kind: 'task',
  id: 11,
  title: 'The map',
  state: 'ready',
  position: 0,
  isBigPicture: true,
  createdAt: CREATED,
  updatedAt: UPDATED,
  content: 'The map of the lot.',
  remarks: '',
  documentationId: 3,
  documentationTitle: 'Checkout',
  documentationStatus: 'taskified',
}

const TASK: PlannerNodePayload = {
  kind: 'task',
  id: 12,
  title: 'The reads',
  state: 'done',
  position: 1,
  isBigPicture: false,
  createdAt: CREATED,
  updatedAt: UPDATED,
  content: '## The reads\n\n- one\n',
  remarks: '2027-01-02 started\n2027-01-02 green',
  documentationId: 3,
  documentationTitle: 'Checkout',
  documentationStatus: 'taskified',
}

const TASK_WITHOUT_REMARKS: PlannerNodePayload = {
  ...TASK,
  id: 13,
  title: 'The preview',
  remarks: '',
}

/** A drafting thread: the document's stamps, the agent that wrote it, and its turns. */
const CONVERSATION: PlannerNodePayload = {
  kind: 'conversation',
  id: 3,
  documentationId: 3,
  documentationTitle: 'Checkout',
  documentationStatus: 'taskified',
  createdAt: CREATED,
  updatedAt: UPDATED,
  agentMode: 'planner',
  droppedTurns: 0,
  turns: [
    { role: 'user', text: 'Draft the plan.' },
    { role: 'assistant', text: 'Here it is.' },
  ],
}

const DOCUMENTATION = { kind: 'documentation', id: 3 } as const
const A_TASK = { kind: 'task', id: 12 } as const
const A_THREAD = { kind: 'conversation', id: 3 } as const

/** The shell's own read of the tree, so the preview's chosen row sits in it. */
const TREE_PAYLOAD: PlannerTreePayload = {
  workspace: FOLDER,
  specifications: [
    {
      id: 3,
      title: 'Checkout',
      status: 'taskified',
      updatedAt: UPDATED,
      contentSize: 12,
      taskCount: 1,
      hasConversation: false,
      bigPicture: null,
      tasks: [{ id: 12, position: 1, title: 'The reads', state: 'done', contentSize: 12 }],
    },
  ],
}

/** One answer per node, keyed the way the route is asked; anything else is refused. */
function stubReads(...nodes: PlannerNodePayload[]): void {
  const byKey = new Map(nodes.map((node) => [`${node.kind}:${node.id}`, node]))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const kind = /kind=([^&]*)/.exec(url)?.[1] ?? ''
      const id = /id=(\d+)/.exec(url)?.[1] ?? ''
      const node = byKey.get(`${kind}:${id}`)
      return {
        ok: node !== undefined,
        status: node === undefined ? 404 : 200,
        json: async () => node ?? {},
      } as unknown as Response
    }),
  )
}

/** A read that never answers, which is what an in-flight body is. */
function stubSilence(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  )
}

function choose(selection: PlannerSelection): void {
  usePlannerStore.setState({ expanded: { '': true }, selected: selection, rootSelected: false })
}

async function mount(selection: PlannerSelection): Promise<void> {
  choose(selection)
  await act(async () => {
    render(
      <Providers>
        <PlannerPreview />
      </Providers>,
    )
  })
}

/** Wait for the body to stop being empty, which is when the read has landed. */
async function bodyArrives(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('planner-preview-body').innerHTML).not.toBe('')
  })
}

function body(): HTMLElement {
  return screen.getByTestId('planner-preview-body')
}

function field(testId: string): HTMLElement {
  return screen.getByTestId(testId)
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  usePlannerStore.setState({ expanded: { '': true }, selected: null, rootSelected: false })
  useSessionStore.setState({ activeView: 'workbench' })
  queryClient.clear()
  hydrateMermaid.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  hydrateMermaid.mockReset()
  vi.unstubAllGlobals()
  useSessionStore.setState({ activeView: 'workbench' })
  queryClient.clear()
})

describe('the head', () => {
  it('names a specification by its kind, its title and its status', async () => {
    stubReads(SPECIFICATION)
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(field('planner-preview-kind')).toHaveTextContent('Specification')
    expect(field('planner-preview-title')).toHaveTextContent('Checkout')
    expect(field('planner-preview-marker')).toHaveTextContent('Taskified')
    // Both stamps are the node read's own, not the tree's.
    expect(field('planner-preview-created')).not.toHaveTextContent('')
    expect(field('planner-preview-updated')).not.toHaveTextContent('')
  })

  it('calls the lot’s map a big picture, not a task', async () => {
    stubReads(BIG_PICTURE)
    await mount({ kind: 'task', id: 11 })
    await bodyArrives()

    expect(field('planner-preview-kind')).toHaveTextContent('Big picture')
    expect(field('planner-preview-marker')).toHaveTextContent('Ready')
  })

  it('adds a task’s position and the specification it belongs to', async () => {
    stubReads(TASK)
    await mount(A_TASK)
    await bodyArrives()

    expect(field('planner-preview-kind')).toHaveTextContent('Task')
    expect(field('planner-preview-title')).toHaveTextContent('The reads')
    expect(field('planner-preview-marker')).toHaveTextContent('Done')
    expect(field('planner-preview-position')).toHaveTextContent('1')
    expect(field('planner-preview-specification')).toHaveTextContent('Checkout')
  })

  it('keeps every field while the body is still in flight', async () => {
    stubSilence()
    await mount(A_TASK)

    // The head is there before the answer is, and so is every slot: nothing about the
    // panel's shape depends on a field being present.
    expect(screen.getByTestId('planner-preview-head')).toBeInTheDocument()
    for (const testId of [
      'planner-preview-kind',
      'planner-preview-title',
      'planner-preview-marker',
      'planner-preview-position',
      'planner-preview-specification',
      'planner-preview-created',
      'planner-preview-updated',
    ]) {
      expect(field(testId)).toBeInTheDocument()
    }
    expect(screen.getByTestId('planner-preview-loading')).toBeInTheDocument()
  })

  it('is a labelled region, named by what it shows', async () => {
    stubReads(SPECIFICATION)
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(screen.getByTestId('planner-preview')).toHaveAttribute('role', 'region')
    expect(screen.getByRole('region', { name: 'Checkout' })).toBeInTheDocument()
  })
})

describe('the body', () => {
  it('paints a table inside exactly one scroll element', async () => {
    stubReads({
      ...SPECIFICATION,
      content: ['| key | note |', '| --- | --- |', '| `code` | tail |'].join('\n'),
    })
    await mount(DOCUMENTATION)
    await bodyArrives()

    const table = body().querySelector('table')
    expect(table).not.toBeNull()
    expect(table?.parentElement?.classList.contains(TABLE_WRAP)).toBe(true)
    expect(table?.querySelector('code')?.textContent).toBe('code')
  })

  it('lets a fenced block through as highlighted code', async () => {
    stubReads({ ...SPECIFICATION, content: '```ts\nconst a = 1\n```' })
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(body().querySelector('code.hljs')).not.toBeNull()
  })

  it('hands a mermaid fence to the hydration', async () => {
    stubReads({ ...SPECIFICATION, content: '```mermaid\ngraph TD\n  A-->B\n```' })
    await mount(DOCUMENTATION)
    await bodyArrives()

    // The placeholder rode the sanitiser as a data attribute, which is what the
    // hydration reads to draw the diagram.
    expect(body().querySelector('.mermaid-block[data-src]')).not.toBeNull()
    expect(hydrateMermaid).toHaveBeenCalledTimes(1)
  })

  it('keeps a script written into a body out of the DOM', async () => {
    stubReads({ ...SPECIFICATION, content: 'text <script>window.pwned = 1</script>' })
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(body().querySelector('script')).toBeNull()
    expect(body().textContent).toContain('text')
  })

  it('does not let a control token survive into the markup', async () => {
    const token = controlToken('im_start')
    stubReads({ ...SPECIFICATION, content: `before ${token} after` })
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(body().innerHTML).not.toContain(token)
    expect(body().textContent).toContain('before')
    expect(body().textContent).toContain('after')
  })
})

describe('a drafting thread', () => {
  it('names the thread, its specification, its stamps and the agent that wrote it', async () => {
    stubReads(CONVERSATION)
    await mount(A_THREAD)
    await bodyArrives()

    expect(field('planner-preview-kind')).toHaveTextContent('Drafting conversation')
    expect(field('planner-preview-title')).toHaveTextContent('Drafting conversation')
    expect(field('planner-preview-specification')).toHaveTextContent('Checkout')
    expect(field('planner-preview-agent')).toHaveTextContent('planner')
    expect(field('planner-preview-created')).not.toHaveTextContent('')
    expect(field('planner-preview-updated')).not.toHaveTextContent('')
    // A thread has no standing of its own, so the marker slot keeps its line and
    // carries no word.
    expect(field('planner-preview-marker').textContent).toBe('')
    expect(screen.getByRole('region', { name: 'Drafting conversation' })).toBeInTheDocument()
  })

  it('keeps the agent field, empty, when the envelope named no agent', async () => {
    stubReads({ ...CONVERSATION, agentMode: null })
    await mount(A_THREAD)
    await bodyArrives()

    expect(field('planner-preview-agent')).toBeInTheDocument()
    expect(field('planner-preview-agent').textContent).toBe('')
  })

  it('paints every turn in its own order, under a heading naming its role', async () => {
    stubReads(CONVERSATION)
    await mount(A_THREAD)
    await bodyArrives()

    expect([...body().querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
      'User',
      'Assistant',
    ])
    const painted = body().textContent ?? ''
    expect(painted.indexOf('Draft the plan.')).toBeLessThan(painted.indexOf('Here it is.'))
  })

  it('holds none of the specification’s own body', async () => {
    stubReads(CONVERSATION)
    await mount(A_THREAD)
    await bodyArrives()

    expect(body().textContent).not.toContain('The plan')
    expect(body().textContent).not.toContain('Read only')
  })

  it('renders Markdown inside a turn the way a specification is rendered', async () => {
    stubReads({
      ...CONVERSATION,
      turns: [
        {
          role: 'assistant',
          text: ['| key | note |', '| --- | --- |', '| `code` | tail |'].join('\n'),
        },
        { role: 'user', text: '```ts\nconst a = 1\n```' },
      ],
    })
    await mount(A_THREAD)
    await bodyArrives()

    const table = body().querySelector('table')
    expect(table).not.toBeNull()
    expect(table?.parentElement?.classList.contains(TABLE_WRAP)).toBe(true)
    expect(table?.querySelector('code')?.textContent).toBe('code')
    expect(body().querySelector('code.hljs')).not.toBeNull()
  })

  it('hands a mermaid fence inside a turn to the hydration', async () => {
    stubReads({
      ...CONVERSATION,
      turns: [{ role: 'assistant', text: '```mermaid\ngraph TD\n  A-->B\n```' }],
    })
    await mount(A_THREAD)
    await bodyArrives()

    expect(body().querySelector('.mermaid-block[data-src]')).not.toBeNull()
    expect(hydrateMermaid).toHaveBeenCalledTimes(1)
  })

  it('does not let a control token written into a turn survive into the markup', async () => {
    const token = controlToken('im_start')
    stubReads({ ...CONVERSATION, turns: [{ role: 'assistant', text: `before ${token} after` }] })
    await mount(A_THREAD)
    await bodyArrives()

    expect(body().innerHTML).not.toContain(token)
    expect(body().textContent).toContain('before')
    expect(body().textContent).toContain('after')
  })

  it('reads an image placeholder as that line, with no pixel behind it', async () => {
    stubReads({ ...CONVERSATION, turns: [{ role: 'user', text: '[image: sketch.png]' }] })
    await mount(A_THREAD)
    await bodyArrives()

    expect(body().textContent).toContain('[image: sketch.png]')
    expect(body().querySelector('img')).toBeNull()
  })

  it('states how many turns were dropped, and that what follows is the newest', async () => {
    stubReads({ ...CONVERSATION, droppedTurns: 3 })
    await mount(A_THREAD)
    await bodyArrives()

    expect(field('planner-preview-dropped')).toHaveTextContent('3')
    expect(field('planner-preview-dropped')).toHaveTextContent('most recent')
  })

  it('says nothing about drops when the whole thread was kept', async () => {
    stubReads(CONVERSATION)
    await mount(A_THREAD)
    await bodyArrives()

    expect(screen.queryByTestId('planner-preview-dropped')).not.toBeInTheDocument()
  })

  it('paints its own sentence for a thread that holds no turn', async () => {
    stubReads({ ...CONVERSATION, turns: [] })
    await mount(A_THREAD)

    const nothing = await waitFor(() => screen.getByTestId('planner-preview-no-turns'))
    // The head still names what was read; the panel is not refused and not blank.
    expect(field('planner-preview-head')).toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-refused')).not.toBeInTheDocument()
    // Neither the store's refusal nor the workspace's "nothing to read yet" answers
    // here: a thread that holds no turn is its own answer.
    expect(nothing).not.toHaveTextContent('does not hold that node')
    expect(nothing).not.toHaveTextContent('Nothing to read yet')
  })

  it('has no remarks section — that belongs to a task', async () => {
    stubReads(CONVERSATION)
    await mount(A_THREAD)
    await bodyArrives()

    expect(screen.queryByTestId('planner-preview-remarks')).not.toBeInTheDocument()
  })
})

describe('the remarks', () => {
  it('shows a task’s remarks below its body', async () => {
    stubReads(TASK)
    await mount(A_TASK)
    await bodyArrives()

    const section = screen.getByTestId('planner-preview-remarks')
    expect(section).toHaveTextContent('Remarks')
    expect(screen.getByTestId('planner-preview-remarks-text')).toHaveTextContent('2027-01-02 green')
  })

  it('states the absence of remarks rather than dropping the section', async () => {
    stubReads(TASK_WITHOUT_REMARKS)
    await mount({ kind: 'task', id: 13 })
    await bodyArrives()

    expect(screen.getByTestId('planner-preview-remarks')).toBeInTheDocument()
    expect(screen.getByTestId('planner-preview-no-remarks')).toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-remarks-text')).not.toBeInTheDocument()
  })

  it('is not part of a specification', async () => {
    stubReads(SPECIFICATION)
    await mount(DOCUMENTATION)
    await bodyArrives()

    expect(screen.queryByTestId('planner-preview-remarks')).not.toBeInTheDocument()
  })
})

describe('a refused read', () => {
  it('paints the refusal instead of an empty node', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 422,
            json: async () => ({ detail: 'this workspace does not hold that node' }),
          }) as unknown as Response,
      ),
    )
    await mount(A_TASK)

    const refusal = await waitFor(() => screen.getByTestId('planner-preview-refused'))
    expect(refusal).toHaveAttribute('role', 'alert')
    expect(refusal).toHaveTextContent('this workspace does not hold that node')

    // The refusal stands in for the node: no empty head, no body, and a task's
    // remarks never claim their own absence when the read was refused.
    expect(screen.queryByTestId('planner-preview-head')).not.toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-body')).not.toBeInTheDocument()
    expect(screen.queryByTestId('planner-preview-no-remarks')).not.toBeInTheDocument()
  })
})

describe('in the shell', () => {
  it('sits in the preview pane, under the head of the chosen node', async () => {
    stubReads(SPECIFICATION)
    choose(DOCUMENTATION)
    await act(async () => {
      render(
        <Providers>
          <PlannerView />
        </Providers>,
      )
    })
    await bodyArrives()

    expect(screen.getByTestId('planner-preview-pane')).toContainElement(
      screen.getByTestId('planner-preview'),
    )
  })

  it('re-reads the chosen node on a return, so the head cannot go stale', async () => {
    // The node read answers twice: the state the tab was left on, then the state a
    // finished run left behind. The tree always carries the finished state.
    let nodeReads = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/api/planner/node')) {
          nodeReads += 1
          const state = nodeReads === 1 ? 'on_going' : 'done'
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...TASK, state }),
          } as unknown as Response
        }
        return { ok: true, status: 200, json: async () => TREE_PAYLOAD } as unknown as Response
      }),
    )

    choose(A_TASK)
    await act(async () => {
      render(
        <Providers>
          <PlannerView />
        </Providers>,
      )
    })
    await waitFor(() => {
      expect(screen.getByTestId('planner-preview-marker')).toHaveTextContent('On going')
    })

    // Leaving and coming back is the moment the screen is read again.
    await act(async () => {
      useSessionStore.setState({ activeView: 'planner' })
    })

    await waitFor(() => {
      expect(screen.getByTestId('planner-preview-marker')).toHaveTextContent('Done')
    })
  })
})
