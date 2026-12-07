// What the two tool hubs hold for this conversation.
//
// Two places read this (each panel's own body, and the tools dock's folded
// summary). Nothing here decides geometry: both panels always render, so the
// Chat left column keeps its two-panel width whatever the declaration files
// hold. A hub with no declared entry is a panel that says so, never one that
// disappears — an unconfigured workspace must not cost the reasoning timeline
// half its column.
//
// The state types name only the fields these answers read, so the store may hold
// the rest of a hub slice (`loaded`, `locked`, `restarting`, `error`) without
// this module knowing, and a panel that has no hub state to show still passes.

/** One declared connector or language server — an entry is identified by its id. */
export type HubEntry = { id: string }

/** The MCP half of the conversation's hub state. */
export type McpHubState = {
  connectors: readonly HubEntry[]
  /** id -> switched on for this conversation. An absent id is switched off. */
  enabled: Record<string, boolean>
}

/** The LSP half of the conversation's hub state. */
export type LspHubState = {
  servers: readonly HubEntry[]
  /** id -> switched on for this conversation. An absent id is switched off. */
  enabled: Record<string, boolean>
}

/** Both hubs, as one shape, so a caller passes what it holds. */
export type HubState = { mcp: McpHubState; lsp: LspHubState }

/** Does the MCP hub hold anything to switch? */
export function mcpHasEntries(state: HubState): boolean {
  return state.mcp.connectors.length > 0
}

/** Does the LSP hub hold anything to switch? */
export function lspHasEntries(state: HubState): boolean {
  return state.lsp.servers.length > 0
}

/** How one hub's count is rendered: a catalogue lookup, or a plain join when
 * the caller hands none (the counts themselves are not prose). */
export type HubTranslate = (key: string, values: Record<string, unknown>) => string

const DEFAULT_TRANSLATE: HubTranslate = (key, values) =>
  key === 'workbench.toolsDock.hubCount'
    ? `${String(values.hub)} ${String(values.on)}/${String(values.total)}`
    : key

/** How many of one hub's entries are switched on, as `MCP 2/3`. */
function hubCount(
  label: string,
  entries: readonly HubEntry[],
  enabled: Record<string, boolean>,
  translate: HubTranslate,
) {
  const on = entries.filter((entry) => enabled[entry.id] === true).length
  return translate('workbench.toolsDock.hubCount', { hub: label, on, total: entries.length })
}

/**
 * `MCP 2/3 · LSP 1/2`: how many of each hub's tools are switched on, shown while
 * the dock is folded (the switches themselves are only in the panels). A hub
 * with nothing declared contributes nothing to the line.
 */
export function hubsSummary(state: HubState, translate: HubTranslate = DEFAULT_TRANSLATE): string {
  const parts: string[] = []
  if (state.mcp.connectors.length > 0) {
    parts.push(hubCount('MCP', state.mcp.connectors, state.mcp.enabled, translate))
  }
  if (state.lsp.servers.length > 0) {
    parts.push(hubCount('LSP', state.lsp.servers, state.lsp.enabled, translate))
  }
  return parts.join(' · ')
}
