// The two installation-scoped reads the bar answers with.
//
// Both are the **install's**, not the folder's: servers, models and agents are
// rows of the settings store, so a tab moving to another folder changes neither
// and the bar re-reads nothing. They are issued at boot (`app/App.tsx`) and read
// back here from the same cache entry — one key, one fetch — which is what makes
// "a workspace switch does not re-read the connection" true by construction.
//
// A failed config read is an answer, not a gap: an unusable store refuses the
// read with 422 and its own sentence naming the path, and that sentence is what
// the bar shows.

import { useQuery, type QueryKey, type QueryFunction } from '@tanstack/react-query'

import { apiGet, parseResponse } from '../../shared/api/client'
import { queryKeys } from '../../shared/api/keys'
import { agentsPayload, type AgentsPayload } from '../../shared/api/schema/agents'
import {
  configPayload,
  type ConfigPayload,
  type ConfigStoreState,
} from '../../shared/api/schema/config'

/** The read's declaration, so the boot and the bar cannot spell it twice. */
export function configQuery(): {
  queryKey: QueryKey
  queryFn: QueryFunction<ConfigPayload>
} {
  return {
    queryKey: queryKeys.config(),
    queryFn: async () => parseResponse(configPayload, await apiGet('/api/config')),
  }
}

export function agentsQuery(): {
  queryKey: QueryKey
  queryFn: QueryFunction<AgentsPayload>
} {
  return {
    queryKey: queryKeys.agents(),
    queryFn: async () => parseResponse(agentsPayload, await apiGet('/api/agents')),
  }
}

/** `GET /api/config` — the catalogue and the store's own state. */
export function useConfigRead() {
  return useQuery(configQuery())
}

/** `GET /api/agents` — the rows a turn can be sent as. */
export function useAgentsRead() {
  return useQuery(agentsQuery())
}

/**
 * The bar's **store-level** line: is the settings store usable, and does it hold
 * at least one model?
 *
 * Whether *this* turn can run is the composer's answer — that is where the agent
 * is chosen and where the fix is one click away — so the bar says nothing about
 * the selected agent. One warning in two places would mean two sentences to keep
 * in step.
 *
 * The wording is split deliberately: an unusable store speaks for itself, 422
 * with a sentence naming its path, and that sentence is shown verbatim. "No model
 * configured" is the bar's own, because there is no server sentence for a store
 * that is perfectly usable and simply empty.
 */
export function storeLineOf(read: {
  data: ConfigPayload | undefined
  error: unknown
}): string | null {
  if (read.error) return sentenceOf(read.error)
  const store: ConfigStoreState | undefined = read.data?.store
  if (store && !store.usable) return store.sentence || null
  if (read.data && read.data.models.length === 0) return 'no model configured'
  return null
}

// The client re-spells nothing: a refusal's message is already the server's
// sentence, and a transport failure's is already the network sentence.
function sentenceOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The agent row a turn was sent as, or null when the list has not answered or the
 * id names no row.
 *
 * The id comes from the turn, never from a selection, and a missing id is not
 * resolved to anything: the bar would rather say nothing than credit a stream with
 * a stranger.
 */
export function agentRowOf(payload: AgentsPayload | undefined, id: string | null) {
  if (!payload || !id) return null
  return payload.agents.find((row) => row.id === id) ?? null
}
