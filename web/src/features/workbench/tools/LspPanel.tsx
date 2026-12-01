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
import type { LspSlice } from '../../../store/hubs'
import { SET_ME_UP_LABEL } from '../../../shared/domain/wizard-rules'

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
  // The same rule as the MCP panel's: the sentence names both paths and invites
  // the click. The template is seeded, the declaration never is.
  const emptyLine =
    'No language server is switched on for this conversation — copy the seeded ' +
    `.nojae/lsp-settings.template.json to .nojae/lsp-settings.json, or press ${SET_ME_UP_LABEL} ` +
    'and it prepares an entry to paste there, then switch the servers on in Settings.'

  return (
    <HubPanel
      kind="lsp"
      title="LSP tools"
      gateSubject="Language-server tools"
      statusTitle={(status) => `Language server is ${status} — its tools start on the first call`}
      entries={hub.servers}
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
      restartTitle="Restart the LSP hub: respawn every server from .nojae/lsp-settings.json"
      restartingTitle="Restarting language servers…"
      onToggle={onToggle}
      onRestart={onRestart}
    />
  )
}
