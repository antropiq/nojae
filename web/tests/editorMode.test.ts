import { beforeEach, describe, expect, it } from 'vitest'

import {
  badgeLabel,
  badgeTitle,
  editorMode,
  paneEditableNow,
  paneReadonlyNow,
} from '../src/store/editor-mode'
import { useEditorStore, type BufferRecord } from '../src/store/editor'
import { useNoticesStore } from '../src/store/notices'
import { useBatchStore } from '../src/store/batch'
import { useChatStore } from '../src/store/chat'

// Layer 1 (jsdom): the single rule behind the Editor panes — the mode the file
// tree's header *badge* states and the code pane enforces on Monaco. It lives
// outside both components precisely because those are two components, so the rule
// and the wording of the badge are asserted here rather than in either one.

function resetState() {
  useEditorStore.setState({ open: [], active: null, message: null })
  useChatStore.setState({ phase: 'idle' })
  useBatchStore.setState({ active: false })
  useNoticesStore.getState().clear()
}

// A view tab (a diff, a preview) carries no buffer state, so the minimal record is
// the honest one: the mode reads the *kind*, and the buffer facts only for a file.
function open(kind: 'file' | 'diff' | 'preview', path = 'a.py') {
  const key = kind === 'diff' ? `diff:${path}` : kind === 'preview' ? `preview:${path}` : path
  const record = {
    kind,
    key,
    path,
    name: path,
    language: 'python',
    truncated: false,
    truncatedAt: null,
    ...(kind === 'file'
      ? {
          text: '',
          baseline: '',
          dirty: false,
          mtime: 1,
          size: 0,
          binary: false,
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
      : {
          original: '',
          modified: '',
          status: 'modified',
          baseline: 'head',
          renamedFrom: null,
          source: 'git',
        }),
  } as BufferRecord
  useEditorStore.setState((state) => ({ open: [...state.open, record], active: key }))
}

/** The active record, with one of its flags moved. */
function mark(change: Record<string, unknown>): void {
  useEditorStore.setState((state) => ({
    open: state.open.map((item) => (item.key === state.active ? { ...item, ...change } : item)),
  }))
}

describe('one rule, shown and enforced', () => {
  beforeEach(resetState)

  it('is read_write with nothing open and an idle WorkBench', () => {
    expect(editorMode()).toBe('read_write')
    expect(paneEditableNow()).toBe(true)
    expect(paneReadonlyNow()).toBe(false)
    expect(badgeLabel()).toBe('read-write')
  })

  // A reply in flight is not a lock: the human may write while an agent works, and the
  // mtime guard is what protects the agent's edit.
  it('stays read_write for the whole duration of a streamed reply', () => {
    open('file')
    for (const phase of ['waiting', 'reasoning', 'answering', 'reconnecting'] as const) {
      useChatStore.setState({ phase })
      expect(editorMode()).toBe('read_write')
      expect(paneReadonlyNow()).toBe(false)
      expect(badgeLabel()).toBe('read-write')
    }
    useChatStore.setState({ phase: 'idle' })
    expect(paneReadonlyNow()).toBe(false)
  })

  it('is read-only while the active tab is a diff, idle chat or not', () => {
    open('diff')
    expect(editorMode()).toBe('read_only')
    expect(badgeTitle()).toContain('this tab is a diff')
    // The neighbouring file buffer of the same path is editable again: the rule
    // follows the *active* tab, not the paths that are open.
    open('file')
    expect(editorMode()).toBe('read_write')
  })

  // A preview tab is a reader too: with nothing to type into, an *editable* badge
  // would be a promise the pane cannot keep.
  it('is read-only while the active tab is a preview, idle chat or not', () => {
    open('preview')
    expect(editorMode()).toBe('read_only')
    expect(paneReadonlyNow()).toBe(true)
    expect(badgeLabel()).toBe('read-only')
    expect(badgeTitle()).toContain('Read-only — this tab shows the rendered Markdown of the file.')
    // The sibling buffer of the same path is editable again — the rule follows the
    // active *tab*, and it is the view rule, not a diff-specific one.
    open('file')
    expect(editorMode()).toBe('read_write')
  })

  // The badge is where a pane-wide state is explained, so the freshness answer about
  // the buffer on screen rides in its title — the chip marks *which* tab, the badge
  // says what is true of the pane.
  it('explains a buffer the disk moved under', () => {
    open('file')
    mark({ stale: true })
    expect(badgeTitle()).toContain('changed on disk')
    // The mode itself does not change: staleness is not a lock on the surface.
    expect(editorMode()).toBe('read_write')
  })

  it('explains a buffer whose file is gone', () => {
    open('file')
    mark({ deleted: true })
    expect(badgeTitle()).toContain('gone from disk')
  })

  // Batch mode owns the conversation between two task turns with its `active` flag.
  // A lot is a state the user left running unattended, so the pane must not invite a
  // write into the files its tasks edit.
  it('is read-only while a batch runs, in the idle gap between its turns', () => {
    open('file')
    useChatStore.setState({ phase: 'idle' })
    useBatchStore.setState({ active: true })
    expect(editorMode()).toBe('read_only')
    expect(paneReadonlyNow()).toBe(true)
    expect(badgeTitle()).toContain('a batch is running')
    expect(badgeTitle()).toContain('Saving is refused until the lot stops')

    // The lot ending gives the pane back.
    useBatchStore.setState({ active: false })
    expect(editorMode()).toBe('read_write')
  })

  // The badge is the only pane-wide indicator that survives a tab switch, so a dirty
  // buffer gets its unsaved state named — in wording the mode can honour.
  it('mentions unsaved work, and only promises Ctrl+S when the pane is editable', () => {
    open('file')
    expect(badgeTitle()).not.toContain('not on disk')
    mark({ dirty: true })
    expect(badgeTitle()).toContain('not on disk yet (Ctrl+S writes them)')

    // Locked pane, same buffer: the same news without the promise.
    useBatchStore.setState({ active: true })
    expect(badgeTitle()).toContain('cannot be written until the pane is editable')
    expect(badgeTitle()).not.toContain('Ctrl+S')
  })

  // "Why did my Ctrl+S do nothing?" — the refusal this path is under gets the last
  // word in the title, quoted from the notice the write raised. A refusal is not a
  // lock: the pane stays editable, and the title carries no sibling path's news.
  it('quotes this path refusal without locking the pane', () => {
    open('file')
    mark({ dirty: true })
    expect(editorMode()).toBe('read_write')

    useNoticesStore
      .getState()
      .notice(
        'error',
        'Could not save a.py: the file changed on disk since it was read',
        'a.py',
      )
    expect(editorMode()).toBe('read_write')
    expect(badgeTitle()).toContain('Could not save a.py: the file changed on disk')

    // A refusal about another path is not this badge's business.
    useNoticesStore.getState().notice('error', 'Could not save other.py: refused', 'other.py')
    expect(badgeTitle()).not.toContain('other.py')
  })

  // The badge is the pane's "why did that do nothing?" answer, so it names the one
  // reader the mode does not lock — the language server behind Ctrl+click, hover and
  // find-references. It must be true in *both* modes: the server answers whether the
  // pane is editable or read-only.
  it('names the language server as a reader that works in both modes', () => {
    open('file')
    expect(badgeTitle()).toContain('the language server answers in both modes')

    useBatchStore.setState({ active: true })
    expect(badgeTitle()).toContain('the language server answers in both modes')
  })

  // A view tab has no buffer and no language server either, so the sentence belongs
  // to a file buffer only.
  it('does not promise the language server on a diff or a preview tab', () => {
    open('diff')
    expect(badgeTitle()).not.toContain('language server')
    useEditorStore.setState({ open: [], active: null })
    open('preview')
    expect(badgeTitle()).not.toContain('language server')
  })
})
