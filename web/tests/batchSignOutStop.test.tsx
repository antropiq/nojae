import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { useSessionStore } from '../src/shared/api/session-seam'
import { IDLE_BATCH, IDLE_CHAT } from '../src/shared/domain/bar-state'
import { completeSignIn } from '../src/features/shell/use-sign-in'
import { StateReadout } from '../src/features/workbench/stats/StateReadout'
import { useBatchStore, lotSignOutSentence, taskInstruction } from '../src/store/batch'
import {
  batch,
  chat,
  resetBatch,
  seedLot,
  signInStub,
  signOutStub,
  stubRoutes,
  task,
} from './support/batch-harness'

//: The two tasks of the lot these cases run.
const FIRST = task(1, 'Wire the store')
const SECOND = task(2, 'Retire the files')
const instructionOf = (item: typeof FIRST): string => taskInstruction(item, item.content)

// ---------------------------------------------------------------------------
// A lot that loses its sign-in **stops** — it never fails on it, never moves to
// the next task, never reports finished, and never restarts by itself after the
// user signs in. Its folder slot is released or owed once the sign-in comes
// back, so the folder never refuses the next launch. The transcript and the
// lot's position are kept.
//
// The sign-out is forced the way the app discovers it: the stub's routes stop
// answering and answer the identity refusal instead, routed through the app's
// own client, so the app's own session seam records the refusal.
// ---------------------------------------------------------------------------

beforeEach(resetBatch)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
})

describe('a lot stopped by the lost sign-in', () => {
  // The sign-out lands while a task's turn is in flight: the seam records the
  // refusal, and the loop reads the refused turn as its own outcome.
  it('stops honestly, without advancing, and keeps the transcript', async () => {
    const sent: string[] = []
    const items = [FIRST, SECOND]
    stubRoutes({
      sent,
      tasks: items,
      // The sign-out lands under the first task's turn: the refusal reaches
      // the seam while the turn is still open, so the turn ends refused.
      duringTurn: () => {
        void signOutStub()
      },
    })
    await seedLot(items)

    await batch().launch()

    // The honest outcome: the refused turn was not a failure of the task.
    expect(batch().outcomes).toEqual([
      { number: 1, attempt: 0, outcome: 'signed-out', markedDone: null },
    ])
    // No advance to the next task, no finished: the lot stopped.
    expect(sent).toHaveLength(1)
    expect(sent[0]).toBe(instructionOf(FIRST))
    expect(batch().status).toBe('stopped')
    expect(batch().status).not.toBe('failed')
    expect(batch().status).not.toBe('finished')
    // The position kept as it was: nothing counted, nothing wiped.
    expect(batch().index).toBe(0)
    expect(batch().active).toBe(false)
    // The lot's own sentence, in the lot's own place — never the server's.
    expect(chat().error).toBe(lotSignOutSentence(FIRST))
    expect(chat().error).not.toContain('Invalid credentials')
    // The refusal itself is the seam's, and no line carries the server's.
    expect(useSessionStore.getState().refused).toBe(true)
    // The transcript survives the stop: the task's turn and its partial reply.
    const raws = chat().messages.map((message) => message.raw)
    expect(raws).toContain(instructionOf(FIRST))
    expect(chat().messages.some((message) => message.role === 'assistant')).toBe(true)
  })

  it('the launch of an already-refused tab claims nothing', async () => {
    const sent: string[] = []
    const items = [FIRST]
    // The tab is refused before the launch: every gated route answers the
    // identity refusal, exactly like a cookie the server can never verify.
    stubRoutes({ sent, tasks: items, refuseLotRoutes: true })
    // The seed read is answered before the refusal, and the refused reads the
    // launch meets answer an unobserved rejection — the launch's own gates
    // swallow a refused read the way they swallow an unreachable server, so the
    // launch never runs on a folder it cannot talk about.
    await seedLot(items)
    await batch().launch()

    // Nothing is claimed, sent or owed: the folder stays free, and the launch
    // gate re-checks the slot itself on a fresh sign-in.
    expect(useSessionStore.getState().refused).toBe(true)
    expect(batch().active).toBe(false)
    expect(batch().lotClaimHeld).toBeNull()
    expect(batch().owedLotRelease).toBeNull()
    expect(sent).toHaveLength(0)
  })

  it('owes the refused release once, and re-asks it after the sign-in', async () => {
    const sent: string[] = []
    const items = [FIRST]
    const lotCalls: string[] = []
    stubRoutes({
      sent,
      tasks: items,
      // The sign-out lands under the task turn: the ending's release posts to a
      // server that refuses it, so the folder is owed.
      duringTurn: () => {
        void signOutStub()
      },
      lotCalls,
    })
    await seedLot(items)

    await batch().launch()

    // The release was posted and never answered, so the folder is owed —
    // recorded, never dropped. The local hold is already gone.
    expect(batch().status).toBe('stopped')
    expect(batch().lotClaimHeld).toBeNull()
    expect(batch().owedLotRelease).not.toBeNull()

    // Sign back in the way the gate does: the recovery re-ask runs here, and
    // posts the owed release once — a sign-in, then one re-ask, never a loop.
    await completeSignIn()
    // The owed record is gone once the refused answer lands: a release the server
    // *answered* (with 401) is not one the sign-in has to re-ask — only a fetch
    // that never reached the server at all stays owed.
    await vi.waitFor(() => expect(batch().owedLotRelease).toBeNull())
    // What the run did write before the sign-out took the tab away: its claim and
    // its open, both answered. The refused release is turned away ahead of the lot
    // routes, so it is the one call this record never sees.
    expect(lotCalls.filter((call) => call.includes('/api/batch/lot/claim'))).toHaveLength(1)
    expect(lotCalls.filter((call) => call.includes('/api/batch/lot/open'))).toHaveLength(1)
  })

  it('does not restart the lot by itself after the sign-in', async () => {
    const sent: string[] = []
    const items = [FIRST, SECOND]
    stubRoutes({
      sent,
      tasks: items,
      duringTurn: () => {
        void signOutStub()
      },
    })
    await seedLot(items)

    await batch().launch()
    expect(batch().status).toBe('stopped')

    // Signing back in re-asks the reads; the lot is stopped, not paused — the
    // user starts it again by hand.
    signInStub()
    completeSignIn()
    await Promise.resolve()

    expect(sent).toHaveLength(1)
    expect(batch().active).toBe(false)
    expect(batch().status).toBe('stopped')
  })
})

describe('a regular task failure is untouched by the sign-out rule', () => {
  it('a non-identity refusal still fails the lot exactly as before', async () => {
    const sent: string[] = []
    const items = [FIRST, SECOND]
    stubRoutes({
      sent,
      tasks: items,
      refuseTurns: 'Cannot start a chat reply: /w/tab-a has a chat reply streaming in it',
    })
    await seedLot(items)

    await batch().launch()

    expect(sent).toHaveLength(1)
    expect(batch().status).toBe('failed')
    expect(batch().active).toBe(false)
    expect(useSessionStore.getState().refused).toBe(false)
    expect(chat().error).toContain('streaming')
  })
})

describe('the state readout names the honest stop', () => {
  it('a user Stop reads as its own, and a sign-out stop says the sign-in was lost', () => {
    // A stop the user asked for keeps its label.
    useBatchStore.setState({ status: 'stopped', outcomes: [] })
    render(
      <Providers>
        <StateReadout chat={IDLE_CHAT} batch={{ ...IDLE_BATCH, status: 'stopped' }} />
      </Providers>,
    )
    expect(screen.getByRole('status', { name: 'batch stopped' })).toBeInTheDocument()
    cleanup()

    // The sign-out stop says what happened, not who stopped it: the readout
    // reads the lot's own outcome records to tell the two apart.
    useBatchStore.setState({
      status: 'stopped',
      outcomes: [{ number: 1, attempt: 0, outcome: 'signed-out', markedDone: null }],
    })
    render(
      <Providers>
        <StateReadout chat={IDLE_CHAT} batch={{ ...IDLE_BATCH, status: 'stopped' }} />
      </Providers>,
    )
    expect(
      screen.getByRole('status', { name: 'batch stopped — sign-in lost' }),
    ).toBeInTheDocument()
  })
})
