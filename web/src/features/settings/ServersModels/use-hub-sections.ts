// The Settings dialog's two hub sections: this workspace's declared connectors and
// language servers, and the switch that activates one.
//
// The rows are **server state** read through Query under the workspace-scoped
// `queryKeys.mcp(folder)` / `queryKeys.lsp(folder)` — the same cache entry the
// WorkBench's tool panels read, so one fetch answers both. Unlike the panels, which
// snapshot only the rows the workspace activated, the dialog lists **every** declared
// row: a thing that is switched off is exactly what a user needs to see in order to
// switch it on.
//
// The tick is the whole decision and it is the **workspace's activation** — the
// declaration file's `enable` flag. It is written the moment it is made, through the
// hub slice's `activate`, which is that write and nothing else. The WorkBench's hub
// toggles are the conversation's allowlist, are never persisted, and never reach
// this file.

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'

import { lspQuery, mcpQuery } from '../../../shared/api/hubs'
import type { HubRow, McpRow } from '../../../shared/api/schema/hubs'
import { useHubStore } from '../../../store/hubs'
import { useSettingsStore } from '../../../store/settings'
import { useWorkspaceStore } from '../../../store/workspace'

export interface HubSection<Row extends HubRow = HubRow> {
  /** Every declared row, in declaration order, with its live status. */
  rows: Row[]
  /** The declaration's `installed` flag — null until a read answered. */
  installed: boolean | null
  /** The route's own sentence when it refused this workspace. */
  error: string | null
  /** The declaration file's validation errors, joined by the route. */
  fileError: string | null
  loading: boolean
}

/** The two sections are not one shape: an MCP row says whether the app owns it. */
export interface HubSections {
  mcp: HubSection<McpRow>
  lsp: HubSection<HubRow>
}

export function useHubSections(): HubSections {
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  // Every workspace-scoped read waits for the boot read: issued early it would name
  // no folder and answer about the server's own — the same guard the WorkBench's
  // panels and the bar's settings button hold.
  const mcp = useQuery({ ...mcpQuery(folder), enabled: booted })
  const lsp = useQuery({ ...lspQuery(folder), enabled: booted })
  const open = useSettingsStore((state) => state.open)
  const seedActivated = useSettingsStore((state) => state.seedActivated)
  // A refused **tick** lands on the hub slice's own error line, and a refused read on
  // the query's. The slice's is the more recent fact of the two (its read clears it on
  // success), so it wins — one line, whichever of the two produced it.
  const mcpTickError = useHubStore((state) => state.mcp.error)
  const lspTickError = useHubStore((state) => state.lsp.error)

  // The ticks mirror the file the save writes back to, so a read re-derives them and
  // a tick that was never stored cannot linger on screen. Opening the dialog re-derives
  // them from the declaration already in the cache: a close drops the copies, and a
  // cached answer whose identity did not change would otherwise leave every switch
  // drawn as off — which the next close would then write back as an empty activation.
  //
  // An activation write in flight holds ticks the declaration does not carry yet, so a
  // read answering mid-write must not re-derive them away: the write loop's next pass
  // is still owed them, and re-deriving now would drop the tick the user just made.
  useEffect(() => {
    if (!open) return
    if (useSettingsStore.getState().hubWriting.mcp) return
    if (mcp.data) seedActivated('mcp', mcp.data.connectors)
  }, [open, mcp.data, seedActivated])
  useEffect(() => {
    if (!open) return
    if (useSettingsStore.getState().hubWriting.lsp) return
    if (lsp.data) seedActivated('lsp', lsp.data.servers)
  }, [open, lsp.data, seedActivated])

  return {
    mcp: {
      rows: mcp.data?.connectors ?? [],
      installed: mcp.data?.installed ?? null,
      error: mcpTickError ?? (mcp.error ? mcp.error.message : null),
      fileError: mcp.data?.externalsError ?? null,
      loading: booted && mcp.isPending,
    },
    lsp: {
      rows: lsp.data?.servers ?? [],
      installed: lsp.data?.installed ?? null,
      error: lspTickError ?? (lsp.error ? lsp.error.message : null),
      fileError: lsp.data?.serversError ?? null,
      loading: booted && lsp.isPending,
    },
  }
}
