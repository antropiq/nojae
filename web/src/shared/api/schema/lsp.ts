// The shape of `POST /api/lsp/query` — the one envelope the Editor pane and the
// status bar read.
//
// The route answers from the hub's own state, so the envelope is the contract for
// three different questions (`status`, `definition`, `diagnostics`, …) and the
// `result` under it differs per action. Only the envelope is fixed here: the
// per-action results are mapped by the module that asks, and this schema stays
// honest about what the route guarantees rather than inventing a result shape for
// every action.
//
// `status` is the hub's word, never ours: `ok`, `no_server`, `starting`, `error`.
// A `no_server` answer carries `reason` — the hub's own sentence — which is what
// lets the bar say *why* nothing answers for a file instead of going blank.

import { z } from 'zod'

export const lspQueryEnvelope = z.object({
  status: z.string(),
  server: z.string().nullable(),
  reason: z.string().nullable(),
  action: z.string(),
  result: z.unknown().optional(),
})

/** The body the route takes. The position travels only for the actions that have
 * one, already 0-based; the text only when the buffer is dirty. */
export const lspQueryInput = z.object({
  action: z.string(),
  path: z.string().optional(),
  line: z.number().optional(),
  character: z.number().optional(),
  text: z.string().optional(),
  /** The conversation's allowlist — omitted when the snapshot failed, which the
   * route reads as "every activated server". */
  lspEnabled: z.array(z.string()).optional(),
})

export type LspQueryEnvelope = z.infer<typeof lspQueryEnvelope>
export type LspQueryInput = z.infer<typeof lspQueryInput>

// -- the `diagnostics` answer's result -----------------------------------------
//
// The route answers this action with `{ analysed, version, items, suppressed }`, and
// the item shape is the app's own vocabulary: coordinates 0-based, severities spelled
// by name. It is declared here, at the wire boundary, because two layers read it — the
// store that holds the answer and the Monaco mapping that draws it — and a shape
// written in one of them would be the other one's guess.

/** A 0-based coordinate pair, as the query route spells it. */
export interface WirePosition {
  line: number
  character: number
}

/** The severity names the wire uses. */
export type WireSeverity = 'error' | 'warning' | 'info' | 'hint'

/** One diagnostic the query route reported for a buffer. */
export interface WireDiagnostic {
  range: { start: WirePosition; end: WirePosition }
  /** Spelled by name; an unrecognised name is treated as an error. */
  severity?: string
  message: string
  code?: string | number | null
  source?: string | null
}
