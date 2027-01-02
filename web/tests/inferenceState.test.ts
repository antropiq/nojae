import { describe, expect, it } from 'vitest'

import {
  PHASES_IN_FLIGHT,
  inferenceRunning,
  phaseInFlight,
  type BatchActivityState,
  type ChatPhase,
  type ChatPhaseState,
} from '../src/shared/domain/inference-state'

// ---------------------------------------------------------------------------
// The question "is a reply in flight?" is answered in more than one place: the
// app bar's status pill asks `phaseInFlight`, the browser-tab glyph and the
// end-of-session chime ask `inferenceRunning`. Both read the one list this
// module exports, so the surfaces cannot drift — and the drift this pins down is
// the app going quiet mid-turn: the chime ringing as though the reply had ended
// and the glyph dropping, while the composer is still locked.
//
// So the cases are derived from the phase union rather than transcribed: the
// table below is a `Record` over every phase, which is what fails the build when
// a phase joins the union and is not answered here.
// ---------------------------------------------------------------------------

/** Every phase, spelled as data — a phase added to the union must be added here. */
const ALL_PHASES: Record<ChatPhase, true> = {
  idle: true,
  waiting: true,
  reasoning: true,
  answering: true,
  tool_call: true,
  tool_result: true,
  reconnecting: true,
  awaiting_user: true,
}

const PHASE_VALUES = Object.keys(ALL_PHASES) as ChatPhase[]

// Membership as a set of strings, so a case can ask about *any* phase without
// narrowing it to the in-flight half of the union first.
const LISTED = new Set<string>(PHASES_IN_FLIGHT)

const idleLot: BatchActivityState = { active: false }
const runningLot: BatchActivityState = { active: true }

function chat(phase: ChatPhase): ChatPhaseState {
  return { phase }
}

describe('the phase list is the one list', () => {
  it('names every phase the union holds apart from idle', () => {
    const unlisted = PHASE_VALUES.filter((phase) => !LISTED.has(phase))
    // Exactly one phase rests: the chime needs a busy -> idle edge to ring on.
    expect(unlisted).toEqual(['idle'])
  })

  it('names no phase the union does not hold', () => {
    for (const phase of PHASES_IN_FLIGHT) {
      expect(ALL_PHASES[phase]).toBe(true)
    }
  })

  // The wait on a refused endpoint is a busy phase too: the turn is still in
  // flight, so the glyph holds and the chime stays silent.
  it('counts the wait on a refused endpoint as in flight', () => {
    expect(PHASES_IN_FLIGHT).toContain('reconnecting')
  })

  // A question the user has not answered holds the slot the same way: the reply is
  // not over, so nothing may report the turn as ended while it waits on a person.
  it('counts a question waiting on the user as in flight', () => {
    expect(PHASES_IN_FLIGHT).toContain('awaiting_user')
  })
})

describe('every surface answers the same question for every phase', () => {
  it('agrees with the list, phase by phase', () => {
    for (const phase of PHASE_VALUES) {
      const listed = LISTED.has(phase)
      expect(phaseInFlight(phase)).toBe(listed)
      expect(inferenceRunning({ chat: chat(phase), batch: idleLot })).toBe(listed)
    }
  })

  // The pill has no lot to read, so it asks the phase-only half. With no lot
  // running, the two verdicts must be the same answer — a phase that lit one and
  // not the other is the drift.
  it('the phase-only verdict and the whole verdict coincide while no lot runs', () => {
    for (const phase of PHASE_VALUES) {
      expect(inferenceRunning({ chat: chat(phase), batch: idleLot })).toBe(phaseInFlight(phase))
    }
  })

  it('is idle only when the phase rests and no lot runs', () => {
    expect(inferenceRunning({ chat: chat('idle'), batch: idleLot })).toBe(false)
  })

  // A lot stays busy across the gap between two task turns, which is exactly
  // when the chat phase is back to 'idle' and a task is still owed.
  it('a running lot holds the verdict for every phase, the resting one included', () => {
    for (const phase of PHASE_VALUES) {
      expect(inferenceRunning({ chat: chat(phase), batch: runningLot })).toBe(true)
    }
  })

  // The turn's own phase does not leak into the lot's verdict either way: the
  // lot's `active` is the whole answer when it is set.
  it('reads the lot first, so a phase cannot end a lot early', () => {
    expect(inferenceRunning({ chat: chat('idle'), batch: runningLot })).toBe(true)
    expect(inferenceRunning({ chat: chat('answering'), batch: runningLot })).toBe(true)
  })
})

describe('the verdict is a function of the two states only', () => {
  // It takes what it reads rather than reaching into a store, which is what
  // keeps the dependency graph acyclic and the rule testable on its own.
  it('answers from the objects it is handed', () => {
    const state = { chat: chat('waiting'), batch: idleLot }
    expect(inferenceRunning(state)).toBe(true)
    state.batch = runningLot
    state.chat = chat('idle')
    expect(inferenceRunning(state)).toBe(true)
  })

  it('does not mutate what it is given', () => {
    const state = { chat: chat('reasoning'), batch: idleLot }
    inferenceRunning(state)
    expect(state).toEqual({ chat: { phase: 'reasoning' }, batch: { active: false } })
  })
})
