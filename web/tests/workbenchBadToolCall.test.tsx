import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { ReasoningPanel } from '../src/features/workbench/reasoning/ReasoningPanel'
import { clearRowCaches } from '../src/features/workbench/reasoning/timeline'
import { Providers } from '../src/app/providers'
import { roleColor, theme, type ColorRole } from '../src/app/theme'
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
//
// DESIGN-SYSTEM §2.1 is the other half: a bad tool call is red, and a connector's
// own failure must not end up the same red. Colour is reached only through a
// role, so the expectation is spelled from the theme's role map rather than as a
// hex value — which is what keeps a later palette refinement a theme edit instead
// of a search-and-replace in this file.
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

/** The colour a role answers with, as the badge's own style states it. */
function role(role: ColorRole): string {
  return roleColor(theme, role)
}

/** The two colours a badge carries: its own surface, and its mark. */
function tonesOf(el: HTMLElement): { text: string; mark: string } {
  const mark = el.firstElementChild
  return {
    text: getComputedStyle(el).color,
    mark: mark ? getComputedStyle(mark).color : '',
  }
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

describe('the two failures apart, by role', () => {
  // The failure is the call itself — nothing was dispatched — so the red is on
  // the whole badge, and it must not read like one of the connector's own gone
  // wrong.
  it('paints a bad call with the error role, all over the badge', () => {
    seed([badge('e', { tool: 'read_files', bad: true, state: 'error' })])
    const tones = tonesOf(oneBadge())

    expect(tones.text).toBe(role('error'))
    expect(tones.mark).toBe(role('error'))
  })

  it('paints a connector’s own failure with the warning role', () => {
    seed([badge('f', { tool: 'read_file', server: 'fedit', state: 'error' })])
    const tones = tonesOf(oneBadge())

    expect(tones.mark).toBe(role('warning'))
    // The badge itself stays a neutral surface: only its mark carries the verdict.
    expect(tones.text).toBe(role('text'))
  })

  // The rule in its checkable form: the two are never the same colour, because
  // they are never the same role.
  it('keeps the two failures on different colours', () => {
    seed([badge('g', { tool: 'read_files', bad: true, state: 'error' })])
    const bad = tonesOf(oneBadge())
    cleanup()

    seed([badge('h', { tool: 'read_file', server: 'fedit', state: 'error' })])
    const failed = tonesOf(oneBadge())

    expect(bad.mark).not.toBe(failed.mark)
    expect(bad.text).not.toBe(failed.text)
  })

  it('marks a call that came back clean as clean', () => {
    seed([badge('m', { tool: 'read_file', server: 'fedit', state: 'ok' })])
    expect(tonesOf(oneBadge()).mark).toBe(role('success'))
  })

  // A running call is neither failure, and says so with its own quiet mark.
  it('leaves a running call uncoloured', () => {
    seed([badge('i', { tool: 'read_file', server: 'fedit', state: 'running' })])
    const tones = tonesOf(oneBadge())

    expect(tones.mark).toBe(role('textMuted'))
    expect(tones.text).toBe(role('text'))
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
