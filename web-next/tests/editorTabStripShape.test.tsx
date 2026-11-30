import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, act, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { TabStrip } from '../src/features/editor/buffers/TabStrip'
import { TAB_STRIP_MIN_HEIGHT } from '../src/features/editor/buffers/tab-strip-rules'
import { density } from '../src/app/theme/density'
import {
  diffRecordFrom,
  fileRecordFrom,
  previewRecordFrom,
  type BufferRecord,
} from '../src/shared/domain/editor-buffers'
import { useEditorStore } from '../src/store/editor'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// The tab strip's vertical shape.
//
// The old file read `src/styles/theme.css` for this — the same technique
// `monacoRevealClamp` used for the find widget, and for the same reason: what the
// browser finally draws is the e2e layer's to measure, but the properties that
// decide it are easy to undo by accident, and a chip two pixels taller than its
// siblings is a bug no unit test would otherwise see.
//
// There is no stylesheet to read in the target: the geometry is the component's
// own, so the same rules are asserted on the elements the theme is written onto.
// They are the two halves of one visual fix:
//
//   1. the strip caps itself at a height the chips inherit;
//   2. the name and the × sit *centred* in it — which is the half that was
//      actually broken once, when the framework gave every button in the app a
//      bottom margin that pushed both of them up inside a short cell.
//
// The margin reset is asserted by *which elements carry it*, because that is what
// keeps the fix narrow: zeroing every button would undo a deliberate gap
// somewhere else in the app.
// ---------------------------------------------------------------------------

const REM = 16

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

function styles(testid: string): CSSStyleDeclaration {
  const el = document.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`no element for ${testid}`)
  return getComputedStyle(el)
}

function remOf(value: string): number {
  const px = Number.parseFloat(value)
  return Number.isFinite(px) ? px / REM : Number.NaN
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspace: '/w', field: '/w', booted: true })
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

describe('the tab strip is a little shorter than it was', () => {
  it('caps the header strip at a height the chips inherit', () => {
    const header = styles('editor-area-head')
    // A `min-height` and not a fixed height: a chip with the stale marker still has
    // to be able to grow it, and the chips stretch to whatever it settles at.
    expect(header.minHeight).not.toBe('')
    expect(header.height).toBe('auto')
    // Shorter than the 2.1rem it was. Asserted as a bound rather than an exact
    // number so a later nudge is allowed — the *direction* is the change.
    expect(remOf(header.minHeight)).toBeLessThan(2.1)
    // And the strip takes its number from the density token, not from a literal of
    // its own: the tab strip is one of the four dense surfaces.
    expect(remOf(header.minHeight)).toBe(density.rowHeight / REM)
    expect(TAB_STRIP_MIN_HEIGHT).toBe(density.rowHeight)
  })

  it('stretches the chips to the strip instead of sizing them', () => {
    const strip = styles('editor-tab-strip')
    const chip = styles('editor-tab')
    expect(strip.alignItems).toBe('stretch')
    // A chip is a cell of the strip, not a floating card: no gap, no radius, and it
    // never shrinks below its label.
    expect(chip.borderRadius).toBe('0px')
    expect(chip.flexGrow).toBe('0')
    expect(chip.flexShrink).toBe('0')
  })
})

describe('the name and the × are centred in the chip', () => {
  it('zeroes the button margin on the chip’s own buttons, and only those', () => {
    // The three buttons of the chip — the name, the ×, and the freshness marker.
    const chipButtons = document.querySelectorAll(
      '[data-testid="editor-tab"] button, [data-testid="editor-tab"] [data-testid="editor-tab-stale"]',
    )
    expect(chipButtons.length).toBeGreaterThan(2)
    for (const el of chipButtons) {
      expect(getComputedStyle(el).margin).toBe('0px')
    }
    // The reset belongs to the chip's buttons and nothing else: the spacing between
    // them is the cell's own flex gap, and a button outside the strip keeps the
    // framework's padding. A rule that reached every control in the app would undo a
    // deliberate gap somewhere else.
    expect(styles('editor-tab').gap).not.toBe('0px')
    expect(styles('editor-save').padding).not.toBe('0px')
  })

  it('builds the cell out of flexbox rather than a measured height', () => {
    // `height: 100%` against a `stretch` parent is 100% of the *content* box, plus
    // the button's own padding: it made the button taller than its cell.
    // `align-self: stretch` is the same intent without the arithmetic.
    const name = styles('editor-tab-name')
    expect(name.alignSelf).toBe('stretch')
    expect(name.height).not.toBe('100%')
    expect(styles('editor-tab').alignItems).toBe('center')
  })

  it('keeps the × glyph’s line box out of the centring', () => {
    // The glyph is centred — as long as its own line box is not padded out by an
    // inherited line-height, which is what the unitless value prevents.
    const close = styles('editor-tab-close')
    expect(close.lineHeight).toBe('1')
    expect(close.display).toBe('inline-flex')
    expect(close.alignItems).toBe('center')
    expect(close.justifyContent).toBe('center')
  })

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

  it('scrolls sideways under the pointer, and clips nothing else', () => {
    const strip = styles('editor-tab-strip')
    // The overflow behaviour is the point of not using `Tabs`.
    expect(strip.overflowX).toBe('auto')
    expect(strip.overflowY).toBe('hidden')
    expect(strip.scrollbarWidth).toBe('thin')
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
