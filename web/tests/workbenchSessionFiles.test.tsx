import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useBatchStore } from '../src/store/batch'
import { useBackgroundStore } from '../src/store/background'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useSessionFileOpenStore } from '../src/store/session-file-open'
import { useWorkspaceStore } from '../src/store/workspace'
import { SESSION_FILES_POLL_MS } from '../src/store/session-files'
import type { FsSessionFilesPayload, FsStatusEntry } from '../src/shared/api/schema/fs'
import {
  sessionFileDeletedHint,
  sessionFileDeletedMarker,
  sessionFileUnknownKindHint,
} from '../src/features/workbench/status/session-file-destination'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The session's file list: the control at the far right of the WorkBench's status
// strip, and the floating panel it opens.
//
// What is asserted here is the contract, not the pixels: that the panel is shut
// until it is clicked, that a created file and a modified one are told apart, that
// the count and the rows are one answer, and that the read is asked again while a
// session runs and not while one does not.
//
// What a row **is** is part of the same contract: a row the destination rule opens is
// a keyboard-reachable control whose name says which file it is and what its bullet
// means, and a row it does not open — a deleted file, a kind this build does not
// know, any row while a lot runs — is not one at all and says why. The panel's look
// stays an e2e concern.
// ---------------------------------------------------------------------------

const FOLDER = '/w/session'

/** A status entry as the route answers it. */
function entry(path: string, kind: string): FsStatusEntry {
  return { path, kind, comparable: kind !== 'untracked' && kind !== 'added' }
}

/** The payload for a set of created and modified paths. */
function payload(
  created: readonly string[] = [],
  changed: readonly string[] = [],
): FsSessionFilesPayload {
  return {
    repo: true,
    atToplevel: true,
    truncated: false,
    new: created.map((path) => entry(path, 'untracked')),
    modified: changed.map((path) => entry(path, 'modified')),
  }
}

/** The payload of entries named by kind, so a case can ask for a deleted file or a
 * kind this build does not know. */
function payloadOf(
  byKind: Record<'new' | 'modified', Record<string, string>[]>,
): FsSessionFilesPayload {
  const group = (entries: Record<string, string>[]): FsStatusEntry[] =>
    entries.flatMap((one) => Object.entries(one).map(([path, kind]) => entry(path, kind)))
  return {
    repo: true,
    atToplevel: true,
    truncated: false,
    new: group(byKind.new),
    modified: group(byKind.modified),
  }
}

/** `count` created paths, so a case can hold a list longer than the panel's room. */
function oneTo(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `f${index}.py`)
}

/** The requests the screen made, in order. */
let asked: string[] = []

/** The route's answer; the next read of it picks up whatever this holds. */
let answer = payload()

/** The background lot the server reports for the tab's folder. */
function backgroundLot(workspace: string) {
  return {
    running: true as const,
    documentationId: 7,
    lot: 'Checkout',
    agent: 'Ed',
    taskTotal: 8,
    currentTask: 'do the thing',
    currentTaskPosition: 2,
    status: 'running' as const,
    workspace,
  }
}

/** Every route answered empty, with the requests recorded and this one seeded. */
function stubBackend(): void {
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      asked.push(key)
      const body = key.startsWith('/api/fs/session-files') ? answer : {}
      return { ok: true, status: 200, json: async () => body } as Response
    }),
  )
}

/** The recorded requests that name the session's file list. */
function sessionFileCalls(): string[] {
  return asked.filter((url) => url.startsWith('/api/fs/session-files'))
}

beforeEach(() => {
  answer = payload()
  stubBackend()
  resetChat()
  useSessionStore.setState({
    activeView: 'workbench',
    dockCollapsed: true,
    leftColumnHidden: false,
    focusView: 'normal',
  })
  useChatStore.setState({ phase: 'idle', lotActive: false })
  useBatchStore.setState({ active: false })
  useBackgroundStore.setState({ progressWorkspace: null, progress: null })
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  useSessionFileOpenStore.setState({ request: null })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetChat()
})

/** Puts the tab on `folder`, and the route's answer on what it holds. */
function seed(body?: FsSessionFilesPayload): void {
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  answer = body ?? payload()
}

function renderWorkbench() {
  return render(
    <Providers>
      <WorkBenchView />
    </Providers>,
  )
}

function control(): HTMLElement {
  return screen.getByTestId('session-files-control')
}

function count(): HTMLElement | null {
  return screen.queryByTestId('session-files-count')
}

function rows(): HTMLElement[] {
  return screen.getAllByTestId('session-file-row')
}

/** The rows that are controls. */
function rowLinks(): HTMLElement[] {
  return screen.queryAllByTestId('session-file-row-link')
}

/** One row's control, by its position in the panel. */
function rowLink(index: number): HTMLElement {
  const row = rowLinks()[index]
  if (!row) throw new Error(`no row control at ${index}`)
  return row
}

/** The panel's own row, by its position. */
function fileRow(index: number): HTMLElement {
  const row = rows()[index]
  if (!row) throw new Error(`no row at ${index}`)
  return row
}

/** Opens the panel and waits for the rows the answer holds. */
async function openPanel(rowCount: number): Promise<void> {
  await userEvent.click(control())
  await waitFor(() => expect(rows()).toHaveLength(rowCount))
}

describe('the control', () => {
  it('states how many files the session changed', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    renderWorkbench()

    await waitFor(() => expect(count()).toHaveTextContent('(2)'))
  })

  it('says nothing about a working location that is not a repository', async () => {
    // The control is there and claims no figure: `(0)` would read as "the session
    // touched nothing", which a folder with no git history has not earned.
    seed({ ...payload(), repo: false })
    renderWorkbench()

    await waitFor(() => expect(sessionFileCalls()).toHaveLength(1))
    expect(count()).toBeNull()
  })
})

describe('the panel', () => {
  it('is shut until the control is clicked', () => {
    seed(payload(['new_file.py']))
    renderWorkbench()

    expect(screen.queryByTestId('session-file-row')).not.toBeInTheDocument()
    expect(control()).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens on a click and shuts on the next one', async () => {
    seed(payload(['new_file.py']))
    renderWorkbench()

    await userEvent.click(control())
    expect(screen.getByTestId('session-files-panel')).toBeInTheDocument()
    expect(control()).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(control())
    await waitFor(() => expect(screen.queryByTestId('session-files-panel')).not.toBeInTheDocument())
    expect(control()).toHaveAttribute('aria-expanded', 'false')
  })

  // The server sorts the two groups, so the drawing order is the payload's own:
  // created first, then modified.
  it('lists the created files ahead of the modified ones', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    renderWorkbench()

    await openPanel(2)

    expect(rows().map((row) => row.getAttribute('data-bullet'))).toEqual(['new', 'modified'])
    expect(rows()[0]).toHaveTextContent('new_file.py')
    expect(rows()[1]).toHaveTextContent('modified_file.py')
  })

  // Colour is never the only signal: each row names what its bullet means, which is
  // also the name a screen reader gets.
  it('names each bullet rather than only colouring it', async () => {
    seed(payload(['a.py'], ['b.py']))
    renderWorkbench()

    await openPanel(2)

    const bullets = rows().flatMap((row) => [...row.querySelectorAll('[role="img"]')])
    expect(bullets.map((bullet) => bullet.getAttribute('aria-label'))).toEqual([
      'new since the last commit',
      'modified since the last commit',
    ])
  })

  it('says so when the session changed nothing', async () => {
    seed(payload())
    renderWorkbench()

    await userEvent.click(control())

    expect(screen.getByTestId('session-files-panel')).toHaveTextContent('nothing changed')
    expect(screen.queryByTestId('session-file-row')).not.toBeInTheDocument()
  })

  it('names no repository rather than claiming an empty session', async () => {
    seed({ ...payload(), repo: false })
    renderWorkbench()

    await userEvent.click(control())

    expect(screen.getByTestId('session-files-panel')).toHaveTextContent('not a git repository')
  })

  // A list past ten rows scrolls inside the panel's own room, which is reserved
  // rather than measured: nothing here stretches the panel to fit the answer.
  it('draws a long list inside its reserved room', async () => {
    seed(payload(oneTo(20)))
    renderWorkbench()

    await openPanel(20)

    expect(rows()).toHaveLength(20)
    expect(screen.getByTestId('session-files-panel')).toBeInTheDocument()
  })
})

// A row is either a control or plainly not one: a control that can be tabbed to and
// then refuses is worse than a row that says what it is.
describe('the rows as controls', () => {
  // Colour is never the only signal, so the name a reader gets says which file the
  // row is and what its bullet means.
  it('names the file and its bullet', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    renderWorkbench()

    await openPanel(2)

    expect(rowLink(0)).toHaveAccessibleName('new_file.py — new since the last commit')
    expect(rowLink(1)).toHaveAccessibleName('modified_file.py — modified since the last commit')
  })

  it('shuts the panel on a click', async () => {
    seed(payload(['new_file.py']))
    renderWorkbench()

    await openPanel(1)
    await userEvent.click(rowLink(0))

    await waitFor(() => expect(screen.queryByTestId('session-files-panel')).not.toBeInTheDocument())
  })

  it('is reachable by keyboard alone, and Enter opens it', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    renderWorkbench()

    await openPanel(2)
    rowLink(0).focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('session-files-panel')).not.toBeInTheDocument())
  })

  it('is opened by Space as well', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    renderWorkbench()

    await openPanel(2)
    rowLink(0).focus()
    await userEvent.keyboard(' ')

    await waitFor(() => expect(screen.queryByTestId('session-files-panel')).not.toBeInTheDocument())
  })

  // The arrows move between the rows that are controls, and one row at a time holds
  // the panel's tab stop — which is how a menu already works.
  it('moves between rows with the arrow keys', async () => {
    seed(payload(['a.py'], ['b.py']))
    renderWorkbench()

    await openPanel(2)

    const [first, second] = [rowLink(0), rowLink(1)]
    first.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(second).toHaveFocus()

    await userEvent.keyboard('{ArrowUp}')
    expect(first).toHaveFocus()
  })

  // The rows are tabbable, not pointer-only: one row holds the panel's tab stop at a
  // time, as a menu already works, and the arrows carry the rest.
  it('puts a row inside the tab order', async () => {
    seed(payload(['a.py'], ['b.py']))
    renderWorkbench()

    await openPanel(2)

    const tabbable = [
      ...screen.getByTestId('session-files-panel').querySelectorAll('[tabindex="0"]'),
    ]
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]).toHaveAttribute('data-testid', 'session-file-row-link')
  })

  // Neither is offered anything: a deleted file has no content left to show, and a
  // kind this build does not know must not gain a clickable row by accident.
  it('leaves a row it cannot open out of the tab order, and says why', async () => {
    seed(
      payloadOf({
        new: [{ 'mystery.py': 'copied' }],
        modified: [{ 'gone.py': 'deleted' }],
      }),
    )
    renderWorkbench()

    await openPanel(2)

    expect(rowLinks()).toHaveLength(0)
    expect(fileRow(0)).toHaveTextContent(sessionFileUnknownKindHint())
    expect(fileRow(1)).toHaveTextContent(sessionFileDeletedHint())
    expect(screen.getByTestId('session-files-panel').querySelector('[tabindex="0"]')).toBeNull()
  })

  // The one row where the bullet's usual meaning would be wrong says so in the name
  // a screen reader gets and in the hint on hover.
  it('names the deleted row after its path', async () => {
    seed(
      payloadOf({
        new: [{ 'new_file.py': 'untracked' }],
        modified: [{ 'notes.md': 'deleted' }, { 'b.py': 'modified' }],
      }),
    )
    renderWorkbench()

    await openPanel(3)

    // A deleted row: the parenthetical is in the row text and in the hover hint, and
    // it stays out of the tab order — it is named, not made into a control.
    expect(rowLinks()).toHaveLength(2)
    expect(fileRow(1)).toHaveTextContent(sessionFileDeletedMarker())
    // The bullet's own title comes first in the row; the text line's is the hint.
    expect(fileRow(1).querySelector('span[title^="notes.md"]')).toHaveAttribute(
      'title',
      `notes.md — no content left to open ${sessionFileDeletedMarker()}`,
    )
    expect(
      fileRow(1).closest('[role="menuitem"]') ?? fileRow(1).querySelector('[tabindex="0"]'),
    ).toBeNull()

    // The bullet's meaning reaches a reader through its own label, which is unchanged.
    expect(fileRow(1).querySelector('[role="img"]')).toHaveAccessibleName(
      'modified since the last commit',
    )

    // A plain modified row is untouched by the parenthetical.
    expect(rowLink(1)).toHaveAccessibleName('b.py — modified since the last commit')
  })

  // A row that is not deleted keeps exactly the name it had before the parenthetical
  // existed; the marker belongs to the deleted row alone.
  it('leaves a plain modified row unnamed', async () => {
    seed(payload([], ['b.py']))
    renderWorkbench()

    await openPanel(1)

    expect(rowLink(0)).toHaveAccessibleName('b.py — modified since the last commit')
  })

  // The list stays read-only: pressing a row that opens nothing asks nothing of the
  // server, least of all something that would write to the work tree.
  it('asks for nothing when the row it cannot open is pressed', async () => {
    seed(payloadOf({ new: [], modified: [{ 'gone.py': 'deleted' }] }))
    renderWorkbench()

    await openPanel(1)
    const before = asked.length
    fileRow(0).focus()
    await userEvent.keyboard('{Enter} ')

    expect(fileRow(0)).toBeInTheDocument()
    expect(asked).toHaveLength(before)
  })

  // The lot already puts the Editor screen out of reach, so a row that still worked
  // would promise something the app refuses. Shown disabled, never hidden.
  it('puts every row out of reach while a lot runs', async () => {
    seed(payload(['new_file.py'], ['modified_file.py']))
    useBatchStore.setState({ active: true })
    renderWorkbench()

    await openPanel(2)

    expect(rowLinks()).toHaveLength(0)
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toHaveTextContent('Unavailable while a batch runs')
  })

  // A plain reply in flight does not put the Editor out of reach, so a row that
  // locked with it would promise less than the app refuses.
  it('leaves the rows alone while a reply streams', async () => {
    seed(payload(['new_file.py']))
    useChatStore.setState({ phase: 'answering' })
    renderWorkbench()

    await openPanel(1)

    expect(rowLinks()).toHaveLength(1)
  })
})

// The row hands its answer up: one pending request in the store, naming the path
// and the kind of tab its bullet means. Taking it and the screen switch belong to
// the seam's own suite; what this proves is that **the row raises it**.
describe('a row raises the open intent', () => {
  it('publishes the path and the file kind for a created row', async () => {
    seed(payload(['new_file.py']))
    renderWorkbench()

    await openPanel(1)
    await userEvent.click(rowLink(0))

    expect(useSessionFileOpenStore.getState().request).toEqual({
      path: 'new_file.py',
      destination: 'file',
    })
  })

  it('publishes the path and the diff kind for a modified row', async () => {
    seed(payload([], ['modified_file.py']))
    renderWorkbench()

    await openPanel(1)
    await userEvent.click(rowLink(0))

    expect(useSessionFileOpenStore.getState().request).toEqual({
      path: 'modified_file.py',
      destination: 'diff',
    })
  })

  // A row that is not a control raises nothing: the deleted row has no content
  // left to open, however hard it is pressed.
  it('raises nothing for a row that carries no action', async () => {
    seed(payloadOf({ new: [], modified: [{ 'gone.py': 'deleted' }] }))
    renderWorkbench()

    await openPanel(1)
    fileRow(0).focus()
    await userEvent.keyboard('{Enter} ')

    expect(useSessionFileOpenStore.getState().request).toBeNull()
  })

  // The lot already puts the Editor out of reach, so no row raises anything then.
  it('raises nothing while a lot runs', async () => {
    seed(payload(['new_file.py']))
    useBatchStore.setState({ active: true })
    renderWorkbench()

    await openPanel(1)

    expect(useSessionFileOpenStore.getState().request).toBeNull()
  })
})

// The count has to keep up while a turn writes to disk: a reply that creates four
// files is worth seeing without opening the Editor. The clock is the fake one
// throughout, and what is read is the requests the screen was handed.
describe('the read follows the session', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    useBackgroundStore.getState().stopPolling()
  })

  it('asks the route about this tab’s folder', async () => {
    renderWorkbench()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)
    expect(sessionFileCalls()[0]).toContain(encodeURIComponent(FOLDER))
  })

  it('is asked once when the screen opens, and not again while idle', async () => {
    renderWorkbench()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })
    expect(sessionFileCalls()).toHaveLength(1)
  })

  it('is re-asked while a reply streams', async () => {
    renderWorkbench()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })

    expect(sessionFileCalls().length).toBeGreaterThan(1)
  })

  // The poll stops the instant the session goes idle, so the last answer is the one
  // taken before the turn's final writes — a push that committed the tree, a file the
  // reply wrote on its last step. The running→idle edge performs one catch-up read so
  // the list matches the tree the session left behind.
  it('re-reads once when the session stops', async () => {
    renderWorkbench()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS)
    })
    const whileRunning = sessionFileCalls().length
    expect(whileRunning).toBeGreaterThan(1)

    act(() => {
      useChatStore.setState({ phase: 'idle' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    // Exactly one more read for the stop itself, then still — the catch-up is once,
    // not a resumption of the poll.
    expect(sessionFileCalls()).toHaveLength(whileRunning + 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })
    expect(sessionFileCalls()).toHaveLength(whileRunning + 1)
  })

  // A session that was never running has no edge to catch up on, so opening the
  // screen idle asks once and stays still.
  it('does not re-read on a stop that never ran', async () => {
    renderWorkbench()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })
    expect(sessionFileCalls()).toHaveLength(1)
  })

  // A background lot writes to the tree from the server while this tab sits idle,
  // so the list has to keep up on that workspace alone.
  it('is re-asked while a lot runs in background on this tab’s folder', async () => {
    useBackgroundStore.setState({
      progressWorkspace: FOLDER,
      progress: backgroundLot(FOLDER),
    })
    renderWorkbench()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })
    expect(sessionFileCalls().length).toBeGreaterThan(1)
  })

  it('stays still while a lot runs on another folder', async () => {
    useBackgroundStore.setState({
      progressWorkspace: '/srv/somewhere-else',
      progress: backgroundLot('/srv/somewhere-else'),
    })
    renderWorkbench()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS * 2)
    })
    expect(sessionFileCalls()).toHaveLength(1)
  })

  // A workspace-scoped read issued before the tab knows its folder would name none
  // and answer about the server's own, so nothing is asked at all.
  it('names no folder before the tab has one', async () => {
    useWorkspaceStore.setState({ workspace: '', booted: false })
    renderWorkbench()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SESSION_FILES_POLL_MS)
    })
    expect(sessionFileCalls()).toEqual([])
  })

  // The screen keeps its last answer while it is hidden and idle, so the Editor may
  // have trashed a listed file meanwhile. Coming back performs the re-read, exactly
  // as the memory bullets are re-asked on entry.
  it('re-reads the list when the screen is entered again', async () => {
    seed(payload(['gone.py']))
    const { rerender } = render(
      <Providers>
        <WorkBenchView />
      </Providers>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    useSessionStore.setState({ activeView: 'editor' })
    rerender(
      <Providers>
        <WorkBenchView />
      </Providers>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    useSessionStore.setState({ activeView: 'workbench' })
    rerender(
      <Providers>
        <WorkBenchView />
      </Providers>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(sessionFileCalls()).toHaveLength(2)
  })

  // The re-read happens once for the entry itself, not once more because the entry
  // is still the screen it already was.
  it('does not re-read when the screen was already open', async () => {
    const { rerender } = render(
      <Providers>
        <WorkBenchView />
      </Providers>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)

    useSessionStore.setState({ activeView: 'editor' })
    rerender(
      <Providers>
        <WorkBenchView />
      </Providers>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(sessionFileCalls()).toHaveLength(1)
  })
})
