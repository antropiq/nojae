// The shapes of `GET /api/mcp` and `GET /api/lsp` — this folder's declared
// connectors and language servers, merged with their live status.
//
// Both routes answer from a scan of the workspace's own declaration file, so the
// rows are the folder's and the statuses come from that folder's manager: one
// tab's panel can never show another tab's connectors. Secret material
// (`headers`, `env`, `initializationOptions`) is stripped server-side, so it is
// absent here rather than optional.
//
// `active` is the **workspace-level** activation — the Settings dialog's tick,
// which writes the declaration's `enable` flag. It is not the conversation's
// allowlist, which is browser state and never travels in a payload row.
//
// `built` is the visible-restart flag: true when this answer came from a hub set
// that was just admitted or rebuilt. The app bar's one line reads it.
//
// An MCP row answers `appOwned` — true for the connectors Nojaé defines in code —
// so no surface here spells the ids the app owns. The LSP route answers no such
// field, which is why the two row shapes are not one shape.

import { z } from 'zod'

/** One declared connector or language server, with the status its manager reports. */
export const hubRow = z.object({
  id: z.string(),
  label: z.string(),
  /** The declaration's own `enable` flag, as the route spells it back. */
  active: z.boolean(),
  /** `running` / `stopped` / `starting` / `error` — the server's word, not ours. */
  status: z.string(),
  /** The entry's own failure sentence, when its status is a failure. */
  error: z.string().nullable().optional(),
  /** An LSP row answers with the tools it publishes; an MCP row does not. */
  toolCount: z.number().optional(),
})

/**
 * An MCP row: a `hubRow` that says whether Nojaé itself brings the connector.
 *
 * `appOwned` is the mark the route puts on every row, so this side never has to
 * know the three ids the app owns; an app-owned row also answers with its human
 * `label` and its `description`, and carries no secret-bearing key at all.
 */
export const mcpRow = hubRow.extend({
  appOwned: z.boolean(),
  /** The one line saying what an app-owned connector is for. A user row's
   * description is its own and is not this panel's to print. */
  description: z.string().optional(),
})

/** The pair of reads share: is the hub installed at all, and was it just rebuilt. */
const hubEnvelope = z.object({
  installed: z.boolean().optional(),
  built: z.boolean().optional(),
})

export const mcpPayload = hubEnvelope.extend({
  connectors: z.array(mcpRow),
  /** The declaration file's validation errors, joined by the route. */
  externalsError: z.string().nullable(),
})

export const lspPayload = hubEnvelope.extend({
  servers: z.array(hubRow),
  serversError: z.string().nullable(),
})

export type HubRow = z.infer<typeof hubRow>
export type McpRow = z.infer<typeof mcpRow>
export type McpPayload = z.infer<typeof mcpPayload>
export type LspPayload = z.infer<typeof lspPayload>
