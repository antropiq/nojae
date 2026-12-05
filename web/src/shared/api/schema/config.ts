// The shapes of the two installation-scoped config reads, and of the six writes
// that answer with the same envelope.
//
// `GET /api/config` is the install's catalogue: the models come back as a **list**,
// not as one connection, because which model a view is looking at is the composer's
// answer, so a model's server and its context window travel with the model they
// describe. Nothing here resolves an agent and nothing here invents a default.
//
// The `store` block is the one thing the app bar answers with: is the settings
// store usable, and the server's sentence naming its path when it is not. The
// bar's read treats a refusal as an answer too — an unusable store answers 422
// with that sentence — so both shapes are described here.
//
// `GET /api/servers` is the Settings dialog's whole payload: every server **with
// its models**, the caps the form enforces, and the cross-store unassigned count.
// The nesting is the shape the dialog renders, and every write to those rows
// answers with the same envelope, which is what lets the dialog re-baseline on the
// server's rows instead of splicing the one it sent.

import { z } from 'zod'

/** One model of one server, as the catalogue lists it. */
export const configModel = z.object({
  id: z.number(),
  name: z.string(),
  serverId: z.number(),
  serverName: z.string(),
  serverUrl: z.string().optional(),
  supportsVision: z.boolean().optional(),
  /** The occupancy gauge's cap (`meta.n_ctx`), null when the server hides it. */
  contextWindow: z.number().nullable().optional(),
})

/** Is nojae's settings store usable, and the one sentence when it is not. */
export const configStoreState = z.object({
  usable: z.boolean(),
  sentence: z.string().nullable(),
})

export const configPayload = z.object({
  models: z.array(configModel),
  store: configStoreState.optional(),
  /** The pair this run was booted with — what the next refused round will spend. */
  retryBudget: z.object({ maxRetry: z.number(), waitSeconds: z.number() }).optional(),
})

// -- the connection: servers, their models, and the caps ----------------------

/** One model row, as the store holds it — the six samplers included. */
export const connectionModel = z.object({
  id: z.number(),
  serverId: z.number(),
  name: z.string(),
  sysPrompt: z.string().optional(),
  temperature: z.number().nullable().optional(),
  topP: z.number().nullable().optional(),
  topK: z.number().nullable().optional(),
  minP: z.number().nullable().optional(),
  repeatPenalty: z.number().nullable().optional(),
  presencePenalty: z.number().nullable().optional(),
  reasoning: z.string().nullable().optional(),
  supportsVision: z.boolean().optional(),
})

/** One server **with its models**, and the credential the dialog edits. */
export const connectionServer = z.object({
  id: z.number(),
  name: z.string(),
  url: z.string(),
  apiKey: z.string().optional(),
  models: z.array(connectionModel),
})

/** One sampler's bounds, as the server states them. An absent bound is none. */
export const samplerRange = z.object({
  min: z.number().nullable().optional(),
  max: z.number().nullable().optional(),
})

export const connectionCaps = z.object({
  samplerRanges: z.record(z.string(), samplerRange).optional(),
  reasoningLevels: z.array(z.string()).optional(),
})

/** The one cross-store count: how many agents have nothing to run on. */
export const connectionUnassigned = z.object({
  agentsWithoutModel: z.number(),
  agents: z.number(),
})

/** `GET /api/servers` — and the answer of all six writes. */
export const connectionPayload = z.object({
  servers: z.array(connectionServer),
  caps: connectionCaps.nullish(),
  unassigned: connectionUnassigned.nullish(),
})

/** `GET /api/models?serverUrl=…` — the live listing of one endpoint. The API key
 * travels in the `nojae-model-api-key` header, never in the query string. */
export const modelListingPayload = z.object({
  models: z.array(z.string()),
})

export type ConfigModel = z.infer<typeof configModel>
export type ConfigPayload = z.infer<typeof configPayload>
export type ConfigStoreState = z.infer<typeof configStoreState>
export type ConnectionModel = z.infer<typeof connectionModel>
export type ConnectionServer = z.infer<typeof connectionServer>
export type ConnectionCaps = z.infer<typeof connectionCaps>
export type ConnectionUnassigned = z.infer<typeof connectionUnassigned>
export type ConnectionPayload = z.infer<typeof connectionPayload>
export type ModelListingPayload = z.infer<typeof modelListingPayload>
