// The agent a turn runs as, the pencil that edits the agent list, and the magic
// stick that rewrites the draft — three controls in one row, and only the select
// waits for the list to load, since a control that cannot be used is worse than no
// control. The select is inert while a lot runs — the lot pinned its agent at launch,
// so the dropdown can neither change it mid-lot nor pretend it owns it — and nothing
// else disables it: a thread that has turned can move to any agent, including the
// app-owned one.
//
// The magic stick sits **immediately after the pencil**, and it arrives already built
// by the composer: the gates it answers to are the composer's, so this column draws
// it and decides nothing about it. The warning sits **immediately beside the pencil**:
// the row already exists, so the warning adds a glyph and no layout. Its sentence, the
// icon's accessible name and the Send button's disabled reason are one string
// (`noModelWarning()`), so a user cannot read two explanations of the same state.
//
// Naming: neither the pencil's name nor the warning's may contain the select's
// accessible name ("Agent mode"), or the two controls in this column would answer
// the same query. The pencil is *not* gated on the list having loaded — a store
// whose list could not be read is exactly the one worth opening.

import type { ReactNode } from 'react'

import { Box, IconButton, NativeSelect, Stack, Typography } from '@mui/material'
import EditOutlinedIcon from '@mui/icons-material/EditOutlined'
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined'

import { useTranslation } from '../../../shared/i18n'
import type { AgentRow } from '../../../shared/api/schema/agents'
import type { ConfigModel } from '../../../shared/api/schema/config'
import {
  agentCanRun,
  modeHint,
  modeSelectDisabled,
  modeSelectTitle,
  noModelWarning,
} from '../../../shared/domain/agent-rules'

export interface AgentSelectProps {
  /** The rows `GET /api/agents` answered, in dropdown order. Empty until it has. */
  agents: readonly AgentRow[]
  /** The agent this tab answers as, or null while the list has not resolved one. */
  current: string | null
  /** The install's model catalogue, for the select's three-line title. */
  models?: readonly ConfigModel[]
  batchActive: boolean
  /** A reply is streaming: the pencil is inert then, never the dropdown. */
  streaming: boolean
  /** The one quiet line this control can carry (a loaded session's substitution). */
  notice: string | null
  /** What the store's read noticed about rows it could not use. */
  findings: string | null
  onSelect: (id: string) => void
  onEditAgents: () => void
  /** The magic stick, built by the composer that owns its gates. */
  magicStick?: ReactNode
}

export function AgentSelect({
  agents,
  current,
  models = [],
  batchActive,
  streaming,
  notice,
  findings,
  onSelect,
  onEditAgents,
  magicStick,
}: AgentSelectProps) {
  const { t } = useTranslation()
  const selected = agents.find((agent) => agent.id === current) ?? null
  const quietLine = notice ?? findings

  return (
    <Box sx={{ minWidth: 0 }}>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
        {agents.length > 0 ? (
          <NativeSelect
            size="small"
            value={current ?? ''}
            disabled={modeSelectDisabled(batchActive)}
            // The title belongs on the `select` itself: a spec reads the hover of
            // the control the user is pointing at, not of the Material wrapper.
            inputProps={{
              'aria-label': t('workbench.composer.modeSelectAria'),
              title: modeSelectTitle({ row: selected, models, batchActive }),
            }}
            onChange={(event) => onSelect(event.target.value)}
          >
            {agents.map((agent) => (
              // A dropdown row is too narrow for the select's three-line title, so
              // the option keeps the short hint sentence.
              <option key={agent.id} value={agent.id} title={modeHint(agent)}>
                {agent.label}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <IconButton
          data-testid="composer-agent-edit"
          size="small"
          // Inert while a reply streams (a card opened into a turn would show a
          // selection that turn no longer runs under) and while a lot runs (its
          // agent is pinned at launch). Deliberately *not* gated on the list
          // having loaded.
          disabled={batchActive || streaming}
          aria-label={t('workbench.composer.editModes')}
          title={
            batchActive || streaming
              ? t('workbench.composer.editModesLocked')
              : t('workbench.composer.editModes')
          }
          onClick={onEditAgents}
        >
          <EditOutlinedIcon fontSize="small" />
        </IconButton>
        {magicStick}
        {/* The selected agent has no model, so no turn can run. The fix is either
            assigning a model in the card the pencil opens, or picking an agent that
            has one — and only the row's own `modelId` is read. */}
        {selected && !agentCanRun(selected) ? (
          <Box
            data-testid="composer-agent-warning"
            component="span"
            role="img"
            aria-label={noModelWarning()}
            title={noModelWarning()}
            sx={{ color: 'warning.main', display: 'flex' }}
          >
            <WarningAmberOutlinedIcon fontSize="small" />
          </Box>
        ) : null}
      </Stack>
      {/* The two quiet lines this control can carry, never a modal and never a
          banner: a session asked for an agent this installation does not have (its
          substitution is said out loud, not chosen silently), or the store's read
          has findings the server could not use. It renders with or without the
          select. */}
      {quietLine ? (
        <Typography component="p" variant="body2" role="status" sx={{ color: 'text.secondary' }}>
          {quietLine}
        </Typography>
      ) : null}
    </Box>
  )
}
