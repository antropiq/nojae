// The meters' seam: which state the meters read, handed to the pure derivations
// in `shared/domain/session-stats.ts`.
//
// Nothing here computes a figure: it only subscribes to the state one is derived
// from. That is what keeps the meters advancing while the user looks at the other
// screen — the values come from the conversation's store, never from a visible
// view (invariant 8) — and it is why one set of readings serves the app bar's
// clock and both counters.
//
// The context cap is the one figure that is not conversation state: `/api/config`
// answers it **per model** and names no default, so it is read off the model of
// the agent in play. `capAgentId` answers which agent that is, and both install
// reads are the ones the shell issued at boot, read back from the same cache
// entry — a folder change re-reads neither.

import { useQuery } from '@tanstack/react-query'

import { agentsQuery, configQuery } from '../../../shared/api/queries'
import { contextWindowCap } from '../../../shared/domain/model-in-view'
import {
  capAgentId,
  contextMeter,
  formatTokenRate,
  sessionRunning,
  tokenRate,
  RATE_TITLE,
  type ContextMeter,
  type MeterBand,
  type SessionActivityState,
  type SessionStatsState,
} from '../../../shared/domain/session-stats'
import { useAgentsStore } from '../../../store/agents'
import { useChatStore } from '../../../store/chat'

/**
 * The turn, without the transcript: what the clock needs, and nothing that a
 * streamed token changes. Subscribing to `messages` here would re-render the
 * clock on every published frame for a figure that only moves on the tick.
 */
export function useSessionActivity(): SessionActivityState {
  const phase = useChatStore((state) => state.phase)
  const lotActive = useChatStore((state) => state.lotActive)
  const session = useChatStore((state) => state.session)
  return { phase, lotActive, session }
}

/** Everything the counters read, the transcript included. */
export function useSessionStatsState(): SessionStatsState {
  const activity = useSessionActivity()
  const messages = useChatStore((state) => state.messages)
  return { ...activity, messages }
}

/**
 * The window the occupancy figure is compared against, or null when no cap can be
 * stated. An agent row naming a model the catalogue no longer holds answers null:
 * falling back to another entry would state a cap belonging to a stranger.
 */
export function useContextWindowCap(activity: SessionActivityState): number | null {
  const config = useQuery(configQuery())
  const agents = useQuery(agentsQuery())
  const selected = useAgentsStore((current) => current.current)
  return contextWindowCap(
    config.data?.models,
    agents.data?.agents,
    capAgentId(activity, selected),
  )
}

export interface SessionMeters {
  /** Emphasis and labelling only — never whether a figure is shown. */
  running: boolean
  rateText: string
  rateTitle: string
  /** Quiet until a reply measured a speed; the rate carries no warning band. */
  rateBand: MeterBand
  context: ContextMeter
}

/** Everything the two counters state, from one subscription. */
export function useSessionMeters(): SessionMeters {
  const state = useSessionStatsState()
  const cap = useContextWindowCap(state)
  const rate = tokenRate(state)

  return {
    running: sessionRunning(state),
    rateText: formatTokenRate(rate),
    rateTitle: RATE_TITLE,
    rateBand: rate ? 'ok' : 'quiet',
    context: contextMeter(state.messages, cap),
  }
}
