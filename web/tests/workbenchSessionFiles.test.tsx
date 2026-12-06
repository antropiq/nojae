import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { WorkBenchView } from '../src/features/workbench/WorkBenchView'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore } from '../src/store/workspace'
import { SESSION_FILES_POLL_MS } from '../src/store/session-files'
import type { FsSessionFilesPayload, FsStatusEntry } from '../src/shared/api/schema/fs'
import { resetChat } from './support/chat-harness'

// ---------------------------------------------------------------------------
// The session's file list: the control at the far right of the WorkBench's status
// strip, and the floating panel it opens.
//
// What is asserted here is the contract, not the pixels: that the panel is shut
// until it is clicked, that a created file and a modified one are told apart, that
// the count and the rows are one answer, and that the read is asked again while a
// session runs and not while one does not. The panel's look stays an e2e concern.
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

/** `count` created paths, so a case can hold a list longer than the panel's room. */
function oneTo(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `f${index}.py`)
}

/** The requests the screen made, in order. */
let asked: string[] = []

/** The route's answer; the next read of it picks up whatever this holds. */
let answer = payload()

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
  useSessionStore.setState({ dockCollapsed: true, leftColumnHidden: false, focusView: 'normal' })
  useChatStore.setState({ phase: 'idle', lotActive: false })
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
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

// The count has to keep up while a turn writes to disk: a reply that creates four
// files is worth seeing without opening the Editor. The clock is the fake one
// throughout, and what is read is the requests the screen was handed.
describe('the read follows the session', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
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
})
