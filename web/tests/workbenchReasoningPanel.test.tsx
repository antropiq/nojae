import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { LIVE_MIN_ROWS, ReasoningPanel } from '../src/features/workbench/reasoning/ReasoningPanel'
import {
  clearRowCaches,
  rowsOf,
  timelineOf,
  toolLabel,
  windowOf,
  type TimelineEntry,
} from '../src/features/workbench/reasoning/timeline'
import {
  emptyAssistant,
  useChatStore,
  type ChatMessage,
  type MessageBlock,
} from '../src/store/chat'
import type { ToolCallEntry } from '../src/shared/domain/chat-message'

// ---------------------------------------------------------------------------
// The reasoning panel: the timeline, its window, and the Live View's two
// behaviours.
//
// The line cut and the window are `shared/domain/`'s, and they are asserted
// there. What this file pins is the panel's half of the contract:
//
//   * a long stream does not grow the DOM beyond the window's bound, while the
//     bytes stay in the block text — what leaves the panel is screen, never
//     content, so a save or a copy never loses a byte;
//   * the Live View off keeps every row;
//   * the rows are cut in columns, incrementally, from each flow's own cache;
//   * the timeline is the replies' blocks in emission order, and a tool badge
//     keeps its slot between the two flows it sits under;
//   * the window is frozen for one inference, so a box that changes mid-flux
//     cannot prune or resurrect blocks under the reader's eyes.
//
// jsdom lays nothing out, so the two numbers the panel measures are stated here
// on the elements it reads them from: the box's height, one row's height, and the
// probe's advance width (100 characters over 100 px — one column per character).
// The box is 208 px against a 20 px row on purpose: whether or not the list's own
// padding resolves in jsdom, the capacity the panel reads is 10 rows.
// ---------------------------------------------------------------------------

const ROW_HEIGHT = 20
const BOX_HEIGHT = 208
const PROBE_WIDTH = 100
const WINDOW_ROWS = 10

// The observers the panel registers, so a case can tell it the box moved.
let observers: ResizeObserverCallback[] = []

const observersTarget = {
  observe() {},
  unobserve() {},
  disconnect() {},
} as unknown as ResizeObserver

class ImmediateObserver {
  constructor(callback: ResizeObserverCallback) {
    observers.push(callback)
  }

  // A real ResizeObserver answers once as soon as it observes, and that first
  // callback is the panel's initial measurement — which is what lets a jsdom case
  // state the box and have it read back.
  observe(target: Element) {
    const callback = observers[observers.length - 1]
    callback?.([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver)
  }

  unobserve() {}
  disconnect() {}
}

function boxHeight(height: number): void {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: height,
  })
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', ImmediateObserver)
  boxHeight(BOX_HEIGHT)
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: PROBE_WIDTH,
  })
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      width: PROBE_WIDTH,
      height: ROW_HEIGHT,
      top: 0,
      left: 0,
      right: PROBE_WIDTH,
      bottom: ROW_HEIGHT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect
  clearRowCaches()
  useChatStore.setState({ messages: [], phase: 'idle', lotActive: false, liveView: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearRowCaches()
  useChatStore.setState({ messages: [], phase: 'idle', lotActive: false, liveView: true })
})

/** Tells every registered observer that the layout moved. */
function notifyResize() {
  const target = document.querySelector('[data-testid="reasoning-scroller"]')
  const entries = target ? [{ target } as ResizeObserverEntry] : []
  act(() => {
    for (const callback of observers) {
      callback(entries, observersTarget)
    }
  })
}

function flow(text: string): Extract<MessageBlock, { kind: 'reasoning' }> {
  return { kind: 'reasoning', text }
}

function badge(id: string, tool = 'read_file', server = 'fedit'): MessageBlock {
  return {
    kind: 'tool',
    tool: { id, tool, server, preview: '{}', bad: false, state: 'ok' },
  }
}

/** `count` rows of thinking, each its own hard-broken line. */
function rows(count: number, from = 0): string {
  return Array.from({ length: count }, (_, i) => `line ${from + i}`).join('\n')
}

function reply(blocks: MessageBlock[]): ChatMessage {
  return { ...emptyAssistant('reply-1'), blocks }
}

function seed(messages: ChatMessage[]): void {
  useChatStore.setState({ messages })
}

/** The rows the panel put in the DOM, minus its own zero-height measuring row. */
function paintedRows(): string[] {
  return screen
    .getAllByTestId('reasoning-line')
    .map((row) => row.textContent ?? '')
    .filter((text) => text !== 'x')
}

function onlyEntry(messages: ChatMessage[]): TimelineEntry {
  const [entry] = timelineOf(messages)
  if (!entry) throw new Error('the timeline answered no entry')
  return entry
}

describe('the Live View window, in the panel', () => {
  it('paints only what the box can hold, and keeps the tail', () => {
    seed([reply([flow(rows(40))])])
    render(<ReasoningPanel />)

    const shown = paintedRows()
    expect(shown).toHaveLength(WINDOW_ROWS)
    // The newest thinking is the part being read: the head is what leaves.
    expect(shown[shown.length - 1]).toBe('line 39')
    expect(shown[0]).toBe(`line ${40 - WINDOW_ROWS}`)
  })

  // The bound is on the DOM, never on the text: a save, a copy and the next
  // send's payload all read the block, and the block still holds every byte that
  // streamed.
  it('leaves the whole flow in the block text it saves and re-posts', () => {
    seed([reply([flow(rows(40))])])
    render(<ReasoningPanel />)

    expect(paintedRows()).toHaveLength(WINDOW_ROWS)
    const first = useChatStore.getState().messages[0]
    if (first?.role !== 'assistant') throw new Error('the thread lost its reply')
    const block = first.blocks[0]
    if (block?.kind !== 'reasoning') throw new Error('the timeline lost its flow')
    expect(block.text.split('\n')).toHaveLength(40)
    expect(block.text).toContain('line 0')
  })

  // The bound is the answer to a slow machine: an unbounded timeline is an
  // unbounded layout on every painted frame. Counted here on a stream far longer
  // than any box can hold.
  it('keeps the DOM bounded on a very long stream', () => {
    seed([reply([flow(rows(600))])])
    const panel = render(<ReasoningPanel />)

    const painted = panel.container.querySelectorAll('[data-testid="reasoning-line"]')
    expect(painted).toHaveLength(WINDOW_ROWS)
  })

  it('keeps every row when the Live View is off', () => {
    seed([reply([flow(rows(40))])])
    act(() => useChatStore.setState({ liveView: false }))
    render(<ReasoningPanel />)

    expect(paintedRows()).toHaveLength(40)
  })

  // A box that measures nothing (a headless host, a panel with no laid-out row)
  // reads as "no window", never as a window of nothing.
  it('paints everything when the box cannot be measured', () => {
    boxHeight(0)
    seed([reply([flow(rows(40))])])
    render(<ReasoningPanel />)

    expect(paintedRows()).toHaveLength(40)
  })

  // The window's floor: a font that measures oddly, or a dock folded to nothing,
  // must not reduce the panel to a sliver.
  it('never shrinks the window below its own floor', () => {
    boxHeight(160)
    seed([reply([flow(rows(40))])])
    render(<ReasoningPanel />)

    expect(paintedRows()).toHaveLength(LIVE_MIN_ROWS)
  })

  // At rest the window follows the box, so a folded dock or a focalised screen
  // resizes it before the next inference measures.
  it('follows the box while nothing streams', () => {
    seed([reply([flow(rows(40))])])
    const panel = render(<ReasoningPanel />)
    expect(paintedRows()).toHaveLength(WINDOW_ROWS)

    boxHeight(160)
    notifyResize()
    expect(paintedRows()).toHaveLength(LIVE_MIN_ROWS)

    panel.unmount()
  })

  // …and freezes for one inference: the box can change under the panel mid-flux,
  // and a window following it would prune or resurrect blocks under the reader's
  // eyes.
  it('keeps the window it decided when the reply started, while it streams', () => {
    seed([reply([flow(rows(40))])])
    render(<ReasoningPanel />)
    expect(paintedRows()).toHaveLength(WINDOW_ROWS)

    act(() => useChatStore.setState({ phase: 'answering' }))
    boxHeight(160)
    notifyResize()
    expect(paintedRows()).toHaveLength(WINDOW_ROWS)

    // Released when the reply ends, so the switch is usable again at the new size.
    act(() => useChatStore.setState({ phase: 'idle' }))
    notifyResize()
    expect(paintedRows().length).toBeLessThan(WINDOW_ROWS)
  })
})

describe('the rows of a flow', () => {
  it('cuts at the column budget, mid-word when the row holds no space', () => {
    const entry = onlyEntry([reply([flow('abcdefghijkl'.repeat(2))])])
    expect(rowsOf(entry, 4)).toEqual(['abcd', 'efgh', 'ijkl', 'abcd', 'efgh', 'ijkl'])
  })

  it('takes its budget from the measured probe, not a guess', () => {
    render(<ReasoningPanel />)
    const entry = onlyEntry([reply([flow('one two three four')])])
    // The probe says 100 columns, so the whole line is one row.
    expect(rowsOf(entry, PROBE_WIDTH)).toEqual(['one two three four'])
  })

  // The cost claim of the incremental cut: a finished row is final, and appending
  // text extends the same cache instead of re-deriving what is already on screen.
  it('extends the same row list as the flow grows', () => {
    const block = flow('the first')
    const entry = onlyEntry([reply([block])])
    const before = rowsOf(entry, 8)
    expect(before).toEqual(['the ', 'first'])
    const finished = before.length

    block.text += ' words arriving'
    const after = rowsOf(entry, 8)
    // The very same array, extended: the row already finished stayed put, and
    // only the one that was still being filled was re-derived.
    expect(after).toBe(before)
    expect(after[0]).toBe('the ')
    expect(after.length).toBeGreaterThan(finished)
  })

  // One cache per flow, not one per reply: two flows of the same reply are cut
  // independently, so a chunk never re-cuts a neighbour.
  it('keeps one row cache per flow', () => {
    const entries = timelineOf([reply([flow('one two'), flow('one two')])])
    expect(rowsOf(entries[0]!, 4)).toEqual(['one ', 'two'])
    expect(rowsOf(entries[1]!, 9)).toEqual(['one two'])
  })
})

describe('the timeline', () => {
  it('is every reply’s blocks, in emission order', () => {
    seed([
      { id: 'u1', role: 'user', raw: 'ask', streaming: false, images: [] },
      { ...emptyAssistant('a1'), blocks: [flow('thinking'), badge('t1'), flow('more')] },
      { ...emptyAssistant('a2'), blocks: [flow('second reply')] },
    ])

    const entries = timelineOf(useChatStore.getState().messages)
    expect(entries.map((entry) => entry.key)).toEqual(['a1:0', 'a1:1', 'a1:2', 'a2:0'])
    expect(entries[1]?.block.kind).toBe('tool')
  })

  // A badge is one row of the budget, cannot be cut, and keeps its slot between
  // the two flows it sits under.
  it('paints a badge between the flows it belongs to', () => {
    seed([reply([flow(rows(3)), badge('t1'), flow(rows(3, 100))])])
    render(<ReasoningPanel />)

    expect(paintedRows()).toEqual([
      'line 0',
      'line 1',
      'line 2',
      'line 100',
      'line 101',
      'line 102',
    ])
    expect(screen.getByTestId('reasoning-tool-badge').textContent).toContain('fedit::read_file')
  })

  it('names a bad tool call as itself, and a connector call by its route', () => {
    expect(toolLabel({ tool: 'read_files', server: '', bad: true })).toBe(
      'bad tool call · read_files',
    )
    expect(toolLabel({ tool: 'read_file', server: 'fedit' })).toBe('fedit::read_file')
    expect(toolLabel({ tool: 'lsp_pyright_hover', server: 'pyright' })).toBe('pyright::hover')
    expect(toolLabel({ tool: 'bare', server: '' })).toBe('bare')
  })
})

describe('the copy button on a tool badge', () => {
  // jsdom ships no `navigator.clipboard`; the property is put back as found.
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

  function stubClipboard() {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    return writeText
  }

  afterEach(() => {
    if (descriptor) {
      Object.defineProperty(globalThis.navigator, 'clipboard', descriptor)
    } else {
      Reflect.deleteProperty(globalThis.navigator, 'clipboard')
    }
  })

  // Without the whole text the copy can only be the hover detail, so the two
  // agree rather than drift.
  it('copies the whole call and result, not the hover’s cut', async () => {
    const writeText = stubClipboard()
    const call: ToolCallEntry = {
      id: 't1',
      tool: 'read_file',
      server: 'fedit',
      preview: '{"path": "a.ts"}',
      args: '{"path": "a.ts", "start": 1, "end": 900}',
      bad: false,
      state: 'ok',
      resultPreview: 'the first lines of the file\n... [truncated]',
      result: 'the first lines of the file\nand everything after them',
    }
    seed([reply([{ kind: 'tool', tool: call }])])
    render(<ReasoningPanel />)

    fireEvent.click(screen.getByTestId('tool-badge-copy'))
    await act(async () => {})

    expect(writeText).toHaveBeenCalledWith(
      'fedit · {"path": "a.ts", "start": 1, "end": 900}\n' +
        '→ the first lines of the file\nand everything after them',
    )
  })

  it('falls back to the previews for a call without the whole text', async () => {
    const writeText = stubClipboard()
    const call: ToolCallEntry = {
      id: 't1',
      tool: 'read_file',
      server: 'fedit',
      preview: '{"path": "a.ts"}',
      bad: false,
      state: 'ok',
      resultPreview: '214 lines',
    }
    seed([reply([{ kind: 'tool', tool: call }])])
    render(<ReasoningPanel />)
    const badge = screen.getByTestId('reasoning-tool-badge')
    expect(badge).toHaveAttribute('title', 'fedit · {"path": "a.ts"}\n→ 214 lines')

    fireEvent.click(screen.getByTestId('tool-badge-copy'))
    await act(async () => {})

    expect(writeText).toHaveBeenCalledWith('fedit · {"path": "a.ts"}\n→ 214 lines')
  })

  it('drops the hub and the result when the call has neither', async () => {
    const writeText = stubClipboard()
    seed([
      reply([
        {
          kind: 'tool',
          tool: {
            id: 't1',
            tool: 'bare',
            server: '',
            preview: '{}',
            bad: false,
            state: 'ok',
          },
        },
      ]),
    ])
    render(<ReasoningPanel />)

    fireEvent.click(screen.getByTestId('tool-badge-copy'))
    await act(async () => {})

    expect(writeText).toHaveBeenCalledWith('{}')
  })
})

describe('the window on the panel’s own inputs', () => {
  it('spends the budget from the newest block backwards', () => {
    const entries = timelineOf([reply([flow(rows(3)), flow(rows(3, 10))])])
    const kept = windowOf(entries, 4, PROBE_WIDTH)

    expect(kept.units.flatMap((unit) => unit.rows ?? [])).toEqual([
      'line 2',
      'line 10',
      'line 11',
      'line 12',
    ])
    expect(kept.dropped).toBe(2)
  })

  it('leaves a badge out rather than showing half a call', () => {
    const entries = timelineOf([reply([badge('t1'), flow(rows(3, 10))])])
    const kept = windowOf(entries, 3, PROBE_WIDTH)

    expect(kept.units.flatMap((unit) => unit.rows ?? [])).toEqual(['line 10', 'line 11', 'line 12'])
    expect(kept.dropped).toBe(0)
  })
})
