import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { useBatchStore } from '../src/store/batch'
import { agentsQuery } from '../src/shared/api/queries'
import { BatchDialog } from '../src/features/workbench/batch/BatchDialog'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useAgentsStore } from '../src/store/agents'
import { useHubStore } from '../src/store/hubs'
import { useWorkspaceStore } from '../src/store/workspace'
import { tr } from '../src/shared/i18n'
import {
  LOT_WORKSPACE,
  batch,
  chat,
  listingOf,
  pointTabAt,
  resetBatch,
  seedLot,
  seededAgentsBody,
  stubRoutes,
  task,
} from './support/batch-harness'

// ---------------------------------------------------------------------------
// What a lot **owns** for its whole run, and what refuses to start one.
//
// A lot runs in the agent the composer's dropdown shows and in the folder of the
// tab that started it. Both are read once, at launch, and named by every task
// turn — so a dropdown moved mid-lot or a tab pointed somewhere else reaches no
// task in the run. Either one unresolvable, an agent with no model, or a folder
// the hub pool refused is a **launch refusal**: the lot never runs under an agent
// nobody chose, and never with no connectors to move a file with.
//
// "A batch is running" is a fact about **one tab**: jsdom has one module
// instance, so the second tab below is a fresh state of this store — which is
// what the assertion owns. The real two-tab run is the e2e suite's.
// ---------------------------------------------------------------------------

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('the lot runs in the selected agent', () => {
  // The reported bug: pick a non-`code` agent in the dropdown, launch a lot.
  // Every task turn must carry *that* agent — the same persona, model and hub
  // gating as a standard session of the same selection.
  it('the agent selected in the dropdown runs every task turn', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({ sent, payloads, tasks: items })
    await seedLot(items, { agent: 'architect' })

    await batch().launch()

    expect(batch().pinnedAgent).toBe('architect')
    expect(batch().agentNote).toBeNull()
    expect(payloads).toHaveLength(2)
    for (const payload of payloads) {
      expect(payload.agentMode).toBe('architect')
    }
  })

  // The selection is never a default either: with nothing chosen by hand, the
  // list's first row answers — the same selection a standard session sends.
  it("a lot launched on the list's first agent sends that one", async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items, modes: seededAgentsBody({ chatMcpTools: true }) })
    await queryClient.fetchQuery(agentsQuery())
    useBatchStore.setState({ listing: listingOf(items) }) // no selection: the first row answers
    useAgentsStore.getState().adopt(seededAgentsBody({ chatMcpTools: true }).agents)
    expect(useAgentsStore.getState().current).toBe('chat')

    await batch().launch()

    expect(payloads).toHaveLength(1)
    expect(payloads[0]?.agentMode).toBe('chat')
  })

  // The reason the selection is held in state and not read per turn: a dropdown
  // change between two turns must not reach the next one.
  it('a dropdown change mid-run cannot reach the next task', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      payloads,
      tasks: items,
      // Task 1's turn ends; the human switches agent before task 2 is sent.
      duringTurn: () => useAgentsStore.setState({ current: 'chat' }),
    })
    await seedLot(items, { agent: 'code' })

    await batch().launch()

    expect(payloads).toHaveLength(2)
    expect(payloads[0]?.agentMode).toBe('code')
    expect(payloads[1]?.agentMode).toBe('code')
    expect(useAgentsStore.getState().current).toBe('chat')
  })

  // A selection naming a row the list does not hold (a remembered id after a
  // delete) is a refusal: the app cannot name the agent the lot would run under,
  // and choosing one for the user is exactly what the rule forbids.
  it('an unresolvable selection refuses to launch', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items })
    await queryClient.fetchQuery(agentsQuery())
    useBatchStore.setState({ listing: listingOf(items) })
    useAgentsStore.setState({ current: 'gone-agent' })

    await batch().launch()

    expect(sent).toEqual([])
    expect(payloads).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
    expect(chat().error).toBe(
      tr('workbench.batch.agentUnrunnable', {
        why: tr('workbench.batch.whyUnknownAgent'),
      }),
    )
  })

  // The other unresolvable selection: a list that could not be read at all.
  it('an unreadable agent list refuses to launch', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items, modes: null })
    await queryClient.fetchQuery(agentsQuery()).catch(() => null)
    useBatchStore.setState({ listing: listingOf(items) })

    await batch().launch()

    expect(sent).toEqual([])
    expect(payloads).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
    expect(chat().error).toBe(
      tr('workbench.batch.agentUnrunnable', {
        why: tr('workbench.batch.whyListUnread'),
      }),
    )
  })

  // The selected agent's model is the model every task turn runs on, so a null
  // one stops the lot — with the sentence naming that agent.
  it('a selected agent with no model refuses with the sentence naming it', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, modes: seededAgentsBody({ noModelFor: 'architect' }) })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, console: true } },
    }))
    await seedLot(items, { agent: 'architect' })

    await batch().launch()

    expect(sent).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
    expect(chat().error).toBe(tr('agents.noModelSentence', { who: 'Architect' }))
  })

  // The agent gate joins the *existing* connector list rather than becoming a
  // second guard, so one message explains one dead lot. Here the connectors are
  // all ticked, so the selected agent's own hub switch is the only thing wrong.
  it('a selected agent with no MCP tools is reported in the launch guard', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, console: true } },
    }))
    await seedLot(items, { agent: 'chat' }) // the tools-off row of the seeded list

    await batch().launch()

    expect(chat().error).toContain('Chat')
    expect(chat().error).toContain('MCP tools')
    // Nothing ran, and no agent was kept for a lot that never launched.
    expect(sent).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
  })

  // ...and it lands in the same sentence as missing connectors — one list, one
  // reason, one place the user learns why Launch did nothing.
  it('a missing connector and a tools-off agent are one message', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, console: false } },
    }))
    await seedLot(items, { agent: 'chat' })

    await batch().launch()

    const error = chat().error ?? ''
    expect(error).toContain('console')
    expect(error).toContain('Chat')
    // One sentence, not two refusals: the connector clause and the agent clause
    // are joined, and both fixes are in the same tail.
    expect(error).toBe(
      tr('workbench.batch.guardSentence', {
        needs: [
          tr('workbench.batch.needConnectors', {
            names: 'console (run mv into todos/done)',
          }),
          tr('workbench.batch.needAgent', { label: 'Chat' }),
        ].join(' and '),
        fixes: `${tr('workbench.batch.fixConnectors')}; ${tr('workbench.batch.fixAgent')}`,
      }),
    )
    expect(sent).toEqual([])
  })

  // An agent whose hub is open costs nothing: the guard stays quiet about agents
  // when there is nothing wrong with them.
  it('a tools-on agent passes the guard that the connectors alone pass', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, console: true } },
    }))
    await seedLot(items)

    await batch().launch()

    expect(chat().error).toBeNull()
    expect(sent).toHaveLength(1)
  })

  // The held agent belongs to one run: Restart forgets it, so the next lot reads
  // the dropdown again.
  it('clearing a run drops the held agent', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, movedAfter: { 1: Infinity } })
    await seedLot(items, { agent: 'code' })

    await batch().launch()
    expect(batch().pinnedAgent).toBe('code')

    batch().clearLotRun()
    expect(batch().pinnedAgent).toBeNull()
    expect(batch().agentNote).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The big picture is a fact about the lot, not an option: there is no checkbox
// any more, so a listing that found a 00 file sends it on every task turn, and
// one that found none sends nothing.

describe('the big picture rides automatically', () => {
  it('a lot with a 00 file sends its text on every task turn', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({ sent, payloads, tasks: items })
    await seedLot(items)
    useBatchStore.setState((state) => ({
      listing: state.listing
        ? {
            ...state.listing,
            lot: {
              name: 'ed-00-lot.md',
              path: 'todos/ed-00-lot.md',
              size: 15,
              heading: null,
              text: 'the lot big picture',
            },
          }
        : null,
    }))

    await batch().launch()

    expect(payloads).toHaveLength(2)
    for (const payload of payloads) {
      expect(payload.batchContext).toBe('the lot big picture')
    }
  })

  it('a lot without one sends no batchContext at all', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items })
    await seedLot(items) // listingOf() carries lot: null

    await batch().launch()

    expect(payloads).toHaveLength(1)
    expect('batchContext' in (payloads[0] as object)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// A lot's workspace is part of its pin. Every request the lot makes names **the
// folder the run started on**: the task turns, the re-listing that judges a task
// finished, and the pool gate. So a tab pointed somewhere else mid-lot re-roots
// nothing — the same rule the agent pin already holds, read one level wider.

describe('a lot pins the folder it started on', () => {
  it('every task turn names the pinned folder, and so does the re-listing', async () => {
    const sent: string[] = []
    const chatUrls: string[] = []
    const workspaceCalls: string[] = []
    const listingCalls: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      chatUrls,
      tasks: items,
      workspaceCalls,
      listingCalls,
      // The tab moves once the run has started, so the pin is the lot's from
      // then on and the tab's new folder reaches nothing.
      duringTurn: () => pointTabAt('/w/tab-b'),
    })
    await seedLot(items)

    await batch().launch()

    expect(batch().pinnedWorkspace).toBeNull() // released with the run
    expect(chatUrls).toHaveLength(2)
    for (const url of chatUrls) {
      expect(url).toContain(`workspace=${encodeURIComponent(LOT_WORKSPACE)}`)
    }
    // The pool gate asked about the same folder, before any turn ran.
    expect(workspaceCalls).toHaveLength(1)
    expect(workspaceCalls[0]).toContain(`workspace=${encodeURIComponent(LOT_WORKSPACE)}`)
    // ...and so did every completion check's re-listing: the lot judges its own
    // folder's lot, never the folder the tab has since moved to.
    expect(listingCalls).toHaveLength(2)
    for (const url of listingCalls) {
      expect(url).toContain(`workspace=${encodeURIComponent(LOT_WORKSPACE)}`)
    }
  })

  it('a folder change mid-run reaches no task in the run', async () => {
    const sent: string[] = []
    const chatUrls: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      chatUrls,
      tasks: items,
      // The human points the tab at another folder before task 2 is sent.
      duringTurn: () => pointTabAt('/w/tab-b'),
    })
    await seedLot(items)

    await batch().launch()

    // Both turns name A — the folder the lot started on — even though the tab is
    // on B by the time the second one is posted.
    expect(chatUrls).toHaveLength(2)
    for (const url of chatUrls) {
      expect(url).toContain(`workspace=${encodeURIComponent(LOT_WORKSPACE)}`)
    }
    expect(useWorkspaceStore.getState().workspace).toBe('/w/tab-b')
  })

  it('the pin is held for the run and only for the run', async () => {
    const sent: string[] = []
    const chatUrls: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({
      sent,
      chatUrls,
      tasks: items,
      duringTurn: () => {
        // Mid-turn: the pin is what every later request reads, so it is still
        // there and it is still the folder the run started on.
        expect(batch().pinnedWorkspace).toBe(LOT_WORKSPACE)
        pointTabAt('/w/tab-b')
      },
    })
    await seedLot(items)

    await batch().launch()

    // Over: the dialog's next read must list the folder the tab is on now, not
    // the one this run started on.
    expect(batch().pinnedWorkspace).toBeNull()
  })

  it('a lot never launched pins no folder at all', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, modes: null }) // the agent list is unreadable
    await queryClient.fetchQuery(agentsQuery()).catch(() => null)
    useBatchStore.setState({ listing: listingOf(items) })

    await batch().launch()

    expect(sent).toEqual([])
    expect(batch().pinnedWorkspace).toBeNull()
  })

  // Restart/Clear ends a run for good: a pinned folder left behind would make the
  // next dialog list a folder the tab has left, so it goes with the agent pin —
  // the moment the run is cleared, not only when the run ends.
  it('clearing a run drops the held folder too', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    let pinWhenCleared: string | null | 'not cleared' = 'not cleared'
    stubRoutes({
      sent,
      tasks: items,
      movedAfter: { 1: Infinity },
      duringTurn: () => {
        expect(batch().pinnedWorkspace).toBe(LOT_WORKSPACE) // held mid-run
        batch().clearLotRun() // Restart, with the task streaming
        pinWhenCleared = batch().pinnedWorkspace
        pointTabAt('/w/tab-b')
      },
    })
    await seedLot(items)

    await batch().launch()

    expect(pinWhenCleared).toBeNull()
    // With the pin gone, the next read is the tab's own folder again.
    expect(batch().pinnedWorkspace).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The pool gate: a lot cannot start on a folder whose tools are absent. A
// workspace the ceiling refused would run every task with no connectors, which is
// a lot that cannot move a single file. The refusal is the **pool's** sentence,
// rendered in the dialog's own message line while the dialog is still open.

describe('a folder the pool refused is a launch refusal', () => {
  const CEILING =
    'Too many workspaces are open at once: nojae keeps at most 6 alive, and these ' +
    'are the live ones — /w/a, /w/b. Point another tab away from one of them, or ' +
    'wait for an idle one to be let go.'

  it('the launch refuses with the pool sentence and sends no turn', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items, poolRefusal: CEILING })
    await seedLot(items)

    await batch().launch()

    expect(sent).toEqual([])
    expect(payloads).toEqual([])
    expect(batch().active).toBe(false)
    // Nothing is pinned for a lot that never launched.
    expect(batch().pinnedAgent).toBeNull()
    expect(batch().pinnedWorkspace).toBeNull()
    // The server's own sentence, verbatim, on the **dialog's** message line —
    // the client re-spells no rule of its own.
    expect(batch().error).toBe(CEILING)
    expect(batch().error).toContain('at most 6')
  })

  it('the dialog shows it in its message line, and the dialog stays open', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, poolRefusal: CEILING })
    await queryClient.fetchQuery(agentsQuery())
    useAgentsStore.setState({ current: 'code' })
    useBatchStore.setState({
      listing: listingOf(items),
      prefix: 'ed-',
      prefixes: [{ prefix: 'ed-', tasks: 1, hasLot: false }],
      open: true,
    })

    render(
      <Providers>
        <BatchDialog />
      </Providers>,
    )
    // The gesture, not the verb: pressing Launch is what asks the pool, and the
    // answer belongs on this form's own message line.
    await act(async () => {
      fireEvent.click(screen.getByTestId('batch-launch'))
    })

    // The dialog never closed: the sentence is the user's to act on.
    expect(batch().open).toBe(true)
    expect(screen.getByTestId('batch-error').textContent).toBe(CEILING)
    expect(sent).toEqual([])
  })

  it('a pool that answers anything else does not refuse', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items }) // 200: the folder is admitted
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(chat().error).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Two lots on one folder would read each other's progress as their own — a task
// is judged finished by its file leaving the lot folder, which a neighbour's turn
// can do — so the launch takes the folder's lot slot on the server. A refusal is
// the server's sentence, shown while the dialog is still open; every ending gives
// the slot back, so a finished lot never leaves a folder refused.

describe("a lot takes its folder's slot", () => {
  const TAKEN = 'Cannot start a batch lot: /w/tab-a has a batch lot running on it'

  it('a refused claim stops the launch and posts no task turn', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, payloads, tasks: items, lotTaken: TAKEN })
    await seedLot(items)

    await batch().launch()

    expect(sent).toEqual([])
    expect(payloads).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
    expect(batch().pinnedWorkspace).toBeNull()
    // The server's own sentence, verbatim, naming the folder.
    expect(batch().error).toBe(TAKEN)
  })

  it('the refusal lands in the dialog, which stays open', async () => {
    const sent: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, lotTaken: TAKEN })
    await queryClient.fetchQuery(agentsQuery())
    useAgentsStore.setState({ current: 'code' })
    useBatchStore.setState({
      listing: listingOf(items),
      prefix: 'ed-',
      prefixes: [{ prefix: 'ed-', tasks: 1, hasLot: false }],
      open: true,
    })

    render(
      <Providers>
        <BatchDialog />
      </Providers>,
    )
    await act(async () => {
      fireEvent.click(screen.getByTestId('batch-launch'))
    })

    expect(batch().open).toBe(true)
    expect(screen.getByTestId('batch-error').textContent).toBe(TAKEN)
    expect(sent).toEqual([])
  })

  it('a lot that ends frees its folder exactly once', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, lotCalls })
    await seedLot(items)

    await batch().launch()

    const claims = lotCalls.filter((call) => call.includes('/claim'))
    const releases = lotCalls.filter((call) => call.includes('/release'))
    expect(claims).toHaveLength(1)
    expect(releases).toHaveLength(1)
    expect(releases[0]).toContain(`workspace=${encodeURIComponent(LOT_WORKSPACE)}`)
    expect(batch().lotClaimHeld).toBeNull()
  })

  it('a stopped lot frees its folder', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({
      sent,
      tasks: items,
      lotCalls,
      movedAfter: { 1: Infinity },
      duringTurn: () => batch().stopLot(),
    })
    await seedLot(items)

    await batch().launch()

    expect(lotCalls.filter((call) => call.includes('/release'))).toHaveLength(1)
    expect(batch().lotClaimHeld).toBeNull()
  })

  it('a lot refused by its own gates gives the slot straight back', async () => {
    const sent: string[] = []
    const lotCalls: string[] = []
    const items = [task(1, 'ed-01-a.md')]
    stubRoutes({ sent, tasks: items, lotCalls, modes: seededAgentsBody({ noModelFor: 'code' }) })
    await seedLot(items, { agent: 'code' })

    await batch().requestLaunch()

    // The launch stopped on the agent gate, so no lot ran — and no claim is left.
    expect(sent).toEqual([])
    expect(batch().lotClaimHeld).toBeNull()
    expect(lotCalls.filter((call) => call.includes('/release'))).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// "A batch is running" is a fact about **one tab**. The flag and the mirrors
// written from it are module state of a per-tab store, so a lot in A blocks
// nothing in B. jsdom has one module instance, so — the way the other suites
// simulate a second tab — the second tab here is a **reset of this store's
// state**: what the assertion owns is that the guard's answer follows the flag
// rather than some process-wide fact.

describe("two tabs' batch guards are independent", () => {
  // A **real** lot, not a hand-set flag: the case is about what a streaming lot
  // does to the guard the rest of the app reads, so it runs one.
  async function runOneLot(duringTurn?: () => void, onListing?: () => void): Promise<void> {
    stubRoutes({
      sent: [],
      tasks: [task(1, 'ed-01-a.md')],
      movedAfter: { 1: Infinity },
      duringTurn,
      onListing,
    })
    await seedLot([task(1, 'ed-01-a.md')])
    await batch().launch()
  }

  it('this tab refuses an interactive send while its lot runs', async () => {
    const readings: { phase: string; busy: boolean }[] = []
    // The completion check's re-listing happens **between two task turns**: the
    // turn has ended, so the phase is back to 'idle' and only the lot's own flag
    // keeps the conversation spoken for. That is the window the chat slice's
    // `lotActive` mirror exists for, and the read below is taken inside it.
    await runOneLot(undefined, () => readings.push({ phase: chat().phase, busy: chat().busy() }))

    expect(readings.length).toBeGreaterThan(0)
    for (const reading of readings) {
      expect(reading.phase).toBe('idle')
      expect(reading.busy).toBe(true)
    }
    // The lot is over, so the guard is off again: nothing of A's run is left to
    // refuse the next send.
    expect(chat().busy()).toBe(false)
  })

  // A lot's task turns are the chat store's own send, so they carry the tab's
  // session id with no plumbing of their own — and a Pause from this tab carries
  // the same id, which is what lets it reach the current task's reply.
  it("every task turn carries this tab's session, and so does its Pause", async () => {
    const sent: string[] = []
    const chatSessions: string[] = []
    const pauseSessions: string[] = []
    const items = [task(1, 'ed-01-a.md'), task(2, 'ed-02-b.md')]
    stubRoutes({
      sent,
      tasks: items,
      chatSessions,
      pauseSessions,
      // The human pauses the lot's turn, from the tab that launched it.
      duringTurn: () => void chat().pause(),
    })
    await seedLot(items)

    await batch().launch()

    expect(chatSessions).toHaveLength(2)
    // One page load, one id: both task turns are addressed by the same tab.
    expect(new Set(chatSessions).size).toBe(1)
    expect(chatSessions[0]).toMatch(/^[0-9a-f-]{36}$/)
    // The Pause named the same pair, so it reached a task turn and not nothing.
    expect(pauseSessions).toHaveLength(2)
    expect(pauseSessions.every((id) => id === chatSessions[0])).toBe(true)
  })

  it("the other tab's guards let everything through", async () => {
    await runOneLot()

    // The second tab is a **fresh module state** — no lot of its own, which is
    // what `resetBatch()` above leaves behind. Nothing of A's run is in it, so
    // its send is free and a lot of its own may launch: "a batch is running"
    // never became a fact about the app that A's run could leave behind.
    expect(batch().active).toBe(false)
    expect(chat().busy()).toBe(false)

    // B then launches its own lot: a fresh module state is a fresh conversation
    // too (the transcript is the tab's, like the folder), so B starts on its own
    // folder. Nothing of A's run refuses it.
    chat().reset({ refetchHubs: false })
    const sent: string[] = []
    stubRoutes({ sent, tasks: [task(1, 'ed-01-a.md')] })
    pointTabAt('/w/tab-b')
    await seedLot([task(1, 'ed-01-a.md')])
    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().error).toBeNull()
  })
})
