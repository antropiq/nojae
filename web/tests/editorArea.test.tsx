import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

// Both Monaco surfaces are replaced before either module loads: a real Monaco needs a
// browser (it measures its layout and wants a canvas), and this file is about the *pane*
// — the gate, the three no-tab cases, the preview render, the close path. The surfaces'
// own decisions are `monacoEditorLsp.test.tsx`'s and `monacoDiffViewer.test.tsx`'s, and
// what Monaco really draws is e2e's.
vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: () => null,
}))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({
  MonacoDiffViewer: () => null,
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorArea, PANE_ID } from '../src/features/editor/buffers/EditorArea'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import { useChatStore } from '../src/store/chat'
import { useBatchStore } from '../src/store/batch'
import { writeBufferText } from '../src/store/editor-mode'
import { useEditorStore } from '../src/store/editor'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  demoListings,
  resetTree,
  stubTreeRoutes,
  type Disk,
  type RecordedCall,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The pane host.
//
// What is asserted is the pane's own three promises, and each of them is a rule
// that lives nowhere else:
//
//   * **the read/write gate** — the pane is read/write only while the chat is idle,
//     and a change that reaches it while the gate is shut is refused (invariant 4);
//   * **the three cases that produce no tab** — binary, over the size cap, nothing
//     open — are answered by a line in the pane rather than by a chip;
//   * **the preview tab renders through the app's one renderer**, and the pane says
//     that what it shows is a snapshot.
//
// The code surface itself is stubbed (see the mock above), so the gate is asserted on the
// element the surface mounts inside and on the record the pane would write to.
// ---------------------------------------------------------------------------

const disk: Disk = { extra: false }
let calls: RecordedCall[] = []

const store = () => useEditorStore.getState()

function fileBody(path: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    path,
    text,
    mtime: 1000,
    size: text.length,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    language: 'python',
    ...extra,
  }
}

function codeSurface(): HTMLElement {
  const el = document.querySelector('[data-testid="editor-code-surface"]')
  if (!el) throw new Error('no code surface for this buffer')
  return el as HTMLElement
}

async function openFile(path = 'src/a.py'): Promise<void> {
  await act(async () => {
    await store().openFile(path)
  })
}

const LISTINGS: Record<string, FsTreeEntry[]> = {
  '': [{ name: 'src', path: 'src', dir: true, children: true, mtime: 1000 }],
  src: [{ name: 'a.py', path: 'src/a.py', dir: false, size: 4, mtime: 1000 }],
}

beforeEach(() => {
  resetTree('/work/demo')
  calls = stubTreeRoutes({
    listings: (path) => LISTINGS[path] ?? demoListings(disk)(path),
    file: (path) => fileBody(path, 'one\n'),
  })
  useSessionStore.getState().setActiveView('editor')
  useChatStore.setState({ phase: 'idle' })
  useBatchStore.setState({ active: false })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  render(
    <Providers>
      <EditorArea />
    </Providers>,
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the read/write gate', () => {
  it('is read/write while the chat is idle, and the surface says so', async () => {
    await openFile()
    expect(codeSurface().getAttribute('data-readonly')).toBe('false')
  })

  // A reply in flight is not a lock: the human may write while an agent works, and
  // the mtime guard is what protects the agent's edit.
  it('stays read/write for the whole duration of a streamed reply', async () => {
    await openFile()
    for (const phase of ['waiting', 'reasoning', 'answering', 'reconnecting'] as const) {
      act(() => useChatStore.setState({ phase }))
      expect(codeSurface().getAttribute('data-readonly')).toBe('false')
    }
  })

  it('is read-only while a batch runs, in the idle gap between its turns', async () => {
    await openFile()
    act(() => useBatchStore.setState({ active: true }))
    expect(codeSurface().getAttribute('data-readonly')).toBe('true')
    act(() => useBatchStore.setState({ active: false }))
    expect(codeSurface().getAttribute('data-readonly')).toBe('false')
  })

  // The refusal is the pane's, not only the surface's: the one writer of buffer text
  // answers the gate, so a surface that ignored its read-only state cannot put bytes
  // into the record through the back door.
  it('refuses a change that arrives while the gate is shut', async () => {
    await openFile()

    act(() => useBatchStore.setState({ active: true }))
    expect(writeBufferText('src/a.py', 'sneaked\n')).toBe(false)
    expect(store().recordFor('src/a.py')?.text).toBe('one\n')
    expect(store().recordFor('src/a.py')?.dirty).toBe(false)

    // The same call, once the lot has stopped, is taken.
    act(() => useBatchStore.setState({ active: false }))
    expect(writeBufferText('src/a.py', 'mine\n')).toBe(true)
    expect(store().recordFor('src/a.py')?.dirty).toBe(true)
  })

  it('names the buffer on screen, and only that one', async () => {
    await openFile()
    const surface = codeSurface()
    expect(surface.getAttribute('data-path')).toBe('src/a.py')
    // The grammar is the read's answer, not a guess from the name.
    expect(surface.getAttribute('data-language')).toBe(store().recordFor('src/a.py')?.language)
  })
})

describe('the three cases that produce no tab', () => {
  it('names the folder when nothing is open', () => {
    expect(screen.getByTestId('editor-empty-title').textContent).toBe('Open a file in demo')
    expect(screen.getByTestId('editor-empty-hint').textContent).toContain(
      'Pick one in the tree on the left',
    )
    expect(document.querySelector('[data-testid="editor-tab"]')).toBeNull()
  })

  it('answers a binary file with a line in the pane, not a chip', async () => {
    calls = stubTreeRoutes({
      listings: (path) => LISTINGS[path] ?? [],
      file: () => ({ binary: true, mtime: 1000 }),
    })
    await openFile('src/a.py')

    expect(store().open).toHaveLength(0)
    expect(store().active).toBeNull()
    const line = screen.getByTestId('editor-pane-message')
    expect(line.getAttribute('data-tone')).toBe('info')
    expect(screen.getByTestId('editor-pane-message-text').textContent).toContain('binary file')
    // The path travels with the reason, so a refusal reads as "this file is
    // protected", not as a broken tab.
    expect(screen.getByTestId('editor-pane-message-path').textContent).toBe('src/a.py')
    expect(document.querySelector('[data-testid="editor-empty-pane"]')).toBeNull()
  })

  it('echoes the server sentence for a file over the read cap', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).split('?')[0] === '/api/fs/file'
        ? Promise.resolve({
            ok: false,
            status: 413,
            json: async () => ({
              detail: 'File is 9000000 bytes, over the 2000000-byte cap the editor loads',
            }),
          } as Response)
        : Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              path: '',
              workspace: '/work/demo',
              entries: [],
              truncated: false,
            }),
          } as Response),
    )
    await openFile('src/a.py')

    expect(store().open).toHaveLength(0)
    expect(screen.getByTestId('editor-pane-message').getAttribute('data-tone')).toBe('error')
    expect(screen.getByTestId('editor-pane-message-text').textContent).toContain(
      'over the 2000000-byte cap',
    )

    // Dismissing the line brings the empty pane back.
    fireEvent.click(screen.getByTestId('editor-pane-message-dismiss'))
    await waitFor(() => expect(screen.getByTestId('editor-empty-pane')).toBeInTheDocument())
  })

  it('says when a probe could not answer, without marking anything', async () => {
    await openFile()
    act(() =>
      useEditorStore.setState({ probeError: 'Could not check the open files against disk' }),
    )
    expect(screen.getByTestId('editor-probe-error').textContent).toContain(
      'Could not check the open files against disk',
    )
    expect(screen.getByTestId('editor-probe-error').getAttribute('role')).toBe('status')
    expect(store().recordFor('src/a.py')?.stale).toBe(false)
  })
})

describe('the preview tab, rendered', () => {
  it('renders the snapshot through the app’s one renderer, and says it is one', async () => {
    calls = stubTreeRoutes({
      listings: (path) => LISTINGS[path] ?? [],
      file: () => ({
        text: '# Heading\n\nbody\n',
        mtime: 1000,
        language: 'markdown',
      }),
    })
    await act(async () => {
      await store().openPreview('docs/a.md')
    })

    const surface = screen.getByTestId('editor-preview-surface')
    expect(surface.querySelector('h1')?.textContent).toBe('Heading')
    expect(surface.getAttribute('id')).toBe(PANE_ID)
    expect(surface.getAttribute('role')).toBe('tabpanel')
    expect(screen.getByTestId('editor-preview-note').textContent).toContain(
      'Preview again to refresh',
    )
  })

  it('marks an image whose bytes fail to load, and keeps the rest of the document', async () => {
    calls = stubTreeRoutes({
      listings: (path) => LISTINGS[path] ?? [],
      file: () => ({
        text: '# Heading\n\n![a](diagram.png)\n\nafter\n',
        mtime: 1000,
        language: 'markdown',
      }),
    })
    await act(async () => {
      await store().openPreview('docs/a.md')
    })
    // jsdom does not fetch, so the pending rewrite is still unmarked; the
    // refusal arrives as the load failure asserted below.
    await act(async () => {})

    const surface = screen.getByTestId('editor-preview-surface')
    const image = surface.querySelector('img')
    expect(image).not.toBeNull()
    // The relative reference was rewritten to the app's image route, so the
    // bytes the app refuses arrive as a load failure on this element.
    expect(image?.getAttribute('src')).toContain('/api/fs/raw')

    // A 404/413 refusal lands here: the element stays, marked unavailable.
    act(() => image?.dispatchEvent(new Event('error')))
    expect(image?.getAttribute('data-image-unavailable')).toBe('true')
    // The reference is never removed, and the document around it stands.
    expect(surface.querySelector('img')).toBe(image)
    expect(surface.querySelector('h1')?.textContent).toBe('Heading')
    expect(surface.textContent).toContain('after')
  })

  it('renders a diff tab as a read-only panel that names its two columns', async () => {
    calls = stubTreeRoutes({
      listings: (path) => LISTINGS[path] ?? [],
      file: (path) => fileBody(path, 'one\n'),
    })
    await openFile()
    await act(async () => {
      await store().openDiff('src/a.py')
    })

    const surface = screen.getByTestId('editor-diff-surface')
    expect(surface.getAttribute('data-readonly')).toBe('true')
    expect(surface.getAttribute('id')).toBe(PANE_ID)
    expect(screen.getByTestId('editor-diff-note').textContent).toBe(
      'left: as of the last commit — right: as it is on disk',
    )
    // Two tabs about one path, and the pane shows one of them: the code surface is
    // gone, so no buffer is left on screen under a tab that has none.
    expect(document.querySelector('[data-testid="editor-code-surface"]')).toBeNull()
    // A diff is not a buffer: the pane names no path and no grammar for it, because
    // those two attributes answer "what is the buffer on screen".
    expect(surface.hasAttribute('data-path')).toBe(false)
    expect(surface.hasAttribute('data-language')).toBe(false)
  })

  it('says so when a buffer’s file is gone from disk', async () => {
    await openFile()
    act(() =>
      useEditorStore.setState((state) => ({
        open: state.open.map((item) =>
          item.key === 'src/a.py' && item.kind === 'file' ? { ...item, deleted: true } : item,
        ),
      })),
    )
    expect(screen.getByTestId('editor-deleted-note').textContent).toBe(
      'this file no longer exists on disk — what is here is the buffer only',
    )
  })
})

describe('the tab switch, and the close path', () => {
  it('restores the scroll line and caret the store holds for the tab', async () => {
    await openFile()
    expect(codeSurface().getAttribute('data-view-state')).toBe('none')

    act(() => store().rememberViewState('src/a.py', { scrollLine: 42 }))
    expect(codeSurface().getAttribute('data-view-state')).toBe('saved')

    // A second buffer, then back: the memory is the store's, so it outlives the
    // surface that produced it.
    await act(async () => {
      await store().openFile('src/b.py')
    })
    expect(codeSurface().getAttribute('data-path')).toBe('src/b.py')
    expect(codeSurface().getAttribute('data-view-state')).toBe('none')

    act(() => store().focusTab('src/a.py'))
    expect(codeSurface().getAttribute('data-view-state')).toBe('saved')
    expect(store().viewStateFor('src/a.py')).toEqual({ scrollLine: 42 })
  })

  it('answers a dirty close with the prompt, and Cancel keeps the buffer', async () => {
    await openFile()
    act(() => store().updateText('src/a.py', 'mine\n'))
    fireEvent.click(screen.getByTestId('editor-tab-close'))

    await waitFor(() => expect(screen.getByTestId('editor-close-title')).toBeInTheDocument())
    expect(screen.getByTestId('editor-close-title').textContent).toBe('Close a.py?')
    expect(screen.getByTestId('editor-close-body').textContent).toContain('throws them away')

    fireEvent.click(screen.getByTestId('editor-close-cancel'))
    await waitFor(() => expect(store().closePrompt).toBeNull())
    expect(store().open).toHaveLength(1)
    expect(store().recordFor('src/a.py')?.text).toBe('mine\n')
  })

  it('saves and closes only when the write landed', async () => {
    await openFile()
    act(() => store().updateText('src/a.py', 'mine\n'))
    fireEvent.click(screen.getByTestId('editor-tab-close'))
    await waitFor(() => expect(screen.getByTestId('editor-close-save')).toBeInTheDocument())

    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      if (init?.method === 'PUT') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ path: 'src/a.py', size: 5, mtime: 2000 }),
        } as Response)
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ path: '', workspace: '/work/demo', entries: [], truncated: false }),
      } as Response)
    })

    fireEvent.click(screen.getByTestId('editor-close-save'))
    await waitFor(() => expect(store().open).toHaveLength(0))
    expect(store().closePrompt).toBeNull()
  })

  it('closes the neighbour when the strip runs out, the way a browser does', async () => {
    await openFile('src/a.py')
    await act(async () => {
      await store().openFile('src/b.py')
    })
    act(() => store().focusTab('src/a.py'))
    const chips = [...document.querySelectorAll('[data-testid="editor-tab"]')]
    fireEvent.click(chips[0]?.querySelector('[data-testid="editor-tab-close"]') as Element)

    expect(store().open.map((item) => item.key)).toEqual(['src/b.py'])
    expect(store().active).toBe('src/b.py')
  })
})

describe('the tree and the pane', () => {
  it('opens the file the tree selected, and never replays its own reveal', async () => {
    await act(async () => {
      useTreeStore.getState().select(LISTINGS.src?.[0] as FsTreeEntry, {
        visible: ['src/a.py'],
        entryFor: (path) => LISTINGS.src?.find((item) => item.path === path) ?? null,
      })
    })
    await waitFor(() => expect(store().recordFor('src/a.py')).not.toBeNull())

    const reads = calls.filter((call) => call.url.split('?')[0] === '/api/fs/file').length
    // The reveal the pane publishes back is marked as coming from the tab, so it is
    // not replayed as a click — that would be a second open of the same buffer.
    act(() => useTreeStore.getState().revealSelection('src/a.py', LISTINGS.src?.[0] as FsTreeEntry))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls.filter((call) => call.url.split('?')[0] === '/api/fs/file')).toHaveLength(reads)
  })

  it('reveals the row of the buffer that is on screen', async () => {
    await openFile()
    await waitFor(() => expect(useTreeStore.getState().selected?.source).toBe('tab'))
    expect(useTreeStore.getState().selected?.path).toBe('src/a.py')
    // The branch that hides the row is opened on the way.
    expect(useTreeStore.getState().expanded.src).toBe(true)
  })

  it('asks nothing of the workspace that has no folder yet', async () => {
    useWorkspaceStore.setState({ workspace: '', booted: false })
    cleanup()
    render(
      <Providers>
        <EditorArea />
      </Providers>,
    )
    await openFile()
    expect(store().recordFor('src/a.py')).not.toBeNull()
    expect(useTreeStore.getState().selected).toBeNull()
  })
})
