// The MCP half of the tools dock: this conversation's connector switches.
//
// The panel's rules and its geometry live in `HubPanel.tsx`; this file answers
// the MCP-specific questions — what the empty line says, and what the restart
// does.

import { HubPanel } from './HubPanel'
import type { McpSlice } from '../../../store/hubs'

/** The empty line and the button above it are built around one label, so they cannot drift. */
export const SET_ME_UP_LABEL = 'Set me up!'

export interface McpPanelProps {
  /** The hub slice's MCP half: the rows, the conversation's toggles, the refusal. */
  hub: McpSlice
  /** The selected agent has `mcpEnable` false. */
  gatedByAgent: boolean
  agentLabel: string
  busy: boolean
  batchActive: boolean
  setup: { label: string; disabled: boolean; onOpen: () => void }
  onToggle: (id: string, on: boolean) => void
  onRestart: () => void
}

export function McpPanel({
  hub,
  gatedByAgent,
  agentLabel,
  busy,
  batchActive,
  setup,
  onToggle,
  onRestart,
}: McpPanelProps) {
  // The empty panel's one sentence: which declaration file, that the entry is
  // switched on in Settings, and the click the button above adds.
  const emptyLine =
    'No MCP connector is available for this conversation — declare one in ' +
    `.nojae/mcp-settings.json and switch it on in Settings, or press ${SET_ME_UP_LABEL} ` +
    'and it prepares that entry for you to paste in.'

  return (
    <HubPanel
      kind="mcp"
      title="MCP tools"
      gateSubject="MCP tools"
      statusTitle={(status) => `Connector is ${status} — its tools are unavailable`}
      entries={hub.connectors}
      enabled={hub.enabled}
      error={hub.error}
      locked={hub.locked}
      restarting={hub.restarting}
      gatedByAgent={gatedByAgent}
      busy={busy}
      batchActive={batchActive}
      agentLabel={agentLabel}
      emptyLine={emptyLine}
      setup={setup}
      restartTitle="Restart the MCP hub: reconnect every connector from .nojae/mcp-settings.json"
      restartingTitle="Restarting MCP connectors…"
      onToggle={onToggle}
      onRestart={onRestart}
    />
  )
}
