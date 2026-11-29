// The composer's agent verdicts, as plain functions.
//
// One read (`GET /api/agents`) answers for the dropdown, the pencil, the warning
// icon and the `agentMode` key of every chat payload, so the same verdict drives
// all four and no component re-derives a rule. The answer reads the row's **own**
// fields (`modelId` plus the resolved `modelName`) rather than joining two tables:
// the server spells whether a row can run at all.
//
// No agent id is named here. The app-owned row is recognised by the `readonly`
// and `deletable` flags the read carries, both of them data — which is also why
// no cap is spelled here either: the form's numbers arrive in the payload's
// `caps`, and the dialog enforces those.

import type { AgentFinding, AgentRow, AgentsPayload } from '../api/schema/agents'
import type { ConfigModel } from '../api/schema/config'

/**
 * The composer's warning. One wording for the icon's tooltip, its accessible name
 * and the Send button's disabled reason, so the user cannot read two different
 * explanations of the same state.
 */
export const NO_MODEL_WARNING = 'Agent has no model to run with. Please assign a model'

/** What a composer whose list never arrived says: it cannot name an agent it has not read. */
export const AGENT_LIST_WARNING =
  'The agent list could not be read — Send is unavailable until it loads'

/** Can this row run a turn at all? */
export function agentCanRun(row: AgentRow | null | undefined): boolean {
  return !!row && row.modelId !== null && row.modelId !== undefined
}

/** Has the read answered? A failed read leaves the composer unable to name an agent. */
export function agentListLoaded(read: { data: AgentsPayload | undefined }): boolean {
  return read.data !== undefined
}

/**
 * The one answer both the warning icon and the Send gate read: null when a turn
 * may be sent, otherwise the reason it may not. Three states, in the order the
 * user can act on them: the list never loaded; a loaded list with no selection;
 * the selected row has no model.
 */
export function selectedAgentGateReason(
  read: { data: AgentsPayload | undefined },
  row: AgentRow | null,
): string | null {
  if (!agentListLoaded(read)) return AGENT_LIST_WARNING
  if (!row) return AGENT_LIST_WARNING
  if (!agentCanRun(row)) return NO_MODEL_WARNING
  return null
}

/**
 * The sentence for a caller that **names** the agent (a lot refusing to launch).
 * The composer's icon does not use it: the icon is about the selection the user
 * can see, and must never name an agent id.
 */
export function agentNoModelSentence(row: AgentRow | null): string {
  const who = String(row?.label ?? '').trim() || 'the selected agent'
  return `Agent ${who} has no model to run with. Please assign a model in the Agent modes dialog.`
}

/** The per-option tooltip: what this agent's turn may reach. */
export function modeHint(row: AgentRow): string {
  const hubs: string[] = []
  if (row.mcpEnable !== false) hubs.push('MCP')
  if (row.lspEnable !== false) hubs.push('language servers')
  const tools = hubs.length ? `${hubs.join(' and ')} available` : 'no tools'
  return `${row.label} — ${tools}`
}

/**
 * The select's own title: what the **selected** agent runs as and on, in three
 * lines — `<agent>: <server>`, `model: <model>`, and the two hubs with their
 * verdict. The server name comes from the catalogue entry the row points at, and
 * the model name from that entry or — while the catalogue has not been read —
 * from the name the row carries itself. A half that cannot be named is dropped,
 * never guessed.
 */
export function modeSelectTitle({
  row,
  models = [],
  batchActive = false,
}: {
  row: AgentRow | null
  models?: readonly ConfigModel[]
  batchActive?: boolean
}): string {
  if (!row) return ''
  const entry = models.find((model) => model.id === row.modelId)
  const modelName = String(entry?.name ?? row.modelName ?? '').trim()
  const serverName = String(entry?.serverName ?? '').trim()
  const lines = [serverName ? `${row.label}: ${serverName}` : row.label]
  if (modelName) lines.push(`model: ${modelName}`)
  lines.push(
    `MCP: ${row.mcpEnable !== false ? 'On' : 'Off'}, LSP: ${row.lspEnable !== false ? 'On' : 'Off'}`,
  )
  if (batchActive) lines.push('a running lot keeps the agent it launched with')
  return lines.join('\n')
}

/**
 * Whether the whole select is inert: a running lot whose agent the runner took at
 * launch, and nothing else. A mid-stream switch is not in here — the server
 * accepts an `agentMode` change at any point in a thread, so switching cannot
 * reach the turn already in flight.
 */
export function modeSelectDisabled(batchActive = false): boolean {
  return !!batchActive
}

/**
 * One quiet line about what the store's read noticed. Not a modal and not a
 * banner: a warning that cannot be dismissed would nag on every turn. The agents
 * are rows, so the line names the dialog the user can fix them in.
 */
export function findingsLine(findings: readonly AgentFinding[] | undefined): string | null {
  const count = findings?.length ?? 0
  if (!count) return null
  return `${count} problem${count === 1 ? '' : 's'} in nojae's settings store — see the Agent modes dialog`
}

/** What a loaded session's agent answers: the row to use, and what to say about it. */
export interface SessionAgentMode {
  current: string | null
  notice: string | null
}

/**
 * The agent a loaded session file asked for, judged against the rows the read
 * answered.
 *
 * **The file wins over the tab's memory**, which is the one place the two kinds of
 * state meet: the file describes the conversation, `sessionStorage` describes the
 * tab, and the more specific one answers a resume. An unknown id falls back to the
 * list's first entry — never to a different persona silently, and never by
 * refusing to load the conversation.
 */
export function sessionAgentMode(
  rows: readonly AgentRow[],
  rawId: string | null,
  listLoaded: boolean,
): SessionAgentMode {
  const wanted = typeof rawId === 'string' ? rawId.trim() : ''
  if (!wanted) {
    // A v3 file carries no agent: the composer keeps the one it had.
    return { current: null, notice: null }
  }
  if (!listLoaded) {
    // Nothing trustworthy to judge it against, and the composer already refuses to
    // send without a list. Said out loud, because a saved agent that silently does
    // nothing reads as a bug.
    return {
      current: null,
      notice: `The saved session asked for agent mode "${wanted}", but the agent list could not be read — the composer cannot send until it is.`,
    }
  }
  const found = rows.find((row) => row.id === wanted)
  if (found) return { current: found.id, notice: null }
  const fallback = rows[0] ?? null
  const label = fallback?.label ?? 'the first agent'
  return {
    current: fallback?.id ?? null,
    notice: `The saved session asked for agent mode "${wanted}", which this installation does not have — using ${label}.`,
  }
}
