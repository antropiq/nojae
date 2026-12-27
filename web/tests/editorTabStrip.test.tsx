import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, act, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { TabStrip } from '../src/features/editor/buffers/TabStrip'
import {
  diffRecordFrom,
  fileRecordFrom,
  previewRecordFrom,
  type BufferRecord,
} from '../src/shared/domain/editor-buffers'
import { useEditorStore } from '../src/store/editor'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// What the tab strip does: it is a keyboard-navigable tablist, it turns a
// vertical notch into sideways scrolling when its chips overflow, it closes a
// chip on middle-click (asking first when the buffer is dirty), its freshness
// marker re-raises the conflict, and its tooltip carries the full file name.
// The strip's pixel geometry is the e2e layer's to measure, so nothing about it
// is asserted here.
// ---------------------------------------------------------------------------

function records(): BufferRecord[] {
  return [
    fileRecordFrom(
      {
        path: 'src/a.py',
        text: 'one\n',
        mtime: 1000,
        size: 4,
        language: 'python',
        binary: false,
        truncated: false,
        encoding: 'utf-8',
      },
      'src/a.py',
    ),
    // A stale buffer: the chip carries the marker, which is the case that has to be
    // able to grow the row rather than overflow it. The conflict is the record's, so
    // the marker has something to raise again.
    {
      ...fileRecordFrom(
        {
          path: 'src/b.py',
          text: 'two\n',
          mtime: 1000,
          size: 4,
          language: 'python',
          binary: false,
          truncated: false,
          encoding: 'utf-8',
        },
        'src/b.py',
      ),
      dirty: true,
      text: 'edited\n',
      stale: true,
      conflict: 'stale',
      conflictAt: 1,
      conflictDetail: { diskMtime: 2000, bufferMtime: 1000 },
    },
    diffRecordFrom(
      {
        path: 'src/a.py',
        language: 'python',
        status: 'modified',
        baseline: 'head',
        repoRoot: '/r',
        atToplevel: true,
        binary: false,
        truncated: false,
        original: 'a\n',
        modified: 'b\n',
      },
      'src/a.py',
    ),
    previewRecordFrom(
      {
        path: 'notes.md',
        text: '# t\n',
        mtime: 1000,
        size: 4,
        language: 'markdown',
        binary: false,
        truncated: false,
        encoding: 'utf-8',
      },
      'notes.md',
      '<h1>t</h1>',
    ),
  ]
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace: '/w', booted: true })
  useEditorStore.setState({
    open: records(),
    active: 'src/a.py',
    message: null,
    conflict: null,
    conflictDismissedAt: 0,
    closePrompt: null,
  })
  render(
    <Providers>
      <TabStrip />
    </Providers>,
  )
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe('a dirty chip marks itself', () => {
  it('puts the dirty dot before the name, so an ellipsis cannot push it away', () => {
    act(() =>
      useEditorStore.setState((state) => ({
        open: state.open.map((item) =>
          item.key === 'src/a.py' && item.kind === 'file' ? { ...item, dirty: true } : item,
        ),
      })),
    )
    const chip = document.querySelector('[data-testid="editor-tab"]')
    const dot = chip?.querySelector('[data-testid="editor-tab-dirty"]')
    const label = chip?.querySelector('[data-testid="editor-tab-label"]')
    if (!dot || !label) throw new Error('the dirty chip carries no dot or no label')
    // A filled dot is the conventional dirty state; it carries no text, so it gets a
    // label for screen readers instead of an asterisk.
    expect(dot.getAttribute('aria-hidden')).toBe('true')
    // The dot comes first inside the name button, so the ellipsis that clips the
    // label at the end can never take it away.
    expect(dot.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(chip?.textContent).toContain('(unsaved changes)')
  })
})

describe('the chip carries the full file name as its tooltip', () => {
  it('shows the whole name, not the path, however long the name is', () => {
    const longName = 'a-very-long-file-name-that-cannot-fit-in-one-tab.ts'
    act(() =>
      useEditorStore.setState((state) => ({
        open: [
          ...state.open,
          fileRecordFrom(
            {
              path: `src/${longName}`,
              text: 'three\n',
              mtime: 1000,
              size: 6,
              language: 'typescript',
              binary: false,
              truncated: false,
              encoding: 'utf-8',
            },
            `src/${longName}`,
          ),
        ],
      })),
    )
    const chips = document.querySelectorAll('[data-testid="editor-tab"]')
    const chip = chips[chips.length - 1]
    // The fixed tab width ellipsises the label; the tooltip is where the whole
    // file name is read, and it is the name rather than the path.
    expect(chip?.getAttribute('title')).toBe(longName)
  })
})

describe('the chip carries its record’s path', () => {
  it('answers to the path it was opened from, whatever kind of tab it is', () => {
    const chips = [...document.querySelectorAll('[data-testid="editor-tab"]')]
    // One chip per record, in the order they were opened, each carrying its own path:
    // the file, the stale file, the diff of the same file, and the preview. The path is
    // what lets a spec reach a chip that a move has re-pointed, since the name is
    // unchanged by a move.
    expect(chips.map((chip) => chip.getAttribute('data-path'))).toEqual([
      'src/a.py',
      'src/b.py',
      'src/a.py',
      'notes.md',
    ])
  })
})

describe('the strip is a tablist, not a Material tab bar', () => {
  it('is a scrollable list with one tab per buffer and a roving tabindex', () => {
    const strip = document.querySelector('[data-testid="editor-tab-strip"]')
    expect(strip?.getAttribute('role')).toBe('tablist')
    expect(strip?.getAttribute('aria-label')).toBe('Open files')
    const tabs = document.querySelectorAll('[role="tab"]')
    expect(tabs).toHaveLength(4)
    // Only the selected chip is in the tab order.
    expect(document.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1)
    expect(document.querySelectorAll('[role="tab"][tabindex="-1"]')).toHaveLength(3)
    // The selected one names the panel it controls.
    const selected = document.querySelector('[role="tab"][aria-selected="true"]')
    expect(selected?.getAttribute('aria-controls')).toBe('editor-pane')
    expect(selected?.id).toBe('editor-tab-0')
  })

  it('names the whole strip by what is unsaved in it', () => {
    // One of the four records is dirty from the start, and the strip says so.
    expect(document.querySelector('[data-testid="editor-tab-strip"]')?.getAttribute('title')).toBe(
      '1 unsaved',
    )
    act(() =>
      useEditorStore.setState((state) => ({
        open: state.open.map((item) => (item.kind === 'file' ? { ...item, dirty: true } : item)),
      })),
    )
    expect(document.querySelector('[data-testid="editor-tab-strip"]')?.getAttribute('title')).toBe(
      '2 unsaved',
    )
  })
})

// The two behaviours the strip owns that a pure helper test cannot show: the wheel
// reaching the *mounted* scroller, and the arrow keys moving the selection with the
// caret following it.
describe('the strip under the pointer and on the keyboard', () => {
  function stripEl(): HTMLElement {
    const el = document.querySelector('[data-testid="editor-tab-strip"]')
    if (!el) throw new Error('no strip')
    return el as HTMLElement
  }

  it('scrolls sideways under a vertical notch once its chips overflow', () => {
    const strip = stripEl()
    // jsdom lays nothing out, so the overflow is stated directly: the helper's own
    // rule is `tabStripWheel.test.ts`, what is shown here is that the listener is
    // bound to this element, non-passively, and moves it.
    Object.defineProperty(strip, 'scrollWidth', { value: 1000, configurable: true })
    Object.defineProperty(strip, 'clientWidth', { value: 400, configurable: true })
    const event = new WheelEvent('wheel', { deltaY: 120, cancelable: true })
    strip.dispatchEvent(event)

    expect(strip.scrollLeft).toBe(120)
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves the event alone while every chip fits, so the pane keeps its scroll', () => {
    const strip = stripEl()
    Object.defineProperty(strip, 'scrollWidth', { value: 400, configurable: true })
    Object.defineProperty(strip, 'clientWidth', { value: 400, configurable: true })
    const event = new WheelEvent('wheel', { deltaY: 120, cancelable: true })
    strip.dispatchEvent(event)

    expect(strip.scrollLeft).toBe(0)
    expect(event.defaultPrevented).toBe(false)
  })

  it('moves the selection with the arrow keys, and wraps at both ends', () => {
    const strip = stripEl()
    expect(useEditorStore.getState().active).toBe('src/a.py')

    fireEvent.keyDown(strip, { key: 'ArrowRight' })
    expect(useEditorStore.getState().active).toBe('src/b.py')

    fireEvent.keyDown(strip, { key: 'End' })
    expect(useEditorStore.getState().active).toBe('preview:notes.md')

    fireEvent.keyDown(strip, { key: 'ArrowRight' })
    expect(useEditorStore.getState().active).toBe('src/a.py')

    fireEvent.keyDown(strip, { key: 'ArrowLeft' })
    expect(useEditorStore.getState().active).toBe('preview:notes.md')

    // A key the strip does not own is left to the browser.
    fireEvent.keyDown(strip, { key: 'x' })
    expect(useEditorStore.getState().active).toBe('preview:notes.md')
  })

  it('closes a chip with the middle button, and asks first when it is dirty', () => {
    const chips = [...document.querySelectorAll('[data-testid="editor-tab"]')]
    const dirty = chips[1]
    if (!dirty) throw new Error('no second chip')
    fireEvent.mouseUp(dirty, { button: 1 })

    // The dirty buffer answers with the prompt rather than dropping its edits.
    expect(useEditorStore.getState().closePrompt).toMatchObject({ key: 'src/b.py' })
    expect(useEditorStore.getState().open).toHaveLength(4)

    act(() => useEditorStore.getState().cancelClose())
    fireEvent.mouseUp(chips[2] as Element, { button: 1 })
    expect(useEditorStore.getState().open.map((item) => item.key)).not.toContain('diff:src/a.py')
  })

  it('raises the conflict again from the freshness marker', () => {
    const marker = document.querySelector('[data-testid="editor-tab-stale"]')
    if (!marker) throw new Error('the stale chip carries no marker')
    fireEvent.click(marker)

    expect(useEditorStore.getState().active).toBe('src/b.py')
    expect(useEditorStore.getState().conflict).toMatchObject({ key: 'src/b.py', kind: 'stale' })
  })
})

// The save toolbar's place in the row is a structural contract, not a pixel one: the
// buttons live in their own container, that container sits *beside* the scroller (so it
// never scrolls away with the chips), and it is the row's last element however many tabs
// are open — which is what keeps it pinned to the right edge instead of trailing the last
// tab. jsdom lays nothing out, so the right-edge alignment itself is the e2e layer's to
// measure; what is asserted here is the structure that makes it hold.
describe('the save toolbar is pinned beside the strip, not inside it', () => {
  it('holds the save buttons in a container that is not the scrolling strip', () => {
    const toolbar = document.querySelector('[data-testid="editor-save-toolbar"]')
    if (!toolbar) throw new Error('no save toolbar')
    // The save affordance lives inside the toolbar...
    expect(toolbar.querySelector('[data-testid="editor-save"]')).not.toBeNull()
    // ...and the toolbar is not a child of the scroller, so the chips scrolling sideways
    // can never carry the save button out of sight.
    const strip = document.querySelector('[data-testid="editor-tab-strip"]')
    expect(strip?.contains(toolbar)).toBe(false)
  })

  it('stays the row\'s last element however many tabs are open', () => {
    const head = document.querySelector('[data-testid="editor-area-head"]')
    if (!head) throw new Error('no head')
    const lastTestId = () => head.lastElementChild?.getAttribute('data-testid')
    expect(lastTestId()).toBe('editor-save-toolbar')

    // Adding a tab grows the strip, but the toolbar remains the row's last element — its
    // position in the row does not depend on the tab count.
    act(() =>
      useEditorStore.setState((state) => ({
        open: [
          ...state.open,
          fileRecordFrom(
            {
              path: 'src/c.py',
              text: 'three\n',
              mtime: 1000,
              size: 6,
              language: 'python',
              binary: false,
              truncated: false,
              encoding: 'utf-8',
            },
            'src/c.py',
          ),
        ],
      })),
    )
    expect(lastTestId()).toBe('editor-save-toolbar')
  })
})
