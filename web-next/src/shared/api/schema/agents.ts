// The shape of `GET /api/agents` — the rows the composer selects from.
//
// Only the fields the app bar's running line reads are required here: an agent
// row answers "can it run at all" with `modelId` plus the resolved `modelName`,
// and the line names the model the turn was **sent** as. The dialog's form
// fields and the payload's `caps` belong to the settings screens, and the
// schema stays loose for them on purpose: a read that demanded a field only the
// dialog needs would break the bar for a reason that is not the bar's.
//
// No agent id is spelled anywhere in this tree: the app-owned row is recognised
// by the `readonly` and `deletable` flags the server sends, both of them data.

import { z } from 'zod'

export const agentRow = z.object({
  id: z.string(),
  label: z.string(),
  /** The model this agent runs on — null is legal, and means it cannot run. */
  modelId: z.number().nullable(),
  /** The resolved model's name, or null. With `modelId`, the whole run verdict. */
  modelName: z.string().nullable().optional(),
  readonly: z.boolean().optional(),
  deletable: z.boolean().optional(),
  /** Whether this agent's turn may reach the tool hubs. Absent means it may. */
  mcpEnable: z.boolean().optional(),
  lspEnable: z.boolean().optional(),
  maxToolIteration: z.number().nullable().optional(),
  systemMessage: z.string().optional(),
})

/** What the store's read noticed about a row it could not use. */
export const agentFinding = z.object({
  kind: z.string().optional(),
  message: z.string(),
})

export const agentsPayload = z.object({
  agents: z.array(agentRow),
  /** The numbers the dialog's form enforces, so none is spelled in the client. */
  caps: z.record(z.string(), z.unknown()).optional(),
  findings: z.array(agentFinding).optional(),
})

export type AgentRow = z.infer<typeof agentRow>
export type AgentFinding = z.infer<typeof agentFinding>
export type AgentsPayload = z.infer<typeof agentsPayload>
