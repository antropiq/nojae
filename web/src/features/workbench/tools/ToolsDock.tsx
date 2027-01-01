// The tools dock: the bottom of the Chat left column — the conversation-scoped
// MCP panel beside the LSP panel, plus the control that folds them away so the
// reasoning timeline above gets the whole column.
//
// The fold belongs to the view, not to this component: folding changes how much
// height the column's splitter gives the timeline, so the flag is the session
// store's and the write goes through `foldDock`, whose guard holds for every
// writer. The fold is inert while a reply streams: it changes the height of the
// box the reasoning timeline paints into, and that box is measured once per
// inference and then frozen, so a fold mid-reply would leave the stream flowing
// in the window computed before it. The control stays visible while locked — a
// button that vanished and returned would read as a bug.
//
// The dock always has its body: each panel says what is missing, so an
// unconfigured workspace still gets the same column and the same dock height.
//
// Folded, the strip still answers which hubs are switched on for this
// conversation — counts, because the folded strip is a single line.
//
// Each panel's wizard entry point is `useWizardEntry`'s verdict, read for that
// family: the panel passes nothing and decides nothing. Deliberately **not** the
// restart's rules — preparing an entry touches no hub and no conversation, so it
// stays live while a reply streams, while a lot runs, while the toggles are locked
// and while the agent switches this hub off.

import { useEffect } from 'react'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import ExpandLessOutlinedIcon from '@mui/icons-material/ExpandLessOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'
import { useQuery } from '@tanstack/react-query'

import { agentsQuery } from '../../../shared/api/queries'
import { useTranslation } from '../../../shared/i18n'
import { hubsSummary } from '../../../shared/domain/chat-hubs'
import { useWizardEntry } from '../../../shared/hooks/use-wizard-entry'
import { agentInPlay, useAgentsStore } from '../../../store/agents'
import { useChatStore } from '../../../store/chat'
import { useHubStore } from '../../../store/hubs'
import { foldDock, useSessionStore } from '../../../store/session'
import { useWorkspaceStore } from '../../../store/workspace'
import { LspPanel } from './LspPanel'
import { McpPanel } from './McpPanel'

/** One panel's width; the dock stacks the two side by side. */
export const TOOL_PANEL_WIDTH = 248

/**
 * The box one panel sits in.
 *
 * A grid with one `minmax(0,1fr)` column, so the panel fills the box on **both**
 * axes. As a plain block it was only as tall as its own list, and the two panels
 * then differed in height whenever the two declaration files held different
 * numbers of rows — the column's width, which the dock's rule fixes, is what the
 * reasoning timeline above is measured against.
 */
function PanelSlot({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        flex: `1 1 ${TOOL_PANEL_WIDTH}px`,
        minWidth: 0,
      }}
    >
      {children}
    </Box>
  )
}

export function ToolsDock() {
  const { t } = useTranslation()
  const collapsed = useSessionStore((state) => state.dockCollapsed)
  const mcp = useHubStore((state) => state.mcp)
  const lsp = useHubStore((state) => state.lsp)
  const setToggle = useHubStore((state) => state.setToggle)
  const restart = useHubStore((state) => state.restart)
  const busy = useChatStore((state) => state.busy())
  const lotActive = useChatStore((state) => state.lotActive)
  const workspace = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)

  // The conversation's snapshot of this folder's declared tools. The read is the
  // store's and it names the folder in its query key, so a move gives it a new key
  // and the panels re-snapshot **from the new folder** — the previous folder's rows
  // are gone, not appended to. A locked (already-started) conversation keeps its
  // frozen list: `load` is a no-op then.
  //
  // It waits for the boot read, like every workspace-scoped read: issued early, it
  // would name no folder and answer about the server's own.
  useEffect(() => {
    if (!booted) return
    void useHubStore.getState().loadAll()
  }, [booted, workspace])

  // The agent in play can switch a whole hub off. The list is the installation's,
  // read from the cache entry the shell issued at boot.
  const agents = useQuery(agentsQuery())
  const current = useAgentsStore((state) => state.current)
  const agent = agentInPlay(agents, current)

  // The two entry points, one per family. The hook reads the gate's own state from
  // the stores that own it, so the panels receive a verdict rather than the facts
  // a verdict is computed from.
  const mcpEntry = useWizardEntry('mcp')
  const lspEntry = useWizardEntry('lsp')

  const expanded = !collapsed
  const summary = hubsSummary({ mcp, lsp }, (key, values) => t(key, values))
  // One reason sentence the fold control gives, whichever state it answers with.
  const foldTitle = busy
    ? t('workbench.toolsDock.lockedTitle')
    : expanded
      ? t('workbench.toolsDock.hideTitle')
      : t('workbench.toolsDock.showTitle')

  return (
    // The pane that holds the dock — the section, its label and the height its
    // splitter drags — is the view's; this is its body.
    <Box
      data-testid="workbench-tools-dock-body"
      sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, minHeight: 0 }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <Typography variant="overline" data-testid="workbench-dock-title" noWrap>
          {t('workbench.toolsDock.dockTitle')}
        </Typography>
        {/* Folded, the counts say which hubs are switched on. An empty summary
            would be announced as a change that says nothing, so it renders only
            when there is something to count. */}
        {!expanded && summary ? (
          <Typography
            data-testid="workbench-dock-summary"
            component="span"
            variant="body2"
            role="status"
            title={t('workbench.toolsDock.summaryTitle')}
            sx={{ color: 'text.secondary', flex: 1, minWidth: 0 }}
          >
            {summary}
          </Typography>
        ) : null}
        <IconButton
          data-testid="workbench-dock-toggle"
          size="small"
          disabled={busy}
          aria-expanded={expanded}
          aria-controls={expanded ? 'workbench-tools-dock-panels' : undefined}
          aria-label={
            expanded ? t('workbench.toolsDock.hideLabel') : t('workbench.toolsDock.showLabel')
          }
          title={foldTitle}
          onClick={() => foldDock(expanded, busy)}
          sx={{ ml: 'auto' }}
        >
          {expanded ? (
            <ExpandLessOutlinedIcon fontSize="small" />
          ) : (
            <ExpandMoreOutlinedIcon fontSize="small" />
          )}
        </IconButton>
      </Box>

      {/* Both panels are always rendered while the dock is open: the column's
          width is theirs whatever the hub declaration files hold. */}
      {expanded ? (
        <Stack
          data-testid="workbench-tools-dock-panels"
          id="workbench-tools-dock-panels"
          direction="row"
          spacing={1}
          sx={{ alignItems: 'stretch', minWidth: 0 }}
        >
          <PanelSlot>
            <McpPanel
              hub={mcp}
              gatedByAgent={!!agent && agent.mcpEnable === false}
              agentLabel={agent?.label ?? t('workbench.toolsDock.thisAgent')}
              busy={busy}
              batchActive={lotActive}
              setup={mcpEntry}
              onToggle={(id, on) => setToggle('mcp', id, on)}
              onRestart={() => void restart('mcp')}
            />
          </PanelSlot>
          <PanelSlot>
            <LspPanel
              hub={lsp}
              gatedByAgent={!!agent && agent.lspEnable === false}
              agentLabel={agent?.label ?? t('workbench.toolsDock.thisAgent')}
              busy={busy}
              batchActive={lotActive}
              setup={lspEntry}
              onToggle={(id, on) => setToggle('lsp', id, on)}
              onRestart={() => void restart('lsp')}
            />
          </PanelSlot>
        </Stack>
      ) : null}
    </Box>
  )
}
