// The shape of `GET /api/config` — the install's catalogue, and the settings
// store's own state.
//
// The models come back as a **list**, not as one connection: which model a view
// is looking at is the composer's answer, so a model's server and its context
// window travel with the model they describe. Nothing here resolves an agent and
// nothing here invents a default.
//
// The `store` block is the one thing the app bar answers with: is the settings
// store usable, and the server's sentence naming its path when it is not. The
// bar's read treats a refusal as an answer too — an unusable store answers 422
// with that sentence — so both shapes are described here.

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

export type ConfigModel = z.infer<typeof configModel>
export type ConfigPayload = z.infer<typeof configPayload>
export type ConfigStoreState = z.infer<typeof configStoreState>
