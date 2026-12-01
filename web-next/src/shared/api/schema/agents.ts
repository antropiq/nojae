// The shape of `GET /api/agents` — the rows the composer selects from, and the
// numbers the Agents dialog's form enforces.
//
// Only the fields the app bar's running line reads are required on a row: an
// agent answers "can it run at all" with `modelId` plus the resolved
// `modelName`, and the line names the model the turn was **sent** as. The
// dialog's own fields stay optional on purpose: a read that demanded one the
// bar never shows would break the bar for a reason that is not the bar's.
//
// `caps` is typed rather than an open record because it is the **only** source
// of a form bound: the byte counter, the id pattern and the tool-iteration
// floor arrive here, and no number is spelled anywhere in the client. A cap the
// payload does not answer is "no client-side cap", which the server still
// enforces.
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
  /** Which fields of the row the user owns. Data, never an id comparison. */
  readonly: z.boolean().optional(),
  /** Whether Delete is offered for it — a separate flag from `readonly`. */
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

/** The bounds the Agents form enforces as the user types. */
export const agentCaps = z.object({
  maxIdChars: z.number().optional(),
  /** A pattern the server also refuses against, matched as written. */
  idPattern: z.string().optional(),
  maxLabelChars: z.number().optional(),
  maxPersonaBytes: z.number().optional(),
  maxPersonaLines: z.number().optional(),
  minToolIteration: z.number().optional(),
})

export const agentsPayload = z.object({
  agents: z.array(agentRow),
  caps: agentCaps.optional(),
  findings: z.array(agentFinding).optional(),
})

export type AgentRow = z.infer<typeof agentRow>
export type AgentFinding = z.infer<typeof agentFinding>
export type AgentCaps = z.infer<typeof agentCaps>
export type AgentsPayload = z.infer<typeof agentsPayload>
