// The two state halves the session indicators read, and the idle pair they read
// until a caller hands them over.
//
// No indicator owns inference state of its own: the chat slice owns the turn, the
// batch slice owns the lot, and the shell reads both and hands them down here as
// the narrow types the indicators actually read. So an indicator can never reach
// past them into a store it does not own — and the busy question stays
// `phaseInFlight` / `inferenceRunning`, never a phase list spelled out in a
// component.

import type { BatchActivityState, ChatPhaseState } from './inference-state'

/** The chat half: its phase. */
export type BarChatState = ChatPhaseState

/** The lot's outcome, in the names the batch slice gives it. */
export type BarBatchStatus = 'idle' | 'running' | 'stopped' | 'failed' | 'finished'

/** The batch half: whether a lot runs, and what the last one ended as. */
export type BarBatchState = BatchActivityState & { status: BarBatchStatus }

/** An app with no turn and no lot — what the bar reads until the slices land. */
export const IDLE_CHAT: BarChatState = { phase: 'idle' }
export const IDLE_BATCH: BarBatchState = { active: false, status: 'idle' }
