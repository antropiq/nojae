// The LSP half of the tools dock: this conversation's language-server switches.
//
// Always on screen, like the MCP panel beside it: the two are the Chat left
// column's fixed width, so a workspace that has not written its
// `.nojae/lsp-settings.json` yet must not cost the reasoning timeline half of it.
// Its restart button is what picks up a file written after the boot scan.
//
// A lazy server's dot stays gray until its first tool call spawns it — that is a
// running hub answering a status, not a fault.

import { HubPanel } from './HubPanel'
import { useTranslation } from '../../../shared/i18n'
import type { LspSlice } from '../../../store/hubs'
import { setMeUpLabel } from '../../../shared/domain/wizard-rules'

export interface LspPanelProps {
  /** The hub slice's LSP half: the rows, the conversation's toggles, the refusal. */
  hub: LspSlice
  /** The selected agent has `lspEnable` false. */
  gatedByAgent: boolean
  agentLabel: string
  busy: boolean
  batchActive: boolean
  setup: { label: string; disabled: boolean; onOpen: () => void }
  onToggle: (id: string, on: boolean) => void
  onRestart: () => void
}

export function LspPanel({
  hub,
  gatedByAgent,
  agentLabel,
  busy,
  batchActive,
  setup,
  onToggle,
  onRestart,
}: LspPanelProps) {
  const { t } = useTranslation()
  // The same rule as the MCP panel's: the sentence names both paths and invites
  // the click. The template is seeded, the declaration never is.
  const emptyLine = t('workbench.toolsDock.emptyLine.lsp', { setup: setMeUpLabel() })

  return (
    <HubPanel
      kind="lsp"
      entries={hub.servers}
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
