// The batch meter: the progress the lot keeps **on screen** while it runs, and
// afterwards on a Stop or a failed turn. The app bar's pill is transient (it holds
// the outcome for a moment and goes back to the chat state); this bar's status is
// not — the per-turn record is what the user is owed, and it stays readable until
// the conversation is restarted. A lot that simply finished keeps no meter.
//
// The bar reads the lot's own numbers and decides nothing: `index` is the highest
// task number whose turn ran to its end (so a gap in the numbering still fills it
// honestly), and `current` is the task whose turn is streaming, so it reads 1/3
// while the first turn is in flight.
//
// What each turn outcome means: the turn's ending is only half the story, because
// the loop also checks whether the task file left the lot folder (`moved`) — the
// completion signal a relaunch runs on. Batch mode reads no task body, so
// `moved: true` means "no longer listed in the lot", never "the work was good".

import { Box, LinearProgress, Stack, Tooltip, Typography } from '@mui/material'

import { i18n } from '../../../shared/i18n'
import { queryKeys } from '../../../shared/api/keys'
import type { AgentsPayload } from '../../../shared/api/schema/agents'
import { queryClient } from '../../../app/query-client'

import { useBatchStore, type TurnRecord } from '../../../store/batch'

// Catalogue keys: one per turn outcome, for the progress tooltip.
const OUTCOME_LABEL: Record<string, string> = {
  done: 'workbench.batch.outcomes.done',
  truncated: 'workbench.batch.outcomes.truncated',
  capped: 'workbench.batch.outcomes.capped',
  'context-overflow': 'workbench.batch.outcomes.contextOverflow',
  stopped: 'workbench.batch.outcomes.stopped',
  'not-started': 'workbench.batch.outcomes.notStarted',
  error: 'workbench.batch.outcomes.error',
  'signed-out': 'workbench.batch.outcomes.signedOut',
}

// One entry per turn, so a relaunched task reads as several lines with the same
// task number: the retry count is what the user is owed.
function noteFor(record: TurnRecord): string {
  const label = i18n.t(OUTCOME_LABEL[record.outcome] ?? record.outcome)
  const suffix = record.attempt > 0 ? ` ${i18n.t('workbench.batch.retrySuffix', { attempt: record.attempt })}` : ''
  const moved = record.moved === false ? i18n.t('workbench.batch.stillInLot') : ''
  return `${i18n.t('workbench.batch.taskNote', { number: record.number })} ${label}${suffix}${moved}`
}

function titleFor(total: number, status: string, outcomes: readonly TurnRecord[]): string {
  const notes = outcomes.map(noteFor)
  if (status === 'failed') {
    notes.push(i18n.t('workbench.batch.tooltipAborted'))
  }
  if (status === 'stopped') {
    notes.push(
      outcomes.some((record) => record.outcome === 'signed-out')
        ? i18n.t('workbench.batch.tooltipStoppedSignedOut')
        : i18n.t('workbench.batch.tooltipStoppedByYou'),
    )
  }
  const head = i18n.t('workbench.batch.tooltipHead', { total })
  return [head, ...notes].join(' · ')
}

export function BatchProgressBar() {
  const active = useBatchStore((state) => state.active)
  const status = useBatchStore((state) => state.status)
  const prefix = useBatchStore((state) => state.prefix)
  const dir = useBatchStore((state) => state.dir)
  const total = useBatchStore((state) => state.total)
  const index = useBatchStore((state) => state.index)
  const current = useBatchStore((state) => state.current)
  const outcomes = useBatchStore((state) => state.outcomes)
  const pinnedAgent = useBatchStore((state) => state.pinnedAgent)
  const agentNote = useBatchStore((state) => state.agentNote)

  // One lot, one agent: the one the composer showed at launch. A lot whose agent
  // could not be resolved never launched, so a running one always has one to name
  // — and the list's own label for that id, so the dropdown and this line cannot
  // call the same agent by two names. That list is the installation-scoped read the
  // shell issued at boot, so this reads the same cache entry and fetches nothing.
  const agents = queryClient.getQueryData<AgentsPayload>(queryKeys.agents())

  // Running, plus afterwards only on Stop or a failed turn: that outcome stays
  // worth reading, and a Restart (which resets the status) is the way back.
  const visible = active || status === 'stopped' || status === 'failed'
  if (!visible) return null

  // The highest completed task number, so a gap in the numbering still fills the bar.
  const value = Math.min(index, total)
  // The task being worked on, so it reads 1/3 while the first turn streams. With
  // no turn in flight it falls back to that completed count.
  const shown = current ? current.number : Math.min(index, total)

  const label = agents?.agents.find((row) => row.id === pinnedAgent)?.label ?? pinnedAgent
  const agentLine = agentNote ?? (label ? i18n.t('workbench.batch.agentLine', { label }) : null)

  const title = titleFor(total, status, outcomes)
  const taskSuffix = current ? `: ${current.name}` : ''
  const ariaLabel = i18n.t('workbench.batch.progressAria', { prefix, shown, total, suffix: taskSuffix })

  return (
    <Box
      component="section"
      data-testid="batch-progress"
      aria-label={i18n.t('workbench.batch.progress')}
      sx={{ pb: 1 }}
    >
      <Stack spacing={0.25}>
        <Typography variant="body2" color="text.secondary">
          {`${prefix} · ${dir}`}
        </Typography>
        {agentLine ? (
          <Typography
            data-testid="batch-progress-agent"
            component="p"
            variant="body2"
            role="status"
            color="text.secondary"
          >
            {agentLine}
          </Typography>
        ) : null}
        <Tooltip title={title}>
          <Box
            data-testid="batch-progress-bar"
            role="meter"
            aria-label={ariaLabel}
            aria-valuenow={value}
            aria-valuemax={total}
          >
            <LinearProgress variant="determinate" value={total > 0 ? (value / total) * 100 : 0} />
          </Box>
        </Tooltip>
        <Typography
          data-testid="batch-progress-counter"
          component="p"
          variant="body2"
          title={title}
          sx={{ fontFamily: 'mono.fontFamily', color: 'text.secondary' }}
        >
          {i18n.t('workbench.batch.counter', { shown, total })}
        </Typography>
      </Stack>
    </Box>
  )
}
