// The wizard's entry point: the two buttons' one verdict, and the click that opens
// the dialog.
//
// It lives in `shared/hooks/` because the two halves of the pair belong to
// different features: the WorkBench's tool panels draw the buttons, and the dialog
// they open is mounted at the app shell. Features do not import each other, so the
// shared half is the verdict and the verb.
//
// The gate is `setMeUpSlotFor`'s answer — the same function the rules suite judges
// — so the panel that draws the button decides nothing. Nothing the hub toggles are
// gated by gates preparation: discovery writes nothing and starts nothing, so a
// streaming reply, a running lot, a locked toggle set, an agent mode that switches
// this hub off and a hub route that refused the workspace all leave the button
// live. The only gate is the model.

import { useQuery } from '@tanstack/react-query'

import { agentInPlay, useAgentsStore } from '../../store/agents'
import { useChatStore } from '../../store/chat'
import { useHubStore } from '../../store/hubs'
import { useWizardStore } from '../../store/wizard'
import { useWorkspaceStore } from '../../store/workspace'
import { agentsQuery } from '../api/queries'
import type { WizardFamily } from '../api/schema/wizard'
import { setMeUpSlotFor, type WizardGateContext, type WizardSlot } from '../domain/wizard-rules'

/** The state the gate reads, in the gate's own fields plus the agent row. */
export interface WizardGateFacts {
  agent: ReturnType<typeof agentInPlay>
  connection: ReturnType<typeof useWizardStore.getState>['connection']
  phase: ReturnType<typeof useChatStore.getState>['phase']
  lotActive: boolean
  mcpLocked: boolean
  lspLocked: boolean
  poolRefusal: string | null
}

/** The gate's context for one family. The five fields the button ignores are
 * filled here rather than dropped, so the rule is asserted rather than intended. */
export function wizardGateContext(family: WizardFamily, facts: WizardGateFacts): WizardGateContext {
  const hub: 'mcp' | 'lsp' = family === 'lsp' ? 'lsp' : 'mcp'
  return {
    mode: facts.agent,
    connection: facts.connection,
    streaming: facts.phase !== 'idle',
    batchActive: facts.lotActive,
    togglesLocked: (hub === 'lsp' ? facts.lspLocked : facts.mcpLocked) === true,
    modeSwitchesHubOff: !!facts.agent && facts.agent[`${hub}Enable`] === false,
    poolRefused: facts.poolRefusal,
  }
}

/** One panel's entry point: its one verdict, and the click that opens the dialog on
 * that family and nothing else. */
export function useWizardEntry(family: WizardFamily): WizardSlot & { onOpen: () => void } {
  const agents = useQuery(agentsQuery())
  const current = useAgentsStore((state) => state.current)
  const connection = useWizardStore((state) => state.connection)
  const phase = useChatStore((state) => state.phase)
  const lotActive = useChatStore((state) => state.lotActive)
  const mcpLocked = useHubStore((state) => state.mcp.locked)
  const lspLocked = useHubStore((state) => state.lsp.locked)
  const poolRefusal = useWorkspaceStore((state) => state.poolRefusal)

  const slot = setMeUpSlotFor(
    wizardGateContext(family, {
      agent: agentInPlay(agents, current),
      connection,
      phase,
      lotActive,
      mcpLocked,
      lspLocked,
      poolRefusal,
    }),
  )

  return {
    ...slot,
    // The agent the dialog resolves its connection from is pinned at open, so a
    // mid-dialog switch cannot split the walk.
    onOpen: () => void useWizardStore.getState().openDialog(family, current),
  }
}
