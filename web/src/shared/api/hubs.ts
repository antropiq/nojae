// The two hub reads, spelled once.
//
// Both are **workspace-scoped**: a hub is bound to a folder at birth, so the
// declaration file that is scanned, and the live statuses of the rows it names,
// belong to that folder — two tabs on two folders list two different sets.
//
// Why a module and not call sites: the WorkBench's tool panels snapshot this
// folder's connectors for the conversation (`store/hubs.ts`), and the Settings
// dialog lists the same rows to switch them on. Two fetchers under one key would
// mean whichever ran first decided what the other found in the cache, so the pair
// (key, fetcher) lives here and both readers only ask.
//
// `staleTime: 0` is deliberate: the declaration file is hand-editable, and both
// readers want a fresh scan rather than a stored answer.

import { apiGet, apiSend, parseResponse, withWorkspace } from './client'
import { queryKeys } from './keys'
import type { QueryDeclaration } from './queries'
import { lspPayload, mcpPayload, type LspPayload, type McpPayload } from './schema/hubs'

/** `GET /api/mcp` — this folder's declared connectors with live status. */
export function mcpQuery(root: string): QueryDeclaration<McpPayload> & { staleTime: number } {
  return {
    queryKey: queryKeys.mcp(root),
    queryFn: async () => parseResponse(mcpPayload, await apiGet(withWorkspace('/api/mcp', root))),
    staleTime: 0,
  }
}

/** `GET /api/lsp` — this folder's declared language servers with live status. */
export function lspQuery(root: string): QueryDeclaration<LspPayload> & { staleTime: number } {
  return {
    queryKey: queryKeys.lsp(root),
    queryFn: async () => parseResponse(lspPayload, await apiGet(withWorkspace('/api/lsp', root))),
    staleTime: 0,
  }
}

/** The activation write: `POST /api/{mcp,lsp}` with the enabled ids and nothing
 * else. The route writes the declaration's `enable` flag for those rows only. */
export async function activateHubRows(
  kind: 'mcp' | 'lsp',
  root: string,
  ids: string[],
): Promise<McpPayload | LspPayload> {
  const body = await apiSend<unknown>(withWorkspace(`/api/${kind}`, root), { enabled: ids })
  return kind === 'mcp' ? parseResponse(mcpPayload, body) : parseResponse(lspPayload, body)
}
