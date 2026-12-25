// The shape of `GET /api/workspace` — the tab's folder, and what the server
// answered about it.
//
// The one read the app asks **about a folder rather than inside one**, so it is
// the route that may be called with no field at all: the boot read of a tab that
// remembers nothing. What comes back is the canonical text of the folder the read
// answered about, the four reserved files in it, and the pool's answer about this
// folder's tools.
//
// The hub blocks are deliberately loose: this route reports the pool's state and
// never admits a folder, so the catalogue it carries is a summary, and the
// panels' own reads (`/api/mcp`, `/api/lsp`) are the contract for a connector
// row. A schema here that demanded a full connector row would make a folder with
// no live set a shape break, which is the opposite of what the route says.

import { z } from 'zod'

/**
 * One reserved file, as a read-only report: where it is, and what the read made of it.
 *
 * Absence and damage are two different facts and never share a word: `absent` is
 * the normal state of a workspace that has declared nothing (no `error`), while
 * `unreadable` is damage — not JSON, not an object, a folder at that path.
 */
export const reservedFileState = z.object({
  /**
   * `created` / `existing` / `absent` / `unreadable` / `failed` — an unknown one
   * is reported as it came.
   */
  state: z.string(),
  path: z.string().nullable(),
  error: z.string().nullable(),
})

/** The pool's line: which workspaces are live, and whether the ceiling is reached. */
export const hubPoolSummary = z.object({
  workspaces: z.array(
    z.object({
      root: z.string(),
      state: z.string(),
    }),
  ),
  limit: z.number(),
  atLimit: z.boolean(),
})

/** One hub half of the workspace read: is anything running here, and was it just built? */
export const hubReport = z.object({
  installed: z.boolean(),
  built: z.boolean().optional(),
})

export const workspaceHubs = z.object({
  mcp: hubReport,
  lsp: hubReport,
  pool: hubPoolSummary.optional(),
})

export const workspacePayload = z.object({
  /** The **canonical** folder the read answered about — the tab's one value. */
  workspace: z.string(),
  /** The installation folder, kept for the interface's "back to the installation" affordance. */
  default: z.string(),
  policy: reservedFileState.nullable(),
  mcpSettings: reservedFileState.optional(),
  lspSettings: reservedFileState.optional(),
  lspSettingsTemplate: reservedFileState.optional(),
  hubs: workspaceHubs.optional(),
})

export type WorkspacePayload = z.infer<typeof workspacePayload>
export type ReservedFileState = z.infer<typeof reservedFileState>
export type WorkspaceHubs = z.infer<typeof workspaceHubs>
export type HubPoolSummary = z.infer<typeof hubPoolSummary>
