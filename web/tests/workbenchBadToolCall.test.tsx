import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { ReasoningPanel } from '../src/features/workbench/reasoning/ReasoningPanel'
import { clearRowCaches } from '../src/features/workbench/reasoning/timeline'
import { Providers } from '../src/app/providers'
import {
  emptyAssistant,
  useChatStore,
  type MessageBlock,
  type ToolCallEntry,
} from '../src/store/chat'

// ---------------------------------------------------------------------------
// The badge a bad tool call paints in the reasoning timeline.
//
// A model that writes a tool call out as text instead of submitting it has its
// round repaired by the server (the backend's own suite covers that half), and
// the panel is told so with `bad: true` on the `tool_call` frame. What this file
// pins down is that the badge says **which failure it is** — not that a
// connector's call went wrong, which is what `state: 'error'` already means.
// ---------------------------------------------------------------------------

function badge(id: string, tool: Partial<ToolCallEntry>): MessageBlock {
  return {
    kind: 'tool',
    tool: {
      id,
      tool: 'read_file',
      server: '',
      preview: '{}',
      bad: false,
      state: 'ok',
      ...tool,
    },
  }
}

function seed(tools: MessageBlock[]): void {
  useChatStore.setState({ messages: [{ ...emptyAssistant('reply-1'), blocks: tools }] })
}

/** The one badge the seeded timeline paints. */
function oneBadge(): HTMLElement {
  render(
    <Providers>
      <ReasoningPanel />
    </Providers>,
  )
  const badges = screen.getAllByTestId('reasoning-tool-badge')
  expect(badges).toHaveLength(1)
  return badges[0] as HTMLElement
}

// The panel measures its own box, and jsdom has no observers.
class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoopObserver)
  clearRowCaches()
  useChatStore.setState({ messages: [], phase: 'idle', lotActive: false, liveView: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearRowCaches()
  useChatStore.setState({ messages: [], phase: 'idle', lotActive: false, liveView: true })
})

describe('the reasoning timeline badge', () => {
  it('names a bad tool call instead of a connector method', () => {
    seed([badge('b', { tool: 'read_files', server: '', bad: true, state: 'error' })])
    const el = oneBadge()

    expect(el.textContent).toContain('bad tool call')
    expect(el.textContent).toContain('read_files')
    expect(el).toHaveAttribute('data-bad', 'true')
  })

  it('leaves a connector call looking like one', () => {
    seed([badge('c', { tool: 'read_file', server: 'fedit', state: 'ok' })])
    const el = oneBadge()

    expect(el.textContent).toContain('fedit::read_file')
    expect(el.textContent).not.toContain('bad tool call')
    expect(el).toHaveAttribute('data-bad', 'false')
    expect(el).toHaveAttribute('data-state', 'ok')
  })

  it('keeps its own mark on a connector call that merely failed', () => {
    // `state: 'error'` already had a red glyph; that is a different failure and
    // must not be relabelled as a bad tool call.
    seed([badge('d', { tool: 'read_file', server: 'fedit', state: 'error' })])
    const el = oneBadge()

    expect(el).toHaveAttribute('data-state', 'error')
    expect(el).toHaveAttribute('data-bad', 'false')
    expect(el.textContent).not.toContain('bad tool call')
  })

  // A bad call whose result came back ok is still a bad call: the repair is about
  // how the call was written, not about whether it ran.
  it('is marked by the frame’s own flag, not by its result', () => {
    seed([badge('j', { tool: 'read_files', bad: true, state: 'ok' })])
    const el = oneBadge()

    expect(el).toHaveAttribute('data-bad', 'true')
    expect(el).toHaveAttribute('data-state', 'ok')
    expect(el.textContent).toContain('bad tool call')
  })
})

// The label is what makes the two failures readable apart from their colour, so
// it is asserted where the badge is drawn.
describe('the badge’s label', () => {
  it('drops a redundant language-server prefix and keeps a bare name bare', () => {
    seed([
      badge('k', { tool: 'lsp_pyright_hover', server: 'pyright' }),
      badge('l', { tool: 'bare', server: '' }),
    ])
    render(
      <Providers>
        <ReasoningPanel />
      </Providers>,
    )

    const [first, second] = screen.getAllByTestId('reasoning-tool-badge')
    expect(first?.textContent).toContain('pyright::hover')
    expect(second?.textContent).toContain('bare')
    expect(second?.textContent).not.toContain('::')
  })
})
