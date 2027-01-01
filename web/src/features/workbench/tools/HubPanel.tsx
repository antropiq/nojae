// One tool hub's panel: its title, the wizard's entry point, the restart, and one
// conversation-scoped switch per row the workspace activated — the app's own tools
// and the user's connectors drawn the same way.
//
// The panel is **always on screen**: it is half of the Chat left column's fixed
// width, and the reasoning timeline above it is measured against that width. What
// comes and goes is its switch list — with nothing switched on for this
// conversation the panel shows its own empty line instead of leaving a gap in the
// dock. A hub with nothing to switch is a panel that says so, never one that
// disappears. And while the read that lists the rows is still out, the panel
// spins instead of saying so: "nothing is switched on" is a verdict about the
// workspace, and an unanswered read holds none.
//
// Three rules the component renders rather than re-derives:
//
//   * the toggles freeze with the first accepted send (`locked`, the hub slice's
//     flag) and are shut while an inference runs — the allowlist a turn carries is
//     decided before that turn runs;
//   * the selected agent can switch the whole hub off. The panel then renders
//     **disabled with a reason** rather than disappearing — the toggles stay real
//     (Settings owns them) and a hidden control that reappears on an agent change
//     reads as a bug;
//   * restarting reconnects every entry — the app's own from the code definition,
//     the declared ones from the declaration file — so a hub thread blocked in a
//     chat tool call would be killed mid-call: the button is only usable on an idle
//     conversation, and stays busy until the awaited server-side restart comes back.
//
// The wizard's entry point answers to none of those: preparing an entry touches
// no hub and no conversation, so it stays live while a reply streams, while a lot
// runs, while the toggles are locked and while the agent switches this hub off.

import { Box, CircularProgress, IconButton, Switch, Typography } from '@mui/material'
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'

import { useTranslation } from '../../../shared/i18n'
import type { HubEntry, HubKind } from '../../../store/hubs'

/** The dot's role: running, a hub that failed to start, or neither. */
function dotRole(status: string): 'success' | 'warning' | 'neutral' {
  if (status === 'running') return 'success'
  if (status === 'error') return 'warning'
  return 'neutral'
}

const DOT_TONE = {
  success: 'success.main',
  warning: 'warning.main',
  neutral: 'action.disabled',
} as const

export interface HubPanelProps {
  kind: HubKind
  entries: readonly HubEntry[]
  enabled: Record<string, boolean>
  /** The route's refusal sentence for this workspace, verbatim. */
  error: string | null
  /** The hub read answered, so the rows below are this workspace's answer. */
  loaded: boolean
  locked: boolean
  restarting: boolean
  /** The selected agent switches this hub off. False when the list never loaded. */
  gatedByAgent: boolean
  /** An inference owns the conversation: the switches and the restart are inert. */
  busy: boolean
  /** A batch lot owns it, which is a different sentence on the restart. */
  batchActive: boolean
  /** The agent in play, named by the gate's sentence. */
  agentLabel: string
  /** The panel's one sentence when there is nothing switched on to show. */
  emptyLine: string
  /** The wizard's entry point: its one verdict, and the click that opens it. */
  setup: { label: string; disabled: boolean; onOpen: () => void }
  onToggle: (id: string, on: boolean) => void
  onRestart: () => void
}

export function HubPanel({
  kind,
  entries,
  enabled,
  error,
  loaded,
  locked,
  restarting,
  gatedByAgent,
  busy,
  batchActive,
  agentLabel,
  emptyLine,
  setup,
  onToggle,
  onRestart,
}: HubPanelProps) {
  const { t } = useTranslation()
  const switchesDisabled = locked || gatedByAgent || busy
  const canRestart = !busy && !restarting
  const hub = kind.toUpperCase()
  // Still waiting on this hub's snapshot: the rows are not there yet, so the panel
  // that said "nothing is switched on" would be lying about a workspace that has
  // them. A locked conversation is not waiting — its frozen set is all it gets.
  const waiting = !loaded && !locked && !error

  // Why this row answers nothing, in the order the user can act on it: the agent
  // first (switching agent is one click away), then the lot, then the frozen
  // toggles, then the entry's own status.
  function rowTitle(entry: HubEntry): string {
    if (gatedByAgent) {
      return t('workbench.toolsDock.rowTitle.gatedByAgent', {
        subject: t(`workbench.toolsDock.panelAria.${kind}Subject`),
        agent: agentLabel,
      })
    }
    if (batchActive) return t('workbench.toolsDock.rowTitle.batchActive')
    // A reply in flight freezes the switches too: the allowlist a turn carries is
    // decided before that turn runs.
    if (locked || busy) return t('workbench.toolsDock.rowTitle.locked')
    if (entry.status !== 'running')
      return t(`workbench.toolsDock.status.${kind}`, { status: entry.status })
    return t('workbench.toolsDock.rowTitle.use', { label: entry.label })
  }

  return (
    <Box
      component="aside"
      data-testid={`${kind}-panel`}
      aria-label={t(`workbench.toolsDock.panelAria.${kind}`)}
      sx={{
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.25,
        p: 0.75,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
        {/* The head stays one line whatever the hub holds, so the panel's width,
            height and layout are untouched by what comes and goes below it. */}
        <Typography variant="overline" data-testid={`${kind}-panel-title`} noWrap sx={{ flex: 1 }}>
          {t(`workbench.toolsDock.title.${kind}`)}
        </Typography>
        {/* The wizard's entry point, left of the restart and in the restart's own
            box, opening this panel's family and nothing else. */}
        <IconButton
          data-testid={`${kind}-setup`}
          size="small"
          disabled={setup.disabled}
          aria-label={setup.label}
          title={setup.label}
          onClick={setup.onOpen}
        >
          <SettingsOutlinedIcon fontSize="inherit" />
        </IconButton>
        <IconButton
          data-testid={`${kind}-restart`}
          size="small"
          disabled={!canRestart}
          aria-label={t(
            restarting
              ? 'workbench.toolsDock.restartTitle.ariaRestarting'
              : 'workbench.toolsDock.restartTitle.ariaRestart',
            { hub },
          )}
          title={
            batchActive
              ? t('workbench.toolsDock.restartTitle.batchActive')
              : t(
                  `workbench.toolsDock.restartTitle.${restarting ? 'restarting' : 'restart'}${hub === 'MCP' ? 'Mcp' : 'Lsp'}`,
                )
          }
          onClick={onRestart}
        >
          <RefreshOutlinedIcon fontSize="inherit" />
        </IconButton>
      </Box>

      {/* The route's refusal, verbatim: a panel that asked must not look merely
          empty. */}
      {error ? (
        <Typography
          data-testid={`${kind}-panel-error`}
          component="p"
          variant="body2"
          role="alert"
          sx={{ color: 'error.main', overflowWrap: 'break-word' }}
        >
          {error}
        </Typography>
      ) : null}

      {/* The read has not answered yet: a spinner in the space the rows will take,
          never the empty line — this workspace may well have tools, the panel has
          simply not been told about them. */}
      {waiting ? (
        <Box
          data-testid={`${kind}-panel-loading`}
          role="status"
          sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minHeight: 24 }}
        >
          <CircularProgress size={14} sx={{ flex: 'none' }} />
          <Typography variant="body2" noWrap sx={{ color: 'text.secondary', minWidth: 0 }}>
            {t('workbench.toolsDock.loadingLabel', { hub })}
          </Typography>
        </Box>
      ) : null}

      {/* The empty line, and only it: a read that refused this workspace, and one
          that has not answered yet, are both sentences about the folder — neither
          sits beside a line that says nothing is switched on. */}
      {!error && !waiting && entries.length === 0 ? (
        <Typography
          data-testid={`${kind}-panel-empty`}
          component="p"
          variant="body2"
          sx={{ color: 'text.secondary', overflowWrap: 'break-word' }}
        >
          {emptyLine}
        </Typography>
      ) : null}

      {entries.map((entry) => (
        <Box
          key={entry.id}
          data-testid={`${kind}-row-${entry.id}`}
          title={rowTitle(entry)}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.5,
            minHeight: 24,
            opacity: gatedByAgent || entry.status !== 'running' ? 0.55 : 1,
          }}
        >
          <Switch
            // The testid and the name both go on the input: that is the element
            // carrying `role="switch"`, and a name on the wrapper's role-less span
            // would leave the switch unnamed.
            slotProps={{
              input: {
                'data-testid': `${kind}-switch-${entry.id}`,
                'aria-label': t('workbench.toolsDock.switchLabel', { hub, label: entry.label }),
              },
            }}
            size="small"
            checked={enabled[entry.id] === true}
            disabled={switchesDisabled}
            onChange={(event) => onToggle(entry.id, event.target.checked)}
          />
          {/* Status dot: green when the entry serves its tools, amber on a
              startup/configuration error, neutral otherwise (stopped, disabled,
              still starting, or a lazy server not yet spawned). */}
          <Box
            data-testid={`${kind}-status-${entry.id}`}
            title={t('workbench.toolsDock.dotTitle', { status: entry.status })}
            sx={{
              flex: 'none',
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: DOT_TONE[dotRole(entry.status)],
            }}
          />
          <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
            {entry.label}
          </Typography>
        </Box>
      ))}
    </Box>
  )
}
