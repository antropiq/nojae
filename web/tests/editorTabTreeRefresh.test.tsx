import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import { queryClient } from '../src/app/query-client'
import { useSessionStore } from '../src/store/session'
import { useTreeStore } from '../src/store/tree'
import {
  cachedEntryFor,
  callsTo,
  demoListings,
  resetTree,
  stubTreeRoutes,
  type Disk,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// Entering the Editor tab re-lists the tree.
//
// The use case: the WorkBench agent writes a file while the user is on the
// WorkBench; clicking Editor must show it. Both views stay mounted and one is
// hidden with `display` (invariant 8), so the navigator is mounted once and its
// first listing is never re-run — the tab switch is the only entry signal there
// is, and it performs the refresh button's whole promise.
//
// The second case is the one that could silently destroy work: the inline name
// input. Re-listing the folder a half-typed name sits in would rebuild the rows
// around the caret, so the tree is left alone while `editing` is open.
// ---------------------------------------------------------------------------

// This suite runs without vitest globals, so Testing Library does not register its
// automatic cleanup: take the rendered tree back down here.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

// The disk, mutable: `agent.py` appears between the two listings, which is the
// whole story the first test tells.
const disk: Disk = { extra: false }
let calls: { url: string; method: string }[] = []

function row(path: string): HTMLElement | null {
  return document.querySelector(`[data-path="${path}"]`)
}

async function mountedNavigator() {
  render(
    <Providers>
      <WorkspaceNavigator />
    </Providers>,
  )
  await waitFor(() => expect(row('notes.md')).not.toBeNull())
  act(() => useTreeStore.getState().setExpanded('src', true))
  await waitFor(() => expect(row('src/a.py')).not.toBeNull())
}

/** The tab the user is *on* when the navigator mounts: the switch back to the
 * Editor is what has to be answered, not the state it started in. */
beforeEach(() => {
  disk.extra = false
  resetTree('/work/demo')
  calls = stubTreeRoutes({ listings: demoListings(disk) })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  useSessionStore.getState().setActiveView('editor')
})

describe('entering the Editor tab', () => {
  it('re-lists every open folder, so a file the agent wrote is on screen', async () => {
    await mountedNavigator()
    expect(row('agent.py')).toBeNull()

    // The user leaves for the WorkBench — flushed, because a switch that never saw
    // the away edge has nothing to answer on the way back — and the agent writes a
    // file there.
    act(() => useSessionStore.getState().setActiveView('workbench'))
    disk.extra = true

    // …and comes back. No click on the refresh button anywhere in this test.
    act(() => useSessionStore.getState().setActiveView('editor'))

    await waitFor(() => expect(row('agent.py')).not.toBeNull())
    // Every folder whose listing is on screen, not just the root: a file the agent
    // wrote inside an opened branch is the same complaint.
    expect(callsTo(calls, '/api/fs/tree?path=src')).toBe(2)
  })

  // The tree's state is the store's, not the component's: a switch hides the view
  // and keeps the expansion, the focus and the selection (invariant 8).
  it('keeps the opened branches, the focus and the selection across that re-list', async () => {
    await mountedNavigator()
    // A double-click is what records the pane's file; a single click only focuses.
    act(() => row('notes.md')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    await waitFor(() => expect(useTreeStore.getState().selected?.path).toBe('notes.md'))
    const expanded = { ...useTreeStore.getState().expanded }
    const focused = useTreeStore.getState().focused
    const selected = useTreeStore.getState().selected

    act(() => useSessionStore.getState().setActiveView('workbench'))
    act(() => useSessionStore.getState().setActiveView('editor'))
    await waitFor(() => expect(callsTo(calls, '/api/fs/tree?path=src')).toBe(2))

    // A refresh is not a collapse: the rows the user had opened are still open.
    expect(useTreeStore.getState().expanded).toEqual(expanded)
    expect(useTreeStore.getState().focused).toBe(focused)
    expect(useTreeStore.getState().selected).toEqual(selected)
    expect(row('src/a.py')).not.toBeNull()
  })

  // The one thing the re-list must never do: rebuild the listing a half-typed name
  // is sitting in.
  it('leaves the tree alone while a name is being typed', async () => {
    await mountedNavigator()
    await waitFor(() => expect(cachedEntryFor('src')).not.toBeNull())
    act(() => useTreeStore.getState().startCreate('src', false, cachedEntryFor))
    act(() => useTreeStore.getState().updateEditingValue('half-typ'))
    await waitFor(() => expect(screen.getByTestId('tree-name-input')).toBeInTheDocument())

    const before = callsTo(calls, '/api/fs/tree')
    act(() => useSessionStore.getState().setActiveView('workbench'))
    act(() => useSessionStore.getState().setActiveView('editor'))
    // Give any stray refresh a chance to fire before counting.
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(callsTo(calls, '/api/fs/tree')).toBe(before)
    expect(useTreeStore.getState().editing).toMatchObject({
      mode: 'create',
      parent: 'src',
      value: 'half-typ',
    })
    expect(screen.getByTestId('tree-name-input')).toBeInTheDocument()
  })

  it('does nothing while the user is leaving the tab', async () => {
    await mountedNavigator()
    const before = calls.length

    act(() => useSessionStore.getState().setActiveView('workbench'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(calls.length).toBe(before)
  })
})
