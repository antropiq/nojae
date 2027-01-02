// The state readout of the status bar: is anything running, and what is it doing?
//
// The busy half is answered through `phaseInFlight` — the app's only copy of the
// in-flight phase list — and never by restating that list here. The tab glyph and
// the end-of-session chime must not disagree about whether a reply is still
// running, or the app goes quiet mid-turn while the composer stays locked.
//
// A running batch reads `Batch` **ahead of** the chat branch: the lot owns the
// conversation across the gap between two task turns, where the phase is back to
// 'idle' and a task is still owed. Once the lot is over, its own outcome keeps the
// readout for a couple of seconds — long enough to see which of Stop / finish /
// fail happened — then the chat state takes over again. That hold is transient, so
// it lives here rather than in the batch store: the lot's `status` stays on screen
// (the progress bar reads it), but the readout must not stay coloured.
//
// What each phase says about itself, and which tone it wears:
//
//   * `thinking` is only the **opening** of a turn (`waiting`): once the model is
//     generating, the phase names what it generates — thinking in the reasoning
//     panel, a tool round, then the answer in the main panel. Reading a running
//     answer as `thinking` is the bug this table used to carry.
//   * `reconnecting` never borrows the `thinking` / `reasoning...` wording — one
//     phase means "the endpoint refused", the other "it is thinking", and the two
//     must not be confusable on screen. It gets its own short label; the
//     endpoint's own sentence belongs to the composer's detail line, not here.
//   * it stays **lit**: the turn is still in flight, so the tone is the running
//     indicator's — an idle-looking readout during a wait would tell the user the
//     app had given up.
//   * `awaiting_user` names the wait the user owns: reading it as a tool call would
//     blame a connector for a pause a person holds.
//
// The tables are partial on purpose: a phase that joins the union later reads as
// busy through the fallbacks rather than as blank.

import { useEffect, useState } from 'react'
import { Box, Typography } from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { phaseInFlight, type ChatPhase } from '../../../shared/domain/inference-state'
import type { BarBatchState, BarBatchStatus, BarChatState } from '../../../shared/domain/bar-state'
import { useBatchStore } from '../../../store/batch'

/** How long the readout keeps a lot's outcome after the lot ends. */
export const BATCH_OUTCOME_HOLD_MS = 2000

// Catalogue keys: the label a phase says about itself.
const LABEL: Partial<Record<ChatPhase, string>> = {
  waiting: 'workbench.status.state.phases.waiting',
  reasoning: 'workbench.status.state.phases.reasoning',
  tool_call: 'workbench.status.state.phases.tool_call',
  tool_result: 'workbench.status.state.phases.tool_result',
  answering: 'workbench.status.state.phases.answering',
  reconnecting: 'workbench.status.state.phases.reconnecting',
  awaiting_user: 'workbench.status.state.phases.awaiting_user',
}

// Colour by role only: `primary` is the running indicator, `info` the
// endpoint-wait line, `success` / `error` a lot's outcome. A stopped lot is a
// fact, not a fault, so it stays neutral — including a stop the sign-in caused.
const PHASE_TONE: Partial<Record<ChatPhase, Tone>> = {
  waiting: 'primary',
  reasoning: 'primary',
  tool_call: 'primary',
  tool_result: 'primary',
  answering: 'primary',
  reconnecting: 'info',
  awaiting_user: 'primary',
}

// Catalogue keys: the label a lot's outcome keeps on the readout.
const OUTCOME_LABEL: Partial<Record<BarBatchStatus, string>> = {
  stopped: 'workbench.status.state.outcomes.stopped',
  failed: 'workbench.status.state.outcomes.failed',
  finished: 'workbench.status.state.outcomes.finished',
}

const OUTCOME_TONE: Partial<Record<BarBatchStatus, Tone>> = {
  stopped: 'neutral',
  failed: 'error',
  finished: 'success',
}

type Tone = 'primary' | 'info' | 'success' | 'error' | 'neutral'

const TONE_COLOR: Record<Tone, string> = {
  primary: 'primary.main',
  info: 'info.main',
  success: 'success.main',
  error: 'error.main',
  neutral: 'text.secondary',
}

/** The outcome worth holding, or null while a lot runs or none has ended. */
function lotOutcome(batch: BarBatchState): BarBatchStatus | null {
  if (batch.active || batch.status === 'idle' || batch.status === 'running') return null
  return batch.status
}

/** A stop caused by the lost sign-in, not by the user. */
function signOutStop(): boolean {
  return useBatchStore.getState().outcomes.some((record) => record.outcome === 'signed-out')
}

export function StateReadout({ chat, batch }: { chat: BarChatState; batch: BarBatchState }) {
  const outcome = lotOutcome(batch)
  // The honest label for a stop the sign-in caused, not the user's Stop.
  const lostSignOut = outcome === 'stopped' && signOutStop()

  // Keyed by the outcome: a lot that ends mounts a fresh holder, which starts its
  // own hold, and the next lot (which passes back through `running`) remounts it.
  // So the hold needs no state written from an effect body.
  return (
    <Readout
      key={outcome ?? 'none'}
      chat={chat}
      batch={batch}
      outcome={outcome}
      lostSignOut={lostSignOut}
    />
  )
}

function Readout({
  chat,
  batch,
  outcome,
  lostSignOut,
}: {
  chat: BarChatState
  batch: BarBatchState
  outcome: BarBatchStatus | null
  lostSignOut: boolean
}) {
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    if (!outcome) return
    const timer = setTimeout(() => setExpired(true), BATCH_OUTCOME_HOLD_MS)
    return () => clearTimeout(timer)
  }, [outcome])

  const { t } = useTranslation()
  const held = outcome !== null && !expired
  const busy = phaseInFlight(chat.phase)

  const label = batch.active
    ? t('workbench.status.state.batch')
    : held
      ? lostSignOut
        ? t('workbench.status.state.batchSignOut')
        : t(OUTCOME_LABEL[outcome] ?? 'workbench.status.state.outcomes.fallback')
      : busy
        ? t(LABEL[chat.phase] ?? 'workbench.status.state.phases.waiting')
        : t('workbench.status.state.idle')

  const tone: Tone = batch.active
    ? 'primary'
    : held
      ? (OUTCOME_TONE[outcome] ?? 'neutral')
      : busy
        ? (PHASE_TONE[chat.phase] ?? 'primary')
        : 'neutral'

  return (
    <Box
      component="span"
      data-testid="workbench-state-readout"
      role="status"
      // A `status` region takes no name from its content, so the state it shows is
      // spelled as its name — that is what a spec asserts, and the dot is
      // decoration.
      aria-label={label}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        color: TONE_COLOR[tone],
      }}
    >
      <Box
        aria-hidden="true"
        component="span"
        sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: TONE_COLOR[tone] }}
      />
      <Typography
        component="span"
        variant="caption"
        sx={{
          // The state changes several times a turn and the words are not one
          // length: the room is held wide enough for the widest label (an
          // uppercase batch outcome, or `Reconnecting` at the widest lettering)
          // so the figures beside it do not walk across the strip. The room is
          // generous on purpose — a longer wording (French, for instance) must
          // not push the figures off their place.
          minWidth: '24ch',
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
        }}
      >
        {label}
      </Typography>
    </Box>
  )
}
