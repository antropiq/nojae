// The "Browse for folder" feature, seen as the contracts of spec §6 — the front
// half of each one.
//
// The subject is the bar and the dialog it opens, mounted together: the dialog
// arrives with the control that opens it, so a stand-in would test the wrong
// wiring. What is asserted is behaviour — what is read, what the tab is on, what
// the user is told — never the dialog's size, its scrolling or its styling.
//
// The server's own halves (the deny-list pruning, the drive-top answer, the
// validator's rules) are `tests/test_workspace_browse.py` and the Python
// acceptance suite; here the stub is the server, and the guard is that the front
// reads and adopts exactly what it was given.

import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AppBar } from '../src/features/shell/AppBar'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  IDLE_BATCH,
  IDLE_CHAT,
  type BarBatchState,
  type BarChatState,
} from '../src/shared/domain/bar-state'
import { stubAudioPlayback } from './support/audio-stub'
import {
  answers,
  browseFolder,
  browseLevel,
  stubFolderBrowse,
  workspaceAnswer,
  type BrowseStub,
  type BrowseStubOptions,
} from './support/folder-browse-stub'

// The app's own fake folders, never machine paths.
const ROOT = '/srv/app'
const INSTALLATION = '/srv/nojae'
const LINKED = '/srv/projects'
const NOT_A_DIRECTORY = 'Working location is not an existing directory: /srv/app/current'

/** A folder reached through a link: the walked text is not where it landed. */
const RESOLVED_LINK = `${LINKED}/current`

// One level per folder, as the server would answer it: `projects` is a folder the
// restricted-path rules pruned, so it is not in any listing.
const LEVELS = {
  [ROOT]: browseLevel(ROOT, [browseFolder('/srv/app/app'), browseFolder('/srv/app/current')]),
  '/srv/app/current': browseLevel('/srv/app/current', [browseFolder('/srv/app/current/src')]),
  '/srv/app/app': browseLevel('/srv/app/app', [browseFolder('/srv/app/app/docs', false)]),
  '/srv': browseLevel('/srv', [browseFolder('/srv/app')]),
  '/w': browseLevel('/w', []),
  '/': browseLevel('/', [browseFolder('/srv'), browseFolder('/w')]),
}

const READ_ROUTE = '/api/workspace/browse'
const MOVE_ROUTE = '/api/workspace'

/** The folders the picker asked for, in order. */
function readFolders(stub: { urls: readonly string[] }): string[] {
  return stub.urls
    .filter((url) => url.startsWith(READ_ROUTE))
    .map((url) =>
      decodeURIComponent(new URL(url, 'http://localhost').searchParams.get('folder') ?? ''),
    )
}

function askedFor(stub: { urls: readonly string[] }, route: string): string[] {
  return stub.urls.filter((url) => (url.split('?')[0] ?? '') === route)
}

/** The row names the dialog offered, in the order it listed them. */
function rowNames(): string[] {
  return screen
    .getAllByTestId(/^browse-folder-entry-/)
    .map((row) => row.getAttribute('data-testid')?.slice('browse-folder-entry-'.length) ?? '')
}

/** A move that answers: the resolved folder the server adopted. */
function moveAnswers(resolved = RESOLVED_LINK) {
  return (route: string) =>
    route === MOVE_ROUTE ? workspaceAnswer(resolved, INSTALLATION) : undefined
}

function renderBar(chat: BarChatState = IDLE_CHAT, batch: BarBatchState = IDLE_BATCH) {
  return render(
    <Providers>
      <AppBar activeView="workbench" onSelectView={() => undefined} chat={chat} batch={batch} />
    </Providers>,
  )
}

/** Click a control, and let React land it before the caller reads the result. */
async function click(el: HTMLElement) {
  fireEvent.click(el)
  await act(async () => {})
}

/** The row of a folder shown at the level being walked. */
function rowFor(folder: string): HTMLElement {
  const name = folder.split('/').pop() ?? folder
  return screen.getByTestId(`browse-folder-entry-${name}`)
}

/** The walk's record: which URLs were read, and what was created. */
let reads: BrowseStub = { urls: [], mkdirs: [] }

/** Wait for the picker to have read one level more. */
async function waitForLevel(count: number) {
  await waitFor(() => expect(readFolders(reads)).toHaveLength(count))
}

/** Choose a folder: a click on its row *is* the choice. */
async function chooseFolder(folder: string) {
  await waitFor(() => expect(rowFor(folder)).toBeInTheDocument())
  await click(rowFor(folder))
  await waitFor(() => expect(screen.getByTestId('browse-folder-chosen').textContent).toBe(folder))
}

/** Walk into a folder: the first press chooses it, the next one opens it. */
async function enterFolder(folder: string, level: number) {
  await waitFor(() => expect(rowFor(folder)).toBeInTheDocument())
  await click(rowFor(folder))
  await click(rowFor(folder))
  await waitForLevel(level + 1)
  expect(screen.getByTestId('browse-folder-current').textContent).toBe(folder)
}

/** Stub the picker's read and mount the bar with it. */
function stubAndMount(chat: BarChatState = IDLE_CHAT, batch: BarBatchState = IDLE_BATCH) {
  reads = stubFolderBrowse({ levels: LEVELS })
  renderBar(chat, batch)
  return reads
}

/** Open the dialog from the bar, and wait for the tab's folder to be listed. */
async function openDialog(options: BrowseStubOptions = {}) {
  reads = stubFolderBrowse({ levels: LEVELS, ...options })
  renderBar()
  await click(screen.getByTestId('appbar-location-set'))
  await waitForLevel(1)
  expect(screen.getByTestId('browse-folder-current').textContent).toBe(ROOT)
  return reads
}

/** Choose a folder, then press Apply — the whole move gesture. */
async function applyFolder(folder: string) {
  await chooseFolder(folder)
  await waitFor(() => expect(screen.getByTestId('browse-folder-apply')).toBeEnabled())
  await click(screen.getByTestId('browse-folder-apply'))
}

beforeEach(() => {
  // The bar carries the sound toggle, and jsdom has no media playback.
  stubAudioPlayback()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queryClient.clear()
  useWorkspaceStore.setState({
    workspace: ROOT,
    installation: INSTALLATION,
    loading: false,
    saving: false,
    error: null,
    policy: null,
    policyNote: null,
    poolRefusal: null,
    booted: true,
    lastMove: null,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

// [Contract 1 — the button opens the dialog, and the tab moves only at Apply]
describe('opening the dialog', () => {
  it('stands on the tab’s folder, and changes nothing until Apply', async () => {
    const stub = await openDialog()

    expect(screen.getByTestId('browse-folder-dialog')).toBeInTheDocument()
    // Nothing is chosen by standing somewhere.
    expect(screen.getByTestId('browse-folder-chosen')).toHaveTextContent('No folder chosen yet')
    expect(useWorkspaceStore.getState().workspace).toBe(ROOT)
    // Opening is a read: one level of the tab's folder, and no move was asked for.
    expect(readFolders(stub)).toEqual([ROOT])
    expect(askedFor(stub, MOVE_ROUTE)).toEqual([])
  })
})

// [Contract 2 — Dismiss changes nothing, and issues no state-changing request]
describe('dismissing the dialog', () => {
  it('closes it and asks the server for nothing', async () => {
    const stub = await openDialog()
    // A folder chosen: nothing of it may survive the way out.
    await chooseFolder('/srv/app/current')

    await click(screen.getByTestId('browse-folder-dismiss'))

    await waitFor(() => expect(screen.queryByTestId('browse-folder-dialog')).toBeNull())
    // The browse read may have happened; nothing that could move the tab did.
    expect(askedFor(stub, MOVE_ROUTE)).toEqual([])
    expect(useWorkspaceStore.getState().workspace).toBe(ROOT)
  })
})

// [Contract 3 — Apply adopts the server's resolved answer, never the walked text]
describe('applying a folder', () => {
  it('adopts the resolved form the server answered, and the bar shows it', async () => {
    await openDialog({ other: moveAnswers() })

    await applyFolder('/srv/app/current')

    // The walked path was `/srv/app/current`; what was adopted is where it is.
    expect(useWorkspaceStore.getState().workspace).toBe(RESOLVED_LINK)
    await waitFor(() =>
      expect(screen.getByTestId('appbar-location-field')).toHaveTextContent(RESOLVED_LINK),
    )
    await waitFor(() => expect(screen.queryByTestId('browse-folder-dialog')).toBeNull())
  })
})

// [Contract 4 — a refusal leaves the tab where it was, and says why]
describe('applying a folder the server refuses', () => {
  it('keeps the dialog open, moves nothing, and shows the server’s sentence', async () => {
    const stub = await openDialog({
      other: (route) =>
        route === MOVE_ROUTE ? answers({ detail: NOT_A_DIRECTORY }, 422) : undefined,
    })

    await applyFolder('/srv/app/current')

    // The move was asked for once, and its verdict is the server's own words.
    await waitFor(() => expect(askedFor(stub, MOVE_ROUTE)).toHaveLength(1))
    // The dialog is still standing: a refusal is an answer, not a close.
    expect(useWorkspaceStore.getState().workspace).toBe(ROOT)
    expect(screen.getByTestId('browse-folder-dialog')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('browse-folder-message')).toHaveTextContent(NOT_A_DIRECTORY),
    )
  })
})

// [Contract 5 — the button and Apply are inert while this tab is busy]
describe('a busy tab cannot move', () => {
  it('the entry button is disabled while a reply streams, and opens nothing', async () => {
    const stub = stubAndMount({ phase: 'answering' })

    await waitFor(() => expect(screen.getByTestId('appbar-location-set')).toBeDisabled())
    // Inert, not hidden: the control stays on screen with its explanation.
    const before = stub.urls.length
    await click(screen.getByTestId('appbar-location-set'))
    expect(screen.queryByTestId('browse-folder-dialog')).toBeNull()
    // The bar's own boot reads happened; opening the dialog asked for nothing.
    expect(stub.urls).toHaveLength(before)
  })

  it('and while a lot runs', async () => {
    stubAndMount(IDLE_CHAT, { active: true, status: 'running' })

    await waitFor(() => expect(screen.getByTestId('appbar-location-set')).toBeDisabled())
  })

  // The dialog's half: with nothing chosen there is no target to move to.
  it('Apply waits for a chosen folder', async () => {
    await openDialog()

    expect(screen.getByTestId('browse-folder-apply')).toBeDisabled()
  })

  // The dialog's half: a move in flight cannot be asked for twice.
  it('Apply is inert while the move is in flight', async () => {
    let release: (() => void) | undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const stub = await openDialog({
      other: async (route) => {
        if (route !== MOVE_ROUTE) return undefined
        await held
        return workspaceAnswer(RESOLVED_LINK, INSTALLATION)
      },
    })

    await chooseFolder('/srv/app/current')
    await click(screen.getByTestId('browse-folder-apply'))

    // The move is on its way, so the verb cannot be pressed again.
    await waitFor(() => expect(screen.getByTestId('browse-folder-apply')).toBeDisabled())
    expect(askedFor(stub, MOVE_ROUTE)).toHaveLength(1)

    release?.()
    await waitFor(() => expect(useWorkspaceStore.getState().workspace).toBe(RESOLVED_LINK))
  })
})

// [Contract 6 — going up is possible past the starting folder, to the drive top]
describe('walking up', () => {
  it('reads the folder above all the way to the drive top', async () => {
    const stub = await openDialog()

    for (const folder of ['/srv', '/']) {
      await click(screen.getByTestId('browse-folder-up'))
      await waitFor(() =>
        expect(screen.getByTestId('browse-folder-current').textContent).toBe(folder),
      )
    }

    // Above the folder the tab started on, up to the top of the drive.
    expect(readFolders(stub)).toEqual([ROOT, '/srv', '/'])
    // The drive top answers itself as its parent, so Up stops there.
    expect(screen.getByTestId('browse-folder-up')).toBeDisabled()
  })
})

// [Contract 7 — one level per request]
describe('the walk reads one level at a time', () => {
  it('opening a folder asks for that folder, and for nothing deeper', async () => {
    const stub = await openDialog()

    await enterFolder('/srv/app/current', 1)

    expect(readFolders(stub)).toEqual([ROOT, '/srv/app/current'])
    // Nothing asked for a whole tree: no Editor read joined the walk.
    expect(stub.urls.filter((url) => url.startsWith('/api/fs/'))).toEqual([])
  })
})

// [Contract 8 — the listing is what the server returned, and nothing else]
describe('the listing is the server’s answer', () => {
  it('offers only the rows the read returned', async () => {
    await openDialog()

    await waitFor(() => expect(screen.getByTestId('browse-folder-entry-app')).toBeInTheDocument())
    expect(rowNames()).toEqual(['app', 'current'])
    // A folder the server pruned is not there to be offered, entered or chosen.
    expect(screen.queryByTestId('browse-folder-entry-projects')).toBeNull()
    expect(screen.queryByTestId('browse-folder-entry-.git')).toBeNull()
  })

  // The dialog holds no folder of its own: the only rows it can choose are the
  // ones the read returned. Which of them the server withholds is its rule.
  it('chooses only a row the read returned', async () => {
    const stub = await openDialog({ other: moveAnswers() })

    await applyFolder('/srv/app/app')

    await waitFor(() => expect(useWorkspaceStore.getState().workspace).toBe(RESOLVED_LINK))
    expect(readFolders(stub)).toEqual([ROOT])
  })
})

// [Create folder — a nameable row, created at Enter, and chosen]
describe('creating a folder from the picker', () => {
  it('adds a nameable row, and Enter creates the folder and chooses it', async () => {
    const stub = await openDialog()

    await click(screen.getByTestId('browse-folder-create'))
    const field = await screen.findByTestId('browse-folder-new-name')
    await userEvent.type(field, 'delta')
    await userEvent.keyboard('{Enter}')

    // One creation, in the level being shown, with the typed name.
    await waitFor(() => expect(stub.mkdirs).toEqual([{ folder: ROOT, name: 'delta' }]))
    // The new folder becomes the chosen one; the row is done with.
    await waitFor(() =>
      expect(screen.getByTestId('browse-folder-chosen').textContent).toBe(`${ROOT}/delta`),
    )
    expect(screen.queryByTestId('browse-folder-new-entry')).toBeNull()
  })

  it('refuses a name another entry already holds, and asks the server for nothing', async () => {
    const stub = await openDialog()

    await click(screen.getByTestId('browse-folder-create'))
    const field = await screen.findByTestId('browse-folder-new-name')
    await userEvent.type(field, 'app')
    await userEvent.keyboard('{Enter}')

    await waitFor(() =>
      expect(screen.getByTestId('browse-folder-message')).toHaveTextContent(
        'Folder already exists: app',
      ),
    )
    expect(stub.mkdirs).toEqual([])
    // The refusal chose nothing.
    expect(screen.getByTestId('browse-folder-chosen')).toHaveTextContent('No folder chosen yet')
  })

  // The stub's own fake filesystem says the name is free; the server on disk
  // knows better, and its 409 must land in the dialog's reserved line.
  it('shows the server’s refusal when the name is taken on disk', async () => {
    await openDialog({
      other: (route) =>
        route === '/api/workspace/mkdir'
          ? answers({ detail: 'Folder already exists: delta' }, 409)
          : undefined,
    })

    await click(screen.getByTestId('browse-folder-create'))
    const field = await screen.findByTestId('browse-folder-new-name')
    await userEvent.type(field, 'delta')
    await userEvent.keyboard('{Enter}')

    await waitFor(() =>
      expect(screen.getByTestId('browse-folder-message')).toHaveTextContent(
        'Folder already exists: delta',
      ),
    )
    // A refusal leaves the row ready to modify, and chooses nothing.
    expect(screen.getByTestId('browse-folder-new-entry')).toBeInTheDocument()
    expect(screen.getByTestId('browse-folder-chosen')).toHaveTextContent('No folder chosen yet')
  })

  it('Dismiss after starting a creation creates nothing', async () => {
    const stub = await openDialog()

    await click(screen.getByTestId('browse-folder-create'))
    await screen.findByTestId('browse-folder-new-name')
    await click(screen.getByTestId('browse-folder-dismiss'))

    await waitFor(() => expect(screen.queryByTestId('browse-folder-dialog')).toBeNull())
    expect(stub.mkdirs).toEqual([])
  })
})

// [The location label — read-only, and it shows where this tab works]
describe('the location label', () => {
  it('shows the tab’s folder and takes no typed edit', async () => {
    stubFolderBrowse({ levels: LEVELS })
    renderBar()

    const label = screen.getByTestId('appbar-location-field')
    await waitFor(() => expect(label).toHaveTextContent(ROOT))
    // A label, not a field: there is nothing to type into.
    expect(label.querySelector('input')).toBeNull()

    await userEvent.type(label, '/srv/elsewhere')
    expect(useWorkspaceStore.getState().workspace).toBe(ROOT)
    expect(screen.getByTestId('appbar-location-field')).toHaveTextContent(ROOT)
  })
})
