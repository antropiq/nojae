import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { Composer } from '../src/features/workbench/composer/Composer'
import { AgentsDialog } from '../src/features/settings/AgentsDialog/AgentsDialog'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { tr } from '../src/shared/i18n'
import { resetChat } from './support/chat-harness'
import {
  agentsBody,
  dialogRows,
  resetAgents,
  stubAgentRoutes,
  type RecordedCall,
} from './support/agents-harness'

// ---------------------------------------------------------------------------
// The pencil beside the mode dropdown, over a mounted composer.
//
// The card it opens is judged in `agentModesDialog.test.tsx` and every rule
// behind it in `agentModes.test.ts`. What lives here is the *affordance*: that the
// button sits in the mode column next to the select, which states of the app make
// it inert, that it is reachable when the dropdown's list failed to load, and that
// opening the card reads the list and writes nothing.
//
// The composer is mounted for real because enablement is its own composition of
// the chat phase and the batch flag — a rule no store function owns. The card is
// mounted beside it, as the app shell mounts it, because the pencil's whole job is
// to open it.
// ---------------------------------------------------------------------------

let calls: RecordedCall[] = []

function pencil(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-testid="composer-agent-edit"]')
  if (!found) throw new Error('no pencil')
  return found
}

function select(): HTMLSelectElement | null {
  return document.querySelector<HTMLSelectElement>('select[aria-label="Agent mode"]')
}

function messageText(): string {
  return document.querySelector('[data-testid="agents-message"]')?.textContent ?? ''
}

/** The composer as the WorkBench mounts it, with the card the pencil opens. */
function mountComposer({
  batchActive = false,
  listFailed = false,
}: {
  batchActive?: boolean
  /** The other half of the composer's state: a list that never answered. */
  listFailed?: boolean
} = {}): void {
  const agents = listFailed ? undefined : agentsBody({ rows: dialogRows() })
  render(
    <Providers>
      <Composer
        {...{ agents }}
        config={{ models: [] }}
        batch={{ active: batchActive }}
        onEditAgents={() => useAgentsStore.getState().openDialog()}
      />
      <AgentsDialog />
    </Providers>,
  )
}

/** Lets the queued reads answer and the render that follows them land. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

async function openCard(): Promise<void> {
  fireEvent.click(pencil())
  await flush()
}

function reads(route: string): number {
  return calls.filter((call) => call.method === 'GET' && call.url === route).length
}

beforeEach(() => {
  vi.useFakeTimers()
  resetChat()
  resetAgents()
  calls = stubAgentRoutes()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the pencil beside the mode dropdown', () => {
  it('renders in the mode column, immediately after the select', async () => {
    mountComposer()
    await flush()

    expect(pencil()).toBeInTheDocument()
    // The pencil glyph the app already draws.
    expect(pencil().querySelector('svg')).not.toBeNull()
    // Same row, and the pencil is the select's next sibling: the layout promise
    // the e2e spec measures is "the pencil joined the column, nothing moved". The
    // select's own wrapper is what sits in the row, so the row is asked to hold
    // the select first and the pencil second — not a Material class.
    const row = pencil().parentElement
    expect(row).not.toBeNull()
    expect(row?.children[1]).toBe(pencil())
    expect(row?.children[0]?.contains(select() as Element)).toBe(true)
    // Named, so the affordance says what it opens.
    expect(pencil().getAttribute('aria-label')).toContain('modes')
    expect(pencil().title).toContain('modes')
    // …but not with the *select's* name: a query for "Agent mode" must keep
    // answering one element, or the pinned layout spec would start matching the
    // pencil too.
    expect(select()?.getAttribute('aria-label')).toBe('Agent mode')
    for (const name of [pencil().getAttribute('aria-label'), pencil().title]) {
      expect(String(name).toLowerCase()).not.toContain('agent mode')
    }
  })

  it('opens the card, which reads the list and writes nothing', async () => {
    useAgentsStore.setState({ current: 'code' })
    mountComposer()
    await flush()

    expect(useAgentsStore.getState().dialogOpen).toBe(false)
    await openCard()

    expect(useAgentsStore.getState().dialogOpen).toBe(true)
    // Opening *is* the read — the agent list, and the connection catalogue the
    // model dropdowns are built from. No write happens without a keystroke.
    expect(reads('/api/agents')).toBe(1)
    expect(reads('/api/servers')).toBe(1)
    expect(calls.some((call) => call.method === 'POST')).toBe(false)
    // And the card landed on the agent the composer is answering as.
    expect(messageText()).toBe('')
    const row = document.querySelector('[data-testid="agents-row"][aria-current="true"]')
    expect(row?.textContent).toBe('Code')
  })

  it('is inert while a reply streams, and live otherwise', async () => {
    mountComposer()
    await flush()
    expect((pencil() as HTMLButtonElement).disabled).toBe(false)

    act(() => useChatStore.setState({ phase: 'answering' }))
    expect((pencil() as HTMLButtonElement).disabled).toBe(true)
    // A click in that window opens nothing: the card's write would be refused.
    fireEvent.click(pencil())
    await flush()
    expect(useAgentsStore.getState().dialogOpen).toBe(false)

    act(() => useChatStore.setState({ phase: 'idle' }))
    expect((pencil() as HTMLButtonElement).disabled).toBe(false)
  })

  it('is inert while a lot runs, and live after it', async () => {
    mountComposer({ batchActive: true })
    await flush()

    expect((pencil() as HTMLButtonElement).disabled).toBe(true)
    // The select obeys the same rule: one live and the other not is the drift
    // this task is told to avoid.
    expect(select()?.disabled).toBe(true)
    cleanup()

    mountComposer()
    await flush()
    expect((pencil() as HTMLButtonElement).disabled).toBe(false)
    expect(select()?.disabled).toBe(false)
  })

  it('stays reachable when the dropdown list failed to load', async () => {
    calls = stubAgentRoutes({ agents: null })
    mountComposer({ listFailed: true })
    await flush()

    // No select (a control that cannot be used is worse than none), but the
    // editor is there: a store whose list could not be read is exactly the one
    // worth opening.
    expect(select()).toBeNull()
    expect(pencil()).toBeInTheDocument()
    expect((pencil() as HTMLButtonElement).disabled).toBe(false)

    await openCard()
    expect(useAgentsStore.getState().dialogOpen).toBe(true)
    // The card reads the list itself, so the failure it was opened for is reported
    // on its own error line rather than inherited from the dropdown.
    expect(reads('/api/agents')).toBe(1)
    expect(messageText()).toContain('Could not read the agents')
  })

  it('Escape is `Close` in every respect: it reaches the pencil and writes first', async () => {
    // The agents slice owns the open flag and the card's close is the only thing
    // that clears it. With auto-save there is no question to ask on the way out,
    // so Escape — Material's own path — is routed through the same verb the button
    // uses: it writes what is still inside the debounce window and leaves.
    mountComposer()
    await flush()
    await openCard()

    const input = document.querySelector<HTMLInputElement>('[data-testid="agents-label"]')
    expect(input).not.toBeNull()
    fireEvent.change(input as HTMLInputElement, { target: { value: 'Typed and not saved' } })
    await flush()

    // The keydown belongs to the open dialog's root, which is where Material's
    // Modal listens for it.
    const root = document.querySelector('[role="presentation"]') as HTMLElement
    fireEvent.keyDown(root, { key: 'Escape' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(650)
    })

    // The keystroke was posted, and the pencil's card is gone: the flag it owns
    // cleared, so the affordance and the dialog cannot disagree about what is open.
    expect(
      calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body.label]),
    ).toEqual([['/api/agents/save', 'Typed and not saved']])
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('a turned conversation never stops the agent being switched', async () => {
    // The old case here asserted that a *locked* conversation could still edit the
    // agent list — a lock that no longer exists. What survives its removal is the
    // invariant behind it, stated positively: after a turn, the select is live and
    // the pencil is live, so nothing about this conversation freezes.
    act(() =>
      useChatStore.setState({
        messages: [{ id: 'm1', role: 'user', raw: 'one turn', streaming: false, images: [] }],
      }),
    )
    mountComposer()
    await flush()

    fireEvent.change(select() as HTMLSelectElement, { target: { value: 'chat' } })
    await flush()
    expect(useAgentsStore.getState().current).toBe('chat')

    // Both the select and the pencil stay live: no agent locks, and the agent
    // list was never part of this conversation's state anyway.
    expect(select()?.disabled).toBe(false)
    expect((pencil() as HTMLButtonElement).disabled).toBe(false)

    await openCard()
    expect(useAgentsStore.getState().dialogOpen).toBe(true)
  })

  it('the notice line still renders under the column, pencil included', async () => {
    // The quiet line arrives through the notice slot, so the column must render
    // for a notice with no list behind it.
    calls = stubAgentRoutes({ agents: null })
    useAgentsStore.setState({
      current: null,
      notice: tr('agents.sessionAgentUnknown', { id: 'gone', label: 'Code' }),
    })
    mountComposer({ listFailed: true })
    await flush()

    expect(select()).toBeNull()
    expect(document.body.textContent).toContain(
      tr('agents.sessionAgentUnknown', { id: 'gone', label: 'Code' }),
    )
    expect(pencil()).toBeInTheDocument()
  })
})
