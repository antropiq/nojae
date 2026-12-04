import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { MoveDialog } from '../src/features/editor/tree/MoveDialog'
import { moveCountLabel } from '../src/features/editor/tree/tree-dialog-labels'
import { WorkspaceNavigator } from '../src/features/editor/tree/WorkspaceNavigator'
import type { FsTreeEntry } from '../src/shared/api/schema/fs'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'
import { useNoticesStore } from '../src/store/notices'
import { useTreeStore } from '../src/store/tree'
import {
  jsonResponse,
  resetTree,
  routeCalls,
  stubTreeRoutes,
  type RecordedCall,
} from './support/tree-harness'

// ---------------------------------------------------------------------------
// The move dialog, mounted for real.
//
// It decides nothing, so this suite is about *what is on screen* rather than
// about the flow: the title's count, the subject list rendered verbatim, the
// prefill's exact text, and which state disables the Move button. The flow
// itself (the request, the reconciliation) is `editorMove.test.tsx`, and the
// route's rules are `tests/test_editorfs_write.py` — nothing here re-litigates
// either.
//
// The store is driven, never stubbed: `startMove` raises the prompt exactly as
// the menu item does, and the DOM is read back. That is what makes the
// narrowing case testable at all — the dialog has to show the list the *tree*
// settled on, not re-derive one.
// ---------------------------------------------------------------------------

/** The request the dialog is handed. Every case here answers a refusal, because
 * what is under test is what the dialog *shows* about an answer, not the answer. */
function dialog(submit = vi.fn(async () => ({ ok: false }))) {
  render(
    <Providers>
      <MoveDialog onSubmit={submit} />
    </Providers>,
  )
  return submit
}

function openBatch(paths: string[], parent: string): void {
  act(() => useTreeStore.getState().startMove({ paths, parent }))
}

function field(): HTMLInputElement {
  return document.querySelector('[data-testid="tree-move-destination"]') as HTMLInputElement
}

function confirmButton(): HTMLButtonElement {
  return document.querySelector('[data-testid="tree-move-confirm"]') as HTMLButtonElement
}

function errorLine(): string {
  return document.querySelector('[data-testid="tree-move-error"]')?.textContent ?? ''
}

function pathLines(): string[] {
  return [...document.querySelectorAll('[data-testid="tree-move-path"]')].map(
    (node) => node.textContent ?? '',
  )
}

function typeDestination(value: string): void {
  fireEvent.change(field(), { target: { value } })
}

/** A row of the scratch tree, spelled the way the server spells it. */
function entry(path: string, dir = false): FsTreeEntry {
  return {
    name: path.split('/').pop() ?? path,
    path,
    dir,
    mtime: 1000,
    ...(dir ? { children: true } : { size: 4 }),
  }
}

let calls: RecordedCall[] = []

beforeEach(() => {
  resetTree('/work/demo')
  calls = stubTreeRoutes({})
  useChatStore.setState({ phase: 'idle' })
  useBatchStore.setState({ active: false })
  useNoticesStore.getState().clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the title and the subject list', () => {
  // The count is the batch's, in the honest singular at N=1.
  it('titles a batch of three `Move 3 files` and lists all three paths', async () => {
    dialog()
    openBatch(['notes/a.md', 'notes/b.md', 'notes/c.md'], 'notes')

    await waitFor(() =>
      expect(screen.getByTestId('tree-move-title')).toHaveTextContent('Move 3 files'),
    )
    expect(confirmButton().textContent?.trim()).toBe('Move 3 files')
    expect(pathLines()).toEqual(['notes/a.md', 'notes/b.md', 'notes/c.md'])
  })

  it('titles a batch of one `Move 1 file`', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')

    await waitFor(() =>
      expect(screen.getByTestId('tree-move-title')).toHaveTextContent('Move 1 file'),
    )
    expect(pathLines()).toHaveLength(1)
  })

  it('counts in the honest singular, and plural above one', () => {
    expect(moveCountLabel(1)).toBe('Move 1 file')
    expect(moveCountLabel(0)).toBe('Move 0 files')
    expect(moveCountLabel(3)).toBe('Move 3 files')
  })

  // A cross-parent selection narrows to the clicked row, and the dialog is where
  // that becomes visible — one line, and a singular title.
  it('shows the narrowed subject, not the marks the batch came from', async () => {
    act(() => useTreeStore.setState({ marked: ['notes/a.md', 'other/b.md'] }))
    dialog()
    openBatch(['other/b.md'], 'other')

    await waitFor(() =>
      expect(screen.getByTestId('tree-move-title')).toHaveTextContent('Move 1 file'),
    )
    expect(pathLines()).toEqual(['other/b.md'])
  })

  // A path is a string from the user's own tree, not markup: rendered as text, and
  // a name that *looks* like a tag stays a name.
  it('renders a path that looks like markup as text', async () => {
    dialog()
    openBatch(['notes/a <b>.md'], 'notes')

    await waitFor(() => expect(pathLines()).toEqual(['notes/a <b>.md']))
    expect(document.querySelector('[data-testid="tree-move-path"]')?.innerHTML).not.toContain('<b')
  })
})

describe('the destination field', () => {
  // The prefill is the sources' parent, spelled the way the tree spells it — not a
  // basename, not the absolute working location.
  it('holds the shared parent verbatim, including when that is the root', async () => {
    dialog()
    openBatch(['nested/deep/a.md', 'nested/deep/b.md'], 'nested/deep')

    await waitFor(() => expect(field().value).toBe('nested/deep'))
    expect(field().value).not.toBe('deep')
    expect(field().value).not.toContain('/work/')
  })

  it('is one input, and the hint under it is one sentence', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')

    await waitFor(() => expect(field()).toBeTruthy())
    expect(field().tagName).toBe('INPUT')
    expect(document.querySelector('textarea')).toBeNull()
    expect(screen.getByTestId('tree-move-hint')).toHaveTextContent('The folder must already exist.')
  })

  // The prefill's own consequence: the no-op case opens explained, and the edit is
  // what enables the button.
  it('disables Move while the field equals the sources\u2019 parent, and names why', async () => {
    dialog()
    openBatch(['notes/a.md', 'notes/b.md'], 'notes')

    await waitFor(() => expect(confirmButton()).toBeDisabled())
    expect(errorLine()).toMatch(/already are/)

    typeDestination('notes/archive')
    expect(confirmButton()).toBeEnabled()
    expect(errorLine()).toBe('')
  })

  // The shape rules are the domain module's; the dialog only shows their sentence.
  it('disables Move for a destination the field answers itself', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())

    for (const typed of ['../outside', '/etc', '']) {
      typeDestination(typed)
      expect(confirmButton()).toBeDisabled()
      expect(errorLine()).not.toBe('')
    }
  })

  it('writes what is typed into the prompt, so a later submit reads the field', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())
    typeDestination('notes/archive')

    expect(useTreeStore.getState().movePrompt?.value).toBe('notes/archive')
    expect(useTreeStore.getState().movePrompt?.parent).toBe('notes')
  })

  // The mode badge is the only client-side claim about writability — no read-only
  // pre-check of the path, and nothing else. A running lot is the reason that still
  // locks the pane; a reply streaming does not.
  it('disables Move while the pane is read-only, and leaves Cancel free', async () => {
    act(() => useBatchStore.setState({ active: true }))
    dialog()
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())
    typeDestination('notes/archive')

    expect(confirmButton()).toBeDisabled()
    expect(confirmButton().title).toMatch(/read-only/)
    expect(document.querySelector('[data-testid="tree-move-cancel"]')).toBeEnabled()

    act(() => useBatchStore.setState({ active: false }))
    await waitFor(() => expect(confirmButton()).toBeEnabled())
  })
})

describe('opening and closing follow the prompt', () => {
  // Nothing is rendered before anything raises it, and the field is not in the
  // document while no batch is being moved.
  it('is not on screen until the prompt is raised', () => {
    dialog()
    expect(useTreeStore.getState().movePrompt).toBeNull()
    expect(document.querySelector('[data-testid="tree-move-dialog"]')).toBeNull()
  })

  it('shows the modal when the prompt is raised, with the field focused', async () => {
    dialog()
    openBatch(['notes/a.md', 'notes/b.md'], 'notes')

    await waitFor(() => expect(document.activeElement).toBe(field()))
    // The prefill arrives *selected*: editing it is the common case.
    expect(field().selectionStart).toBe(0)
    expect(field().selectionEnd).toBe('notes'.length)
  })

  it('closes when the prompt is cleared, and Cancel clears it', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())

    fireEvent.click(document.querySelector('[data-testid="tree-move-cancel"]') as HTMLElement)
    await waitFor(() => expect(useTreeStore.getState().movePrompt).toBeNull())
    expect(document.querySelector('[data-testid="tree-move-dialog"]')).toBeNull()
  })

  // Esc and a click outside are the same answer as Cancel — the destructive one is
  // never the keyboard default. Material counts a backdrop click as a press that
  // starts and ends on the container, so the gesture is the pair.
  it('a backdrop click answers Cancel', async () => {
    dialog()
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())

    const container = document.querySelector('.MuiDialog-container')
    if (!container) throw new Error('no backdrop to click')
    fireEvent.mouseDown(container)
    fireEvent.click(container)

    await waitFor(() => expect(useTreeStore.getState().movePrompt).toBeNull())
  })
})

// The whole gesture, through the navigator that owns the batch: `Ctrl`+click the
// rows, right-click one of them, *Move to…*, edit the destination, press Move. What
// is asserted is the promise the feature is named for — **one** `move-batch` request
// for the set, not one per file — with no stub in the middle.
describe('the batch, moved through the navigator', () => {
  function row(path: string): HTMLElement {
    const el = document.querySelector(`[data-path="${path}"]`)
    if (!el) throw new Error(`no row for ${path}`)
    return el as HTMLElement
  }

  function menuItem(label: string): HTMLElement {
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === label,
    )
    if (!item) throw new Error(`no ${label} item`)
    return item as HTMLElement
  }

  beforeEach(() => {
    const disk = { moved: false }
    calls = stubTreeRoutes({
      listings: (path) => {
        if (path === '') return [entry('notes', true)]
        if (path === 'notes') {
          const left = disk.moved ? [] : [entry('notes/a.md'), entry('notes/b.md')]
          return [...left, entry('notes/archive', true)]
        }
        if (path === 'notes/archive') {
          return disk.moved ? [entry('notes/archive/a.md'), entry('notes/archive/b.md')] : []
        }
        return []
      },
      write: (url) => {
        if (url.split('?')[0] !== '/api/fs/move-batch') return null
        disk.moved = true
        return jsonResponse({
          moved: [
            { from: 'notes/a.md', to: 'notes/archive/a.md', mtime: 1712345 },
            { from: 'notes/b.md', to: 'notes/archive/b.md', mtime: 1712345 },
          ],
          to_parent: 'notes/archive',
        })
      },
    })
  })

  it('a Ctrl+click batch is one move-batch request', async () => {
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
        <WorkspaceNavigator />
      </Providers>,
    )
    await waitFor(() => expect(document.querySelector('[data-path="notes"]')).not.toBeNull())
    act(() => useTreeStore.getState().setExpanded('notes', true))
    await waitFor(() => expect(document.querySelector('[data-path="notes/a.md"]')).not.toBeNull())

    fireEvent.click(row('notes/a.md'), { ctrlKey: true })
    fireEvent.click(row('notes/b.md'), { ctrlKey: true })
    await waitFor(() =>
      expect(useTreeStore.getState().marked).toEqual(['notes/a.md', 'notes/b.md']),
    )

    fireEvent.contextMenu(row('notes/a.md'))
    await waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull())
    fireEvent.click(menuItem('Move to…'))

    // The dialog opens holding the sources' own folder, disabled until the edit.
    await waitFor(() => expect(field()).toBeTruthy())
    expect(screen.getByTestId('tree-move-title')).toHaveTextContent('Move 2 files')
    expect(pathLines()).toEqual(['notes/a.md', 'notes/b.md'])
    expect(confirmButton()).toBeDisabled()

    typeDestination('notes/archive')
    fireEvent.click(confirmButton())

    await waitFor(() => expect(useTreeStore.getState().movePrompt).toBeNull())
    expect(routeCalls(calls, '/api/fs/move-batch')).toHaveLength(1)
    expect(routeCalls(calls, '/api/fs/rename')).toHaveLength(0)
    // The batch is spent, and the news is one line for the whole set.
    expect(useTreeStore.getState().marked).toEqual([])
    expect(useNoticesStore.getState().notices.map((item) => item.text)).toEqual([
      'Moved 2 files → notes/archive',
    ])
  })
})

describe('submitting', () => {
  // A refusal is an edit, not a restart.
  it('a refusal keeps the dialog open with the typed value and the server sentence', async () => {
    const submit = vi.fn(async () => {
      act(() => useTreeStore.getState().setMoveError('Parent folder does not exist: notes/archiv'))
      return { ok: false }
    })
    dialog(submit)
    openBatch(['notes/a.md', 'notes/b.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())
    typeDestination('notes/archiv')

    fireEvent.click(confirmButton())
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))

    expect(field().value).toBe('notes/archiv')
    expect(errorLine()).toBe('Parent folder does not exist: notes/archiv')
    // The value is a shape the field accepts, so Move is clickable again — the
    // refusal was the server's answer about that folder, and editing it is what a
    // user does with the sentence under the field.
    expect(confirmButton()).toBeEnabled()
    expect(useTreeStore.getState().movePrompt?.busy).toBe(false)
  })

  it('Enter in the field submits, and a disabled value sends no request at all', async () => {
    const submit = vi.fn(async () => ({ ok: false }))
    dialog(submit)
    openBatch(['notes/a.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())

    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(submit).not.toHaveBeenCalled()

    typeDestination('notes/archive')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })

  // While the request is in flight the dialog is inert *and* stays up: the answer
  // belongs under the field that typed it.
  it('in flight: both buttons inert, and the backdrop does not dismiss', async () => {
    let release: () => void = () => {}
    const waiting = new Promise<{ ok: boolean }>((resolve) => {
      release = () => resolve({ ok: true })
    })
    const submit = vi.fn(() => {
      act(() => useTreeStore.getState().setMoveBusy(true))
      return waiting
    })
    dialog(submit)
    openBatch(['notes/a.md', 'notes/b.md'], 'notes')
    await waitFor(() => expect(field()).toBeTruthy())
    typeDestination('notes/archive')

    fireEvent.click(confirmButton())
    await waitFor(() => expect(useTreeStore.getState().movePrompt?.busy).toBe(true))
    expect(confirmButton()).toBeDisabled()
    expect(field()).toBeDisabled()
    expect(document.querySelector('[data-testid="tree-move-cancel"]')).toBeDisabled()

    const container = document.querySelector('.MuiDialog-container')
    if (!container) throw new Error('no backdrop to click')
    fireEvent.mouseDown(container)
    fireEvent.click(container)
    expect(useTreeStore.getState().movePrompt).not.toBeNull()

    act(() => release())
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })
})
