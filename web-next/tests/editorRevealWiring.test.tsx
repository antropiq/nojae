import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { createElement, forwardRef, useImperativeHandle } from 'react'

// Both Monaco surfaces are replaced before either module loads: a real one needs a
// browser (it measures its layout and wants a canvas — see `probe-monaco.test.ts`), and
// this file is about the *wiring* — the pane's watcher on the search store's
// `pendingReveal`, reaching the surface's exposed method and emptying the queue. The
// queue's decision (clamp or reject) is `monacoRevealClamp.test.ts`'s; what Monaco is
// finally handed is e2e's.
const revealed: { line: number; column: number }[] = []

vi.mock('../src/features/editor/buffers/MonacoEditor', () => ({
  MonacoEditor: forwardRef(function MonacoEditorStub(_props: unknown, ref: unknown) {
    useImperativeHandle(ref as React.Ref<unknown>, () => ({
      revealPosition: (position: { line: number; column: number }) => {
        revealed.push(position)
      },
      focus: () => {},
      setMarkers: () => {},
    }))
    return createElement('div', { 'data-testid': 'stub-monaco' })
  }),
}))
vi.mock('../src/features/editor/buffers/MonacoDiffViewer', () => ({
  MonacoDiffViewer: () => createElement('div', { 'data-testid': 'stub-diff' }),
}))

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { EditorArea } from '../src/features/editor/buffers/EditorArea'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'
import { useEditorStore, type FileRecord } from '../src/store/editor'
import { useSearchStore } from '../src/store/search'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import { demoListings, resetTree, stubTreeRoutes } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The pane is the consumer of the reveal queue.
//
// Three cases, and all of them are the half that can break silently:
//   1. the coordinates arrive on the surface, exactly once;
//   2. the queue is emptied by the consumer, so a re-render cannot re-apply it;
//   3. with no code surface mounted (a diff tab), asking for a reveal neither throws nor
//      leaves the queue filled with a hit nobody can land on.
// ---------------------------------------------------------------------------

function fileRecord(path: string, text: string): FileRecord {
  return {
    kind: 'file',
    key: path,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text,
    baseline: text,
    dirty: false,
    mtime: 1000,
    language: 'plaintext',
    size: text.length,
    binary: false,
    truncated: false,
    truncatedAt: null,
    encoding: 'utf-8',
    stale: false,
    deleted: false,
    conflict: null,
    conflictAt: 0,
    conflictDetail: null,
    saving: false,
    reloadedAt: 0,
    savedAt: 0,
    editedAt: 0,
  }
}

function mountPane(records: FileRecord[], activeKey: string | null): void {
  act(() => useEditorStore.setState({ open: records, active: activeKey }))
  render(
    <Providers>
      <EditorArea />
    </Providers>,
  )
}

/** Queue a reveal the way a clicked hit does, and let the pane's watcher run. The queue is
 * filled directly: the selection half of `openHit` is asserted by its own case below. */
async function queueReveal(hit: { path: string; line: number; column: number }): Promise<void> {
  await act(async () => {
    useSearchStore.setState({ pendingReveal: hit })
  })
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  revealed.length = 0
  resetTree('/work/demo')
  stubTreeRoutes({ listings: (path) => demoListings({ extra: false })(path) })
  useSearchStore.setState({
    query: '',
    caseSensitive: false,
    regex: false,
    scope: null,
    status: 'idle',
    error: null,
    asked: null,
    pendingReveal: null,
  })
  useTreeStore.setState({ selected: null })
  // The freshness tick is off for these cases (it would poll), and it only starts on the
  // Editor tab.
  useSessionStore.getState().setActiveView('workbench')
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
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the pane applies a queued reveal', () => {
  it('hands the code surface the hit coordinates once, and empties the queue', async () => {
    mountPane([fileRecord('notes.md', 'one\ntwo\n')], 'notes.md')
    expect(document.querySelector('[data-testid="stub-monaco"]')).not.toBeNull()

    await queueReveal({ path: 'notes.md', line: 12, column: 8 })

    expect(revealed).toEqual([{ line: 12, column: 8 }])
    expect(useSearchStore.getState().pendingReveal).toBeNull()
  })

  it('does not re-apply it on a later render of the same buffer', async () => {
    mountPane([fileRecord('notes.md', 'one\ntwo\n')], 'notes.md')
    await queueReveal({ path: 'notes.md', line: 2, column: 1 })
    expect(revealed).toHaveLength(1)

    act(() => useEditorStore.getState().updateText('notes.md', 'one\ntwo\nthree\n'))
    await act(async () => {
      await Promise.resolve()
    })

    expect(revealed).toHaveLength(1)
  })

  it('survives a diff tab: no surface, no throw, no queue left behind', async () => {
    act(() =>
      useEditorStore.setState({
        open: [
          {
            kind: 'diff',
            key: 'diff:notes.md',
            path: 'notes.md',
            name: 'notes.md (diff)',
            original: 'before\n',
            modified: 'after\n',
            language: 'plaintext',
            status: 'modified',
            baseline: 'head',
            renamedFrom: null,
            truncated: false,
            truncatedAt: null,
            source: 'git',
          },
        ],
        active: 'diff:notes.md',
      }),
    )
    render(
      <Providers>
        <EditorArea />
      </Providers>,
    )
    expect(document.querySelector('[data-testid="stub-monaco"]')).toBeNull()

    await queueReveal({ path: 'notes.md', line: 12, column: 8 })

    expect(revealed).toEqual([])
    // The hit belonged to the tab on screen, so the queue is spent even though there was
    // no caret to move: a stale hit must not sit there waiting for a buffer that never
    // comes.
    expect(useSearchStore.getState().pendingReveal).toBeNull()
  })

  it('ignores an empty queue without touching the surface', async () => {
    mountPane([fileRecord('notes.md', 'one\n')], 'notes.md')
    await act(async () => {
      await Promise.resolve()
    })
    expect(revealed).toEqual([])
  })

  it('does not move the caret in the buffer that happens to be active', async () => {
    // The ordinary case: two tabs open, the hit belongs to the one that is *not* on
    // screen. The tree's selection switches the buffer, and the coordinates must not be
    // spent on the buffer that was showing when the row was clicked — that is the pane's
    // own race, not the surface's queue.
    mountPane([fileRecord('other.md', 'x\n'), fileRecord('notes.md', 'one\ntwo\n')], 'other.md')

    await queueReveal({ path: 'notes.md', line: 2, column: 3 })
    expect(revealed).toEqual([])
    expect(useSearchStore.getState().pendingReveal).not.toBeNull()

    act(() => useEditorStore.getState().focusTab('notes.md'))
    await act(async () => {
      await Promise.resolve()
    })

    expect(revealed).toEqual([{ line: 2, column: 3 }])
    expect(useSearchStore.getState().pendingReveal).toBeNull()
  })

  it('lands when the file opens during the click, not before', async () => {
    // No tab at all, so there is no surface when the queue is filled; the reveal arrives
    // once the tree's selection has opened the buffer and the pane has rendered the
    // surface for it. `openHit` does both halves in its own order, which is exactly the
    // race this case is about.
    mountPane([], null)
    expect(document.querySelector('[data-testid="stub-monaco"]')).toBeNull()

    await act(async () => {
      useSearchStore
        .getState()
        .openHit({ path: 'fresh.md', line: 7, column: 2, snippet: 'x', matchLength: 1 })
    })

    await waitFor(() => expect(revealed).toEqual([{ line: 7, column: 2 }]))
    expect(useSearchStore.getState().pendingReveal).toBeNull()
    // The buffer really did arrive through the store's own read, so a refused open
    // (binary, over the cap) would have been answered by the pane's message instead.
    expect(useEditorStore.getState().recordFor('fresh.md')).not.toBeNull()
  })

  // The queue has exactly one consumer, and the pane is it: nothing else may read
  // `pendingReveal`, or a hit is spent twice.
  it('a reveal the pane read is gone for every later reader', async () => {
    mountPane([fileRecord('notes.md', 'one\n')], 'notes.md')
    await queueReveal({ path: 'notes.md', line: 1, column: 1 })

    expect(useSearchStore.getState().takeReveal('notes.md')).toBeNull()
    expect(revealed).toHaveLength(1)
  })
})
