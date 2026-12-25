import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { launchGuardSentence, useBatchStore } from '../src/store/batch'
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
  RUNNER_ROW_ID,
  RUNNER_ROW_LABEL,
  batch,
  chat,
  lotOf,
  pointTabAt,
  resetBatch,
  seedLot,
  seededAgentsBody,
  servedRunner,
  stubRoutes,
  task,
} from './support/batch-harness'

//: The two tasks of the lot these cases run.
const FIRST = task(1, 'Wire the store')
const SECOND = task(2, 'Retire the files')

// ---------------------------------------------------------------------------
// What a lot **owns** for its whole run, and what refuses to start one.
//
// A lot runs in the **Task runner** the list read named — never in whatever the
// composer shows — and in the folder of the tab that started it. Both are read
// once, at launch, and named by every task turn, so a dropdown moved mid-lot or a
// tab pointed somewhere else reaches no task in the run. A runner that cannot be
// resolved, one with no model, or a folder the hub pool refused is a **launch
// refusal**: the lot runs as that agent or it does not run at all, and never with
// no connectors to move a file with.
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

describe('the lot runs in the Task runner', () => {
  // The rule behind the pin: only the runner may run a task. Whatever the
  // dropdown was showing when Launch was pressed, every turn carries the agent the
  // list read named, and the dropdown is put on it so the screen says the same.
  it('the runner the list names runs every task turn, not the selection', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    stubRoutes({ sent, payloads, tasks: [FIRST, SECOND] })
    await seedLot([FIRST, SECOND], { agent: 'architect' })

    await batch().launch()

    expect(batch().pinnedAgent).toBe(RUNNER_ROW_ID)
    expect(batch().agentNote).toBeNull()
    expect(payloads).toHaveLength(2)
    for (const payload of payloads) {
      expect(payload.agentMode).toBe(RUNNER_ROW_ID)
    }
    expect(useAgentsStore.getState().current).toBe(RUNNER_ROW_ID)
  })

  // A tab with no agent chosen at all still runs its lot: the agent a lot needs
  // was never the tab's to choose.
  it('a lot launched with nothing selected still runs as the runner', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    stubRoutes({
      sent,
      payloads,
      tasks: [FIRST],
      modes: seededAgentsBody({ chatMcpTools: true }),
    })
    await queryClient.fetchQuery(agentsQuery())
    // No agent selection at all: the lot has an agent regardless.
    useBatchStore.setState({
      documentation: 7,
      lot: lotOf([FIRST]),
      runnerAgent: servedRunner(),
    })
    useAgentsStore.setState({ current: null })

    await batch().launch()

    expect(payloads).toHaveLength(1)
    expect(payloads[0]?.agentMode).toBe(RUNNER_ROW_ID)
  })

  // The reason the selection is held in state and not read per turn: a dropdown
  // change between two turns must not reach the next one.
  it('a dropdown change mid-run cannot reach the next task', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const items = [FIRST, SECOND]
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
    expect(payloads[0]?.agentMode).toBe(RUNNER_ROW_ID)
    expect(payloads[1]?.agentMode).toBe(RUNNER_ROW_ID)
    // The dropdown is left where the human put it mid-run: it is the pinned id,
    // not the selection, that ran the second task.
    expect(useAgentsStore.getState().current).toBe('chat')
  })

  // A selection naming a row the list does not hold (a remembered id after a
  // delete) is a refusal: the app cannot name the agent the lot would run under,
  // and choosing one for the user is exactly what the rule forbids.
  it('a runner row the list does not hold refuses to launch', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    stubRoutes({ sent, payloads, tasks: [FIRST] })
    await seedLot([FIRST], { runner: { id: 'gone-runner', label: 'Task runner', runnable: true } })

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
    const items = [FIRST]
    stubRoutes({ sent, payloads, tasks: items, modes: null })
    await queryClient.fetchQuery(agentsQuery()).catch(() => null)
    useBatchStore.setState({ documentation: 7, lot: lotOf(items) })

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

  // The runner's model is the model every task turn runs on, so a null one stops
  // the lot — with the sentence naming that agent, and no other agent tried.
  it('a runner agent with no model refuses with the sentence naming it', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, modes: seededAgentsBody({ noModelFor: RUNNER_ROW_ID }) })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, planner: true } },
    }))
    await seedLot(items, { runner: servedRunner(false) })

    await batch().launch()

    expect(sent).toEqual([])
    expect(batch().active).toBe(false)
    expect(batch().pinnedAgent).toBeNull()
    expect(chat().error).toBe(tr('agents.noModelSentence', { who: RUNNER_ROW_LABEL }))
  })

  // The agent gate joins the *existing* connector list rather than becoming a
  // second guard, so one message explains one dead lot. Here the connectors are
  // all ticked, so the runner row's own hub switch is the only thing wrong.
  it('a runner agent with no MCP tools is reported in the launch guard', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, modes: seededAgentsBody({ runnerMcpTools: false }) })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, planner: true } },
    }))
    await seedLot(items)

    await batch().launch()

    expect(chat().error).toContain(RUNNER_ROW_LABEL)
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
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, modes: seededAgentsBody({ runnerMcpTools: false }) })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, planner: false } },
    }))
    await seedLot(items)

    await batch().launch()

    const error = chat().error ?? ''
    expect(error).toContain('planner')
    expect(error).toContain(RUNNER_ROW_LABEL)
    // One sentence, not two refusals: the connector clause and the agent clause
    // are joined, and both fixes are in the same tail.
    expect(error).toBe(
      tr('workbench.batch.guardSentence', {
        needs: [
          tr('workbench.batch.needConnectors', {
            names: "planner (read the lot and mark a task done)",
          }),
          tr('workbench.batch.needAgent', { label: RUNNER_ROW_LABEL }),
        ].join(' and '),
        fixes: `${tr('workbench.batch.fixConnectors')}; ${tr('workbench.batch.fixAgent')}`,
      }),
    )
    expect(sent).toEqual([])
  })

  // The list the guard judges is the **server's**: it rides the documentations
  // read, so a connector the server's gate requires is one this guard refuses
  // over — and one it does not require is not the frontend's to invent.
  it('the guard judges the connectors the server serves', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({
      sent,
      tasks: items,
      requiredConnectors: [{ id: 'served-only', what: 'do the served thing' }],
    })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { 'served-only': false } },
    }))
    await seedLot(items, {
      requiredConnectors: [{ id: 'served-only', what: 'do the served thing' }],
    })

    await batch().launch()

    expect(chat().error).toBe(
      tr('workbench.batch.guardSentence', {
        needs: tr('workbench.batch.needConnectors', {
          names: 'served-only (do the served thing)',
        }),
        fixes: tr('workbench.batch.fixConnectors'),
      }),
    )
    expect(sent).toEqual([])
  })

  // Nothing served: the read failed, so this guard has nothing to judge. The
  // server's own gate refuses the launch, and re-spelling its ids here would be
  // the second source this guard no longer keeps.
  it('says nothing about connectors when the served list never arrived', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({ sent, tasks: items })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: {} },
    }))
    await seedLot(items, { requiredConnectors: [] })

    await batch().launch()

    expect(chat().error).toBeNull()
    expect(sent).toHaveLength(1)
  })

  // An agent whose hub is open costs nothing: the guard stays quiet about agents
  // when there is nothing wrong with them.
  it('a tools-on agent passes the guard that the connectors alone pass', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({ sent, tasks: items })
    useHubStore.setState((state) => ({
      mcp: { ...state.mcp, loaded: true, enabled: { fedit: true, planner: true } },
    }))
    await seedLot(items)

    await batch().launch()

    expect(chat().error).toBeNull()
    expect(sent).toHaveLength(1)
  })

  // The held agent belongs to one run: Restart forgets it, and the next lot
  // resolves the runner again from the list read.
  it('clearing a run drops the held agent', async () => {
    const sent: string[] = []
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, markedAfter: { 1: Infinity } })
    await seedLot(items, { agent: 'code' })

    await batch().launch()
    expect(batch().pinnedAgent).toBe(RUNNER_ROW_ID)

    batch().clearLotRun()
    expect(batch().pinnedAgent).toBeNull()
    expect(batch().agentNote).toBeNull()
  })

  // The guard's sentence is a pure function of the facts handed to it: plain
  // data in, one sentence out, no store involved.
  it('the sentence is built from the facts it is given', () => {
    const facts = {
      agent: null,
      mcpLoaded: true,
      mcpEnabled: { served: false },
      requiredConnectors: [{ id: 'served', what: 'serve the thing' }],
    }

    expect(launchGuardSentence(facts)).toBe(
      tr('workbench.batch.guardSentence', {
        needs: tr('workbench.batch.needConnectors', { names: 'served (serve the thing)' }),
        fixes: tr('workbench.batch.fixConnectors'),
      }),
    )
    // Every served connector ticked: nothing to say.
    expect(launchGuardSentence({ ...facts, mcpEnabled: { served: true } })).toBeNull()
    // Nothing served: nothing to judge, so the sentence stays silent.
    expect(launchGuardSentence({ ...facts, requiredConnectors: [] })).toBeNull()
    // The snapshot never loaded: the request carries no filter at all.
    expect(launchGuardSentence({ ...facts, mcpLoaded: false })).toBeNull()
  })

  // The sentence names a connector as `id (what)`, and several of them joined
  // with " and " — the shape the sentence has always had.
  it('names every missing connector, id and purpose, joined with "and"', () => {
    const sentence = launchGuardSentence({
      agent: null,
      mcpLoaded: true,
      mcpEnabled: {},
      requiredConnectors: [
        { id: 'one', what: 'first purpose' },
        { id: 'two', what: 'second purpose' },
      ],
    })

    expect(sentence).toContain('one (first purpose) and two (second purpose)')
  })
})

// ---------------------------------------------------------------------------
// The big picture is a fact about the lot, not an option: there is no checkbox
// any more, so a lot that holds a map sends it on every task turn, and one with
// no map sends nothing.

describe('the big picture rides automatically', () => {
  it('a lot with a map sends its text on every task turn', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    const picture = 'the lot big picture'
    stubRoutes({ sent, payloads, tasks: [FIRST, SECOND], bigPicture: picture })
    await seedLot([FIRST, SECOND], { bigPicture: picture })

    await batch().launch()

    expect(payloads).toHaveLength(2)
    for (const payload of payloads) {
      expect(payload.batchContext).toBe(picture)
    }
  })

  it('a lot without one sends no batchContext at all', async () => {
    const sent: string[] = []
    const payloads: Record<string, unknown>[] = []
    stubRoutes({ sent, payloads, tasks: [FIRST] })
    await seedLot([FIRST]) // lotOf() carries bigPicture: null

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
    const items = [FIRST, SECOND]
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
    const items = [FIRST, SECOND]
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
    const items = [FIRST]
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
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, modes: null }) // the agent list is unreadable
    await queryClient.fetchQuery(agentsQuery()).catch(() => null)
    useBatchStore.setState({ documentation: 7, lot: lotOf(items) })

    await batch().launch()

    expect(sent).toEqual([])
    expect(batch().pinnedWorkspace).toBeNull()
  })

  // Restart/Clear ends a run for good: a pinned folder left behind would make the
  // next dialog list a folder the tab has left, so it goes with the agent pin —
  // the moment the run is cleared, not only when the run ends.
  it('clearing a run drops the held folder too', async () => {
    const sent: string[] = []
    const items = [FIRST]
    let pinWhenCleared: string | null | 'not cleared' = 'not cleared'
    stubRoutes({
      sent,
      tasks: items,
      markedAfter: { 1: Infinity },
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
    const items = [FIRST]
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
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, poolRefusal: CEILING })
    await queryClient.fetchQuery(agentsQuery())
    useAgentsStore.setState({ current: 'code' })
    useBatchStore.setState({
      documentation: 7,
      documentations: [{ id: 7, title: 'Checkout', taskCount: 1 }],
      lot: lotOf(items),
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
    const items = [FIRST]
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
    const items = [FIRST]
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
    const items = [FIRST]
    stubRoutes({ sent, tasks: items, lotTaken: TAKEN })
    await queryClient.fetchQuery(agentsQuery())
    useAgentsStore.setState({ current: 'code' })
    useBatchStore.setState({
      documentation: 7,
      documentations: [{ id: 7, title: 'Checkout', taskCount: 1 }],
      lot: lotOf(items),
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
    const items = [FIRST]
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
    const items = [FIRST]
    stubRoutes({
      sent,
      tasks: items,
      lotCalls,
      markedAfter: { 1: Infinity },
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
    const items = [FIRST]
    stubRoutes({
      sent,
      tasks: items,
      lotCalls,
      modes: seededAgentsBody({ noModelFor: RUNNER_ROW_ID }),
    })
    await seedLot(items, { runner: servedRunner(false) })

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
      tasks: [FIRST],
      markedAfter: { 1: Infinity },
      duringTurn,
      onListing,
    })
    await seedLot([FIRST])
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
    const items = [FIRST, SECOND]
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
    stubRoutes({ sent, tasks: [FIRST] })
    pointTabAt('/w/tab-b')
    await seedLot([FIRST])
    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().error).toBeNull()
  })
})
