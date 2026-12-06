import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { TreeDialogs } from '../src/features/editor/tree/TreeDialogs'
import {
  deleteScopeLabel,
  deleteTitleLabel,
  dirtyBuffersWarning,
} from '../src/features/editor/tree/tree-dialog-labels'
import { TRASH_FOLDER, TRASH_RETENTION_DAYS, useEditorStore } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { resetTree, stubTreeRoutes } from './support/tree-harness'

// ---------------------------------------------------------------------------
// The delete confirmation, mounted for real.
//
// The route's rules (the gate, the subtree check, the trash) are asserted in
// tests/test_editorfs_write.py, and the buffer half — which tabs close, what the
// notice says — is `editorBuffers`/`workspaceTreeCommands`. What lives here is the
// dialog's own promise: it names the row the user looked at, says where the copy
// goes and for how long, warns about the one thing the trash cannot bring back,
// and never deletes on the gesture that opened it.
// ---------------------------------------------------------------------------

function mounted(shown = 0, onConfirm = vi.fn(async () => {})) {
  render(
    <Providers>
      <TreeDialogs
        onSubmitMove={async () => ({ ok: true })}
        onConfirmDelete={onConfirm}
        shownEntriesOf={() => shown}
      />
    </Providers>,
  )
  return onConfirm
}

function ask(row: { path: string; name: string; dir: boolean }): void {
  act(() => useEditorStore.getState().requestDelete(row))
}

function text(testid: string): string {
  return document.querySelector(`[data-testid="${testid}"]`)?.textContent ?? ''
}

beforeEach(() => {
  resetTree('/work/demo')
  stubTreeRoutes({})
  useNoticesStore.getState().clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the copy', () => {
  it('names the row, says the path is moved rather than erased, and quotes the trash', async () => {
    mounted()
    ask({ path: 'src/a.py', name: 'a.py', dir: false })

    await waitFor(() =>
      expect(screen.getByTestId('tree-delete-title')).toHaveTextContent('Delete a.py'),
    )
    expect(text('tree-delete-scope')).toContain('Deleting this file')
    expect(text('tree-delete-scope')).toContain('it is moved to the trash')
    expect(text('tree-delete-path')).toBe('src/a.py')
    expect(text('tree-delete-keeps')).toContain(`${TRASH_FOLDER}/`)
    expect(text('tree-delete-keeps')).toContain(`${TRASH_RETENTION_DAYS} days`)
  })

  it('a folder row says everything inside it goes too', () => {
    expect(deleteScopeLabel(true)).toBe('this folder and everything inside it')
    expect(deleteScopeLabel(false)).toBe('this file')
    expect(deleteScopeLabel(false, 3)).toBe('these 3 paths')
  })

  // A set names its count; a single row names the row.
  it('the title is honest for one row and for a set', () => {
    expect(deleteTitleLabel(['a.py'])).toBe('Delete a.py')
    expect(deleteTitleLabel(['a.py', 'b.py'])).toBe('Delete 2 paths')
  })

  // The tree is lazy, so a cached listing gives a *lower bound* only: the honest
  // sentence says so rather than counting a subtree the browser never listed.
  it('quotes the cached listing as a lower bound', async () => {
    mounted(4)
    ask({ path: 'src', name: 'src', dir: true })

    await waitFor(() => expect(text('tree-delete-count')).toContain('at least 4 items'))
    expect(text('tree-delete-count')).toContain('the full count is counted when the delete runs')
  })

  // Unsaved edits are the one thing the trash cannot bring back, so they get their
  // own sentence — and the honest singular.
  it('warns about the open buffers that hold unsaved work', () => {
    expect(dirtyBuffersWarning(0)).toBe('')
    expect(dirtyBuffersWarning(1)).toMatch(/An open buffer of this file/)
    expect(dirtyBuffersWarning(3)).toMatch(/3 open buffers under these paths/)
  })

  it('shows that warning when the prompt counts dirty buffers', async () => {
    mounted()
    ask({ path: 'src', name: 'src', dir: true })
    act(() =>
      useEditorStore.setState((state) => ({
        deletePrompt: state.deletePrompt ? { ...state.deletePrompt, dirtyBuffers: 2 } : null,
      })),
    )

    await waitFor(() => expect(text('tree-delete-warning')).toContain('they will be lost'))
  })
})

describe('the two answers', () => {
  // Nothing is deleted on the gesture that opened the dialog.
  it('asking deletes nothing', async () => {
    mounted()
    ask({ path: 'src/a.py', name: 'a.py', dir: false })

    await waitFor(() => expect(screen.getByTestId('tree-delete-dialog')).toBeTruthy())
    expect(useEditorStore.getState().deletePrompt?.paths.map((row) => row.path)).toEqual([
      'src/a.py',
    ])
  })

  // Cancel is the first button, so Esc, the backdrop and Enter-on-first-focus all
  // mean the non-destructive answer.
  it('Cancel keeps the file and asks nothing of the server', async () => {
    const onConfirm = mounted()
    ask({ path: 'src/a.py', name: 'a.py', dir: false })
    await waitFor(() => expect(screen.getByTestId('tree-delete-cancel')).toBeTruthy())

    fireEvent.click(screen.getByTestId('tree-delete-cancel'))
    await waitFor(() => expect(useEditorStore.getState().deletePrompt).toBeNull())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // Escape is the same answer as Cancel: the destructive one is never the keyboard
  // default of a confirm.
  it('Escape answers Cancel, not Delete', async () => {
    const onConfirm = mounted()
    ask({ path: 'src/a.py', name: 'a.py', dir: false })
    const container = await waitFor(() => {
      const node = document.querySelector('.MuiDialog-container')
      expect(node).not.toBeNull()
      return node
    })

    fireEvent.keyDown(container as HTMLElement, { key: 'Escape' })
    await waitFor(() => expect(useEditorStore.getState().deletePrompt).toBeNull())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // The destructive answer is the second button, and its hint says what it does.
  // The prompt goes before the request: a modal over a tree that is being re-listed
  // underneath it is the worst of both.
  it('Delete runs the request once, and the prompt is gone while the tree re-lists', async () => {
    const onConfirm = vi.fn(async () => {
      await useEditorStore.getState().confirmDelete()
    })
    mounted(0, onConfirm)
    ask({ path: 'src/a.py', name: 'a.py', dir: false })
    await waitFor(() => expect(screen.getByTestId('tree-delete-confirm')).toBeTruthy())

    expect(screen.getByTestId('tree-delete-confirm').getAttribute('title')).toBe(
      `Move src/a.py to the trash, kept for ${TRASH_RETENTION_DAYS} days`,
    )
    fireEvent.click(screen.getByTestId('tree-delete-confirm'))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(useEditorStore.getState().deletePrompt).toBeNull()
  })

  it('the dialog is not on screen while nothing is being answered', () => {
    mounted()
    expect(document.querySelector('[data-testid="tree-delete-dialog"]')).toBeNull()
    expect(document.querySelector('[data-testid="tree-move-dialog"]')).toBeNull()
  })
})
