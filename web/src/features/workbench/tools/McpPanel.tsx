// The MCP half of the tools dock: this conversation's connector switches.
//
// The panel's rules and its geometry live in `HubPanel.tsx`; this file answers
// the MCP-specific questions — what the empty line says, and what the restart
// does.

import { HubPanel } from './HubPanel'
import { useTranslation } from '../../../shared/i18n'
import { SET_ME_UP_LABEL } from '../../../shared/domain/wizard-rules'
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
  // The empty panel's one sentence: which declaration file, that the entry is
  // switched on in Settings, and the click the button above adds.
  const emptyLine = t('workbench.toolsDock.emptyLine.mcp', { setup: SET_ME_UP_LABEL })

  return (
    <HubPanel
      kind="mcp"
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
      onToggle={onToggle}
      onRestart={onRestart}
    />
  )
}
