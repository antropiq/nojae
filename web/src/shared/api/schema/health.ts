// The shape of `GET /api/health` — the reachability probe.
//
// The backend declares no `response_model`, so this module *is* the contract for
// this route, written from what `src/api/server.py` answers. A schema this small
// is enough because the indicator asks one question — is this process reachable —
// and the boot block is process state with no file behind it.
//
// The certificate block is the one member that is not a boot flag: it is read from
// the certificate folder, so a run that serves nothing encrypted answers `null` all
// the way down and no folder is read for it.

import { z } from 'zod'

/** What this run was booted with — read by the settings screens, not by the bar. */
export const healthBootFlags = z.object({
  host: z.string(),
  llmDebug: z.boolean(),
  networkMaxRetry: z.number(),
  networkWaitFor: z.number(),
  lastSentMessageBuffer: z.number(),
  port: z.number(),
  https: z.boolean(),
})

/** The certificate's expiry, as far as a browser needs to know about it. */
export const healthCertificate = z.object({
  expiresOn: z.string().nullable(),
  daysLeft: z.number().nullable(),
  /** The boot's own warning, when the certificate is due; null otherwise. */
  warning: z.string().nullable(),
})

export const healthPayload = z.object({
  /** The only field the connection indicator reads. */
  status: z.literal('ok'),
  /**
   * Whether this **caller** must sign in: the shell reads it to decide between
   * the app and the login screen. A caller carrying the month-long cookie reads
   * `false` and never sees the screen again until it expires; the gate staying
   * on for that tab is the server's business, not this field's. The credential
   * itself never travels.
   */
  requiresAuth: z.boolean(),
  boot: healthBootFlags,
  certificate: healthCertificate,
})

export type HealthPayload = z.infer<typeof healthPayload>
