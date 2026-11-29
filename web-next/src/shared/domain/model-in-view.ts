// The model a view reads a per-model figure off.
//
// `GET /api/config` answers **per model** and deliberately names no default, so
// "the" model is the app's answer, not the route's — and the caller has to say
// which agent it is asking about. The agent row is the pointer: its `modelId` is
// the only thing that says which of the catalogue's entries a turn runs on.
//
// With a row held, the answer is that row's model **or null**: a row naming a
// model the catalogue no longer holds must blank the figure, because falling back
// to another entry would state a cap — or a vision flag — belonging to a stranger.
//
// `models[0]` answers only when the caller has no agent to name at all: the list
// has not been read, or the store holds no row. That is the one case where no
// better answer exists yet.

import type { AgentRow } from '../api/schema/agents'
import type { ConfigModel } from '../api/schema/config'

export function modelInView(
  models: readonly ConfigModel[] | undefined,
  agent: AgentRow | null,
): ConfigModel | null {
  const list = models ?? []
  if (list.length === 0) return null
  if (agent && agent.modelId !== null && agent.modelId !== undefined) {
    return list.find((model) => model.id === agent.modelId) ?? null
  }
  return list[0] ?? null
}

/**
 * The context window of the agent named by `agentId`.
 *
 * The id is the caller's answer to "which agent is in play", and this holds the
 * join: a row naming a model the catalogue no longer states answers null rather
 * than a stranger's cap, and only a caller with no agent to name at all gets the
 * catalogue's first entry.
 */
export function contextWindowCap(
  models: readonly ConfigModel[] | undefined,
  rows: readonly AgentRow[] | undefined,
  agentId: string | null,
): number | null {
  const row = agentId ? (rows?.find((entry) => entry.id === agentId) ?? null) : null
  return modelInView(models, row)?.contextWindow ?? null
}
