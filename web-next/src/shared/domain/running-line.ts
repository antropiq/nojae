// The app bar's running line: which model a stream is being answered by, on
// which server.
//
// The names are the server's — `modelName` from the agent row, and the server
// from the model that row points at in the catalogue — and nothing is invented:
// an agent with no model, or one whose row names a model the catalogue no longer
// holds and carries no name of its own, answers null, and the bar then says
// nothing rather than naming a stranger. The server half is dropped alone when
// only it is missing, because the model name is still the truth about the turn.

/** The half of an agent row the line reads. */
export type RunningAgent = {
  modelId: number | null
  modelName?: string | null | undefined
}

/** The half of a catalogue entry the line reads. */
export type CatalogueModel = {
  id: number
  name?: string
  serverName?: string
}

/** Can this agent run at all? A row with no model cannot. */
export function agentCanRun(agent: RunningAgent | null | undefined): agent is RunningAgent {
  return !!agent && agent.modelId !== null && agent.modelId !== undefined
}

/**
 * `Running <model> on <server>`, or null when no part of it can be named.
 *
 * The caller hands over the agent the turn was **sent** as, never the current
 * selection: a dropdown moved mid-reply, or a lot running under its own pin,
 * must not make the bar name a stranger to the stream.
 */
export function runningOnLine(
  agent: RunningAgent | null | undefined,
  models: readonly CatalogueModel[] | undefined,
): string | null {
  if (!agentCanRun(agent)) return null
  const entry = (models ?? []).find((model) => model.id === agent.modelId)
  const modelName = String(entry?.name ?? agent.modelName ?? '').trim()
  if (!modelName) return null
  const serverName = String(entry?.serverName ?? '').trim()
  return serverName ? `Running ${modelName} on ${serverName}` : `Running ${modelName}`
}
