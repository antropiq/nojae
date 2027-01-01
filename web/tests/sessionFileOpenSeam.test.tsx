import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// Both Monaco surfaces are replaced before either module loads, as every other pane
// suite does: a real Monaco wants a browser, and what these cases assert is the
// handoff — which tab the intent produces — not what Monaco draws. The xterm
// emulator the Editor view mounts is stubbed the same way (a real one needs a
// browser too), and the ResizeObserver the tree asks for is stubbed with it.
vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: () => null,
}))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({
  MonacoDiffViewer: () => null,
}))
vi.mock(
  '@xterm/xterm',
  async () => (await import('./support/terminal-harness')).fakeXterm.modules.xterm,
)
vi.mock(
  '@xterm/addon-fit',
  async () => (await import('./support/terminal-harness')).fakeXterm.modules.fit,
)
vi.mock(
  '@xterm/addon-web-links',
  async () => (await import('./support/terminal-harness')).fakeXterm.modules.links,
)
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
// Loaded at collection, before any case or hook is timed: the lazy Editor's first
// transform is several seconds of Vite work, and a `beforeAll` would merely move that
// cost under the hook's own clock.
import '../src/features/editor/EditorView'
import { queryClient } from '../src/app/query-client'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'
import { useSessionStore } from '../src/store/session'
import { useSessionFileOpenStore } from '../src/store/session-file-open'
import { useWorkspaceStore } from '../src/store/workspace'
import { stubAudioPlayback } from './support/audio-stub'
import { resetChat } from './support/chat-harness'
import { resetTree, stubTreeRoutes, type RecordedCall } from './support/tree-harness'
import { useEditorStore } from '../src/store/editor'
import type { FsSessionFilesPayload, FsStatusEntry } from '../src/shared/api/schema/fs'

// ---------------------------------------------------------------------------
// The seam between the two screens: a row of the session's file list raises one
// "open this changed file" request, the shell switches the screen through its one
// owner of mounting, and the Editor takes it — once — into a buffer tab or a diff
// tab, which ends active.
//
// The panel's rows themselves are the session-files suite's; here it is only the
// gesture's promise: one tab of the right kind, focused rather than re-read when it
// is already open, the Editor's own refusal standing in for any second opinion.
// ---------------------------------------------------------------------------

const FOLDER = '/w/seam'

/** A status entry as the route answers it. */
function entry(path: string, kind: string): FsStatusEntry {
  return { path, kind, comparable: kind !== 'untracked' && kind !== 'added' }
}

/** The payload for a set of created and modified paths. */
function payload(created: readonly string[], changed: readonly string[]): FsSessionFilesPayload {
  return {
    repo: true,
    atToplevel: true,
    truncated: false,
    new: created.map((path) => entry(path, 'untracked')),
    modified: changed.map((path) => entry(path, 'modified')),
  }
}

/** The requests the app made, in order. */
let asked: string[] = []

function stubBackend(): void {
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      asked.push(key)
      let body: unknown
      if (key.startsWith('/api/fs/session-files')) {
        body = payload(['new_file.py'], ['modified_file.py'])
      } else if (key.startsWith('/api/config')) {
        body = {
          models: [{ id: 1, name: 'llama-3.1-8b', serverId: 8, serverName: 'lab' }],
          store: { usable: true, sentence: null },
        }
      } else if (key.startsWith('/api/agents')) {
        body = { agents: [] }
      } else if (key.startsWith('/api/workspace')) {
        body = { workspace: FOLDER, default: FOLDER, policy: null, hubs: {} }
      } else if (key.startsWith('/api/fs/tree')) {
        // The Editor's tree read, once the lazy subtree mounts: a real listing, or
        // a late tree fetch would answer this stub's empty shape and reject on it.
        body = {
          path: '',
          workspace: FOLDER,
          entries: [{ name: 'new_file.py', path: 'new_file.py', dir: false, size: 4, mtime: 1000 }],
          truncated: false,
        }
      } else if (key.startsWith('/api/fs/')) {
        // The Editor's own reads appear once the lazy subtree mounts: the shape
        // resolves rather than rejects.
        body = {}
      } else {
        body = {
          status: 'ok',
          requiresAuth: false,
          boot: {
            host: '127.0.0.1',
            llmDebug: false,
            networkMaxRetry: 3,
            networkWaitFor: 5,
            lastSentMessageBuffer: 200,
            port: 8001,
            https: false,
          },
          certificate: { expiresOn: null, daysLeft: null, warning: null },
        }
      }
      return { ok: true, status: 200, json: async () => body } as Response
    }),
  )
}

beforeEach(() => {
  stubBackend()
  resetChat()
  stubAudioPlayback()
  window.localStorage.clear()
  useSessionStore.setState({ activeView: 'workbench' })
  useChatStore.setState({ phase: 'idle', lotActive: false })
  useBatchStore.setState({ active: false })
  useWorkspaceStore.setState({ workspace: FOLDER, booted: true })
  useSessionFileOpenStore.setState({ request: null })
  recordRequests()
})

afterEach(() => {
  cleanup()
  stopRecording?.()
  stopRecording = null
  vi.unstubAllGlobals()
  window.localStorage.clear()
  queryClient.clear()
  resetChat()
})

function renderShell() {
  return render(
    <Providers>
      <App />
    </Providers>,
  )
}

/** Opens the session file list's panel. */
async function openPanel(): Promise<void> {
  await userEvent.click(screen.getByTestId('session-files-control'))
  await waitFor(() => expect(screen.getAllByTestId('session-file-row')).not.toHaveLength(0))
}

/** The panel's row control for a path. */
function rowLink(path: string): HTMLElement {
  const row = screen
    .getAllByTestId('session-file-row')
    .find((one) => one.textContent?.includes(path))
  const link = row?.querySelector('[data-testid="session-file-row-link"]')
  if (!(link instanceof HTMLElement)) throw new Error(`no row control for ${path}`)
  return link
}

/** Every request the panel published, in order — the gesture's own promise, kept
 * apart from the Editor taking it. The row's click mounts the lazy Editor, whose
 * effect takes the request as soon as it is visible, so the pending field is read
 * here rather than after the click. */
let raised: { path: string; destination: string }[] = []
let stopRecording: (() => void) | null = null

/** Records what the panel publishes from here on, and drops any earlier recording. */
function recordRequests(): void {
  stopRecording?.()
  raised = []
  stopRecording = useSessionFileOpenStore.subscribe((state, previous) => {
    if (state.request && state.request !== previous.request) raised.push(state.request)
  })
}

/** How many recorded reads asked for this file (buffer or diff, alike). */
function readsOf(calls: readonly RecordedCall[], path: string): number {
  return calls.filter(
    (call) =>
      (call.url.split('?')[0] === '/api/fs/file' || call.url.split('?')[0] === '/api/fs/diff') &&
      call.url.includes(encodeURIComponent(path)),
  ).length
}

/** The recorded reads of one of these suites, stubbed through the tree harness. */
let editorCalls: RecordedCall[] = []
const editorStore = () => useEditorStore.getState()

// The gesture, end to end through the shell: the row raises, the store carries, the
// screen switches. The Editor's own taking of the request is not part of it.
describe('the open intent, from the row to the store', () => {
  it('switches to the Editor, and publishes one request naming path and kind', async () => {
    renderShell()
    await openPanel()

    await userEvent.click(rowLink('modified_file.py'))

    expect(useSessionStore.getState().activeView).toBe('editor')
    expect(raised).toEqual([{ path: 'modified_file.py', destination: 'diff' }])
    // The Editor tab is selected, exactly as a tab click leaves it.
    expect(screen.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'true')
  })

  // The bullet decides the kind of tab: green asks for the file, amber for its diff.
  it('asks for the file on a green row and for the diff on an amber one', async () => {
    renderShell()
    await openPanel()

    await userEvent.click(rowLink('new_file.py'))

    await act(async () => {
      useSessionStore.getState().setActiveView('workbench')
    })
    await openPanel()
    await userEvent.click(rowLink('modified_file.py'))

    expect(raised).toEqual([
      { path: 'new_file.py', destination: 'file' },
      { path: 'modified_file.py', destination: 'diff' },
    ])
  })

  // The panel is a popover closing; the list behind the control is not thrown away.
  it('closes the panel and leaves the list standing', async () => {
    renderShell()
    await openPanel()
    await userEvent.click(rowLink('new_file.py'))

    await waitFor(() => expect(screen.queryByTestId('session-files-panel')).not.toBeInTheDocument())
    await act(async () => {
      useSessionStore.getState().setActiveView('workbench')
    })
    await waitFor(() =>
      expect(screen.getByTestId('session-files-control')).toHaveTextContent('(2)'),
    )
    // The WorkBench is the visible screen again, exactly as before.
    expect(screen.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'true')
    await openPanel()
    expect(screen.getAllByTestId('session-file-row')).toHaveLength(2)
  })

  // One request at a time: a second click on another row replaces the pending one.
  it('replaces a pending request with the newest click', async () => {
    useSessionFileOpenStore.setState({ request: { path: 'a.py', destination: 'file' } })

    act(() => {
      useSessionFileOpenStore.getState().requestOpen('b.py', 'diff')
    })

    expect(useSessionFileOpenStore.getState().request).toEqual({
      path: 'b.py',
      destination: 'diff',
    })
  })

  // The intent carries no route and no browser tab: the app has no router by design
  // and the screen is one field of state.
  it('touches no URL', async () => {
    const hrefBefore = window.location.href
    renderShell()
    await openPanel()

    await userEvent.click(rowLink('new_file.py'))

    expect(window.location.href).toBe(hrefBefore)
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('')
  })

  // The click is read-only: nothing that would write to the work tree is issued.
  it('writes nothing to the work tree', async () => {
    renderShell()
    await openPanel()

    await userEvent.click(rowLink('new_file.py'))

    const mutating = asked.filter(
      (url) =>
        url.startsWith('/api/fs/save') ||
        url.startsWith('/api/fs/write') ||
        url.includes('/api/git/'),
    )
    expect(mutating).toEqual([])
  })
})

// The seam is take-once state: once the Editor has taken the request, a re-render
// or a remount does not replay it.
describe('the seam as state', () => {
  it('hands out the pending request once, then nothing', () => {
    useSessionFileOpenStore.getState().requestOpen('a.py', 'file')

    expect(useSessionFileOpenStore.getState().takeOpenRequest()).toEqual({
      path: 'a.py',
      destination: 'file',
    })
    expect(useSessionFileOpenStore.getState().takeOpenRequest()).toBeNull()
    expect(useSessionFileOpenStore.getState().request).toBeNull()
  })

  it('takes nothing when no request is pending', () => {
    expect(useSessionFileOpenStore.getState().takeOpenRequest()).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The Editor's side: the pane that becomes visible takes the pending request once
// and opens it as the intent says. The whole shell mounts, so these cases stub the
// fs routes through the tree harness (which answers the Editor's reads) rather
// than the fetch stub above.
// ---------------------------------------------------------------------------

const EDITOR_FOLDER = '/work/demo'

function renderEditorShell(): void {
  editorCalls = stubTreeRoutes()
  resetTree(EDITOR_FOLDER)
  resetChat()
  stubAudioPlayback()
  window.localStorage.clear()
  useSessionStore.setState({ activeView: 'workbench' })
  useChatStore.setState({ phase: 'idle', lotActive: false })
  useBatchStore.setState({ active: false })
  useWorkspaceStore.setState({ workspace: EDITOR_FOLDER, booted: true })
  useSessionFileOpenStore.setState({ request: null })
}

/** The shell mounted over the stubs above: `resetTree` cleared the cache, and only
 * the mount makes the pane watch again. */
function mountEditorShell(): void {
  renderShell()
}

describe('the Editor takes the intent', () => {
  it('a green row ends with exactly one file tab, active', async () => {
    renderEditorShell()
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))

    await waitFor(() => expect(editorStore().open).toHaveLength(1))
    expect(editorStore().open[0]).toMatchObject({ kind: 'file', path: 'new_file.py' })
    expect(editorStore().active).toBe('new_file.py')
    expect(useSessionStore.getState().activeView).toBe('editor')
    expect(useSessionFileOpenStore.getState().request).toBeNull()
  })

  it('an amber row ends with exactly one diff tab, active', async () => {
    renderEditorShell()
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('modified_file.py', 'diff'))

    await waitFor(() => expect(editorStore().open).toHaveLength(1))
    expect(editorStore().open[0]).toMatchObject({ kind: 'diff', path: 'modified_file.py' })
    expect(editorStore().active).toBe('diff:modified_file.py')
    expect(useSessionStore.getState().activeView).toBe('editor')
  })

  // The append-or-focus rule: a tab of that path and that same kind is focused, not
  // re-read, and no second one is created — however many times the row is clicked.
  it('a second click on the same row focuses the tab and reads nothing again', async () => {
    renderEditorShell()
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))
    await waitFor(() => expect(editorStore().open).toHaveLength(1))
    const reads = readsOf(editorCalls, 'new_file.py')

    act(() => editorStore().updateText('new_file.py', 'mine\n'))
    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))

    await waitFor(() => expect(editorStore().open).toHaveLength(1))
    expect(editorStore().active).toBe('new_file.py')
    expect(readsOf(editorCalls, 'new_file.py')).toBe(reads)
    // The unsaved edit survived the second open, untouched.
    expect(editorStore().recordFor('new_file.py')?.text).toBe('mine\n')
    expect(editorStore().recordFor('new_file.py')?.dirty).toBe(true)
  })

  it('nothing else moves: other tabs stay where they were, dirty ones included', async () => {
    renderEditorShell()
    mountEditorShell()
    await act(async () => {
      await editorStore().openFile('src/a.py')
    })
    act(() => editorStore().updateText('src/a.py', 'mine\n'))

    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))
    await waitFor(() => expect(editorStore().open).toHaveLength(2))

    expect(editorStore().active).toBe('new_file.py')
    expect(editorStore().recordFor('src/a.py')?.dirty).toBe(true)
    expect(editorStore().recordFor('src/a.py')?.text).toBe('mine\n')
  })

  // A refused open is answered once, by the Editor's own pane message; the handoff
  // adds no second error line of its own.
  it('a refused open produces the pane message and no tab', async () => {
    renderEditorShell()
    editorCalls = stubTreeRoutes({
      file: () => ({ binary: true, mtime: 1000 }),
    })
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))

    await waitFor(() => expect(screen.getByTestId('editor-pane-message')).toBeInTheDocument())
    expect(screen.getByTestId('editor-pane-message-text').textContent).toContain('binary file')
    expect(editorStore().open).toHaveLength(0)
    expect(editorStore().active).toBeNull()
    expect(useSessionFileOpenStore.getState().request).toBeNull()
  })

  // Take-once on the Editor side: the screen switch back and forth replays nothing.
  it('switching screens back and forth does not replay the intent', async () => {
    renderEditorShell()
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file'))
    await waitFor(() => expect(editorStore().open).toHaveLength(1))

    await act(async () => {
      useSessionStore.getState().setActiveView('workbench')
    })
    await act(async () => {
      useSessionStore.getState().setActiveView('editor')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(editorStore().open).toHaveLength(1)
    expect(readsOf(editorCalls, 'new_file.py')).toBe(1)
  })

  // A lot puts the Editor screen out of reach: a request still pending when one
  // starts is left pending rather than opened against a refused screen.
  it('a request pending while a lot starts is left pending', async () => {
    renderEditorShell()
    mountEditorShell()
    useSessionFileOpenStore.getState().requestOpen('new_file.py', 'file')

    act(() => useBatchStore.setState({ active: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(editorStore().open).toHaveLength(0)
    expect(useSessionFileOpenStore.getState().request).toEqual({
      path: 'new_file.py',
      destination: 'file',
    })

    // The lot stops: the pane becomes reachable again and takes it then.
    act(() => useBatchStore.setState({ active: false }))
    await waitFor(() => expect(editorStore().open).toHaveLength(1))
    expect(editorStore().active).toBe('new_file.py')
  })

  // The gesture is read-only: exactly the reads the open needs, nothing that would
  // touch the work tree.
  it('the whole gesture writes nothing', async () => {
    renderEditorShell()
    mountEditorShell()

    act(() => useSessionFileOpenStore.getState().requestOpen('modified_file.py', 'diff'))
    await waitFor(() => expect(editorStore().open).toHaveLength(1))

    expect(editorCalls.filter((call) => call.method !== 'GET')).toEqual([])
  })
})
