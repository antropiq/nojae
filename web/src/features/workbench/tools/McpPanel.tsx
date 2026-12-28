// The MCP half of the tools dock: this conversation's connector switches.
//
// The panel's rules and its geometry live in `HubPanel.tsx`; this file answers
// the MCP-specific question of what the empty line says: no connector is switched
// on for this conversation, and the switches are Settings' — the app's own tools
// are always rows here, so this line never asks for a declaration file.

import { HubPanel } from './HubPanel'
import { useTranslation } from '../../../shared/i18n'
import { setMeUpLabel } from '../../../shared/domain/wizard-rules'
import type { McpSlice } from '../../../store/hubs'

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
  const { t } = useTranslation()
  // The empty panel's one sentence: nothing is switched on for this conversation,
  // where the switches live, and the click the button above adds for a connector
  // of the user's own.
  const emptyLine = t('workbench.toolsDock.emptyLine.mcp', { setup: setMeUpLabel() })

  return (
    <HubPanel
      kind="mcp"
      entries={hub.connectors}
      enabled={hub.enabled}
      error={hub.error}
      loaded={hub.loaded}
      locked={hub.locked}
      restarting={hub.restarting}
      gatedByAgent={gatedByAgent}
      busy={busy}
      batchActive={batchActive}
      agentLabel={agentLabel}
      emptyLine={emptyLine}
      setup={setup}
      onToggle={onToggle}
      onRestart={onRestart}
    />
  )
}
