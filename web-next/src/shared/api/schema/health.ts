// The shape of `GET /api/health` — the reachability probe.
//
// The backend declares no `response_model`, so this module *is* the contract for
// this route, written from what `src/api/server.py` answers. A schema this small
// is enough because the indicator asks one question — is this process reachable —
// and the boot block is process state with no file behind it.

import { z } from 'zod'

/** What this run was booted with — read by the settings screens, not by the bar. */
export const healthBootFlags = z.object({
  llmDebug: z.boolean(),
  networkMaxRetry: z.number(),
  networkWaitFor: z.number(),
  port: z.number(),
})

export const healthPayload = z.object({
  /** The only field the connection indicator reads. */
  status: z.literal('ok'),
  boot: healthBootFlags,
})

export type HealthPayload = z.infer<typeof healthPayload>
