// One pill for the app: is anything running, and what is it doing?
//
// The busy half is answered through `phaseInFlight` — the app's only copy of the
// in-flight phase list — and never by restating that list here. The bar, the tab
// glyph and the end-of-session chime must not disagree about whether a reply is
// still running, or the app goes quiet mid-turn while the composer stays locked.
//
// A running batch reads `Batch` **ahead of** the chat branch: the lot owns the
// conversation across the gap between two task turns, where the phase is back to
// 'idle' and a task is still owed. Once the lot is over, its own outcome keeps the
// pill for a couple of seconds — long enough to see which of Stop / finish / fail
// happened — then the chat state takes over again. That hold is transient, so it
// lives here rather than in the batch store: the lot's `status` stays on screen
// (the progress bar reads it), but the pill must not stay coloured.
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
//   * it stays **lit**: the turn is still in flight, so the tone is the one the
//     bar uses for "a reply is running" — an idle-looking pill during a wait would
//     tell the user the app had given up.
//
// The tables are partial on purpose: a phase that joins the union later reads as
// busy through the fallbacks rather than as blank.

import { useEffect, useState } from 'react'
import { Box, Typography } from '@mui/material'

import { phaseInFlight, type ChatPhase } from '../../shared/domain/inference-state'
import type { BarBatchState, BarBatchStatus, BarChatState } from './bar-state'

/** How long the pill keeps a lot's outcome after the lot ends. */
export const BATCH_PILL_HOLD_MS = 2000

const PILL_LABEL: Partial<Record<ChatPhase, string>> = {
  waiting: 'thinking',
  reasoning: 'reasoning...',
  tool_call: 'tool call',
  tool_result: 'tool result',
  answering: 'answering',
  reconnecting: 'Reconnecting',
}

// Colour by role only: `primary` is the running indicator, `info` the
// endpoint-wait line, `success` / `error` a lot's outcome. A stopped lot is a
// fact, not a fault, so it stays neutral.
const PILL_TONE: Partial<Record<ChatPhase, Tone>> = {
  waiting: 'primary',
  reasoning: 'primary',
  tool_call: 'primary',
  tool_result: 'primary',
  answering: 'primary',
  reconnecting: 'info',
}

const OUTCOME_LABEL: Partial<Record<BarBatchStatus, string>> = {
  stopped: 'batch stopped',
  failed: 'batch failed',
  finished: 'batch finished',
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

export function BusyPill({ chat, batch }: { chat: BarChatState; batch: BarBatchState }) {
  const outcome = lotOutcome(batch)

  // Keyed by the outcome: a lot that ends mounts a fresh holder, which starts its
  // own hold, and the next lot (which passes back through `running`) remounts it.
  // So the hold needs no state written from an effect body.
  return <Pill key={outcome ?? 'none'} chat={chat} batch={batch} outcome={outcome} />
}

function Pill({
  chat,
  batch,
  outcome,
}: {
  chat: BarChatState
  batch: BarBatchState
  outcome: BarBatchStatus | null
}) {
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    if (!outcome) return
    const timer = setTimeout(() => setExpired(true), BATCH_PILL_HOLD_MS)
    return () => clearTimeout(timer)
  }, [outcome])

  const held = outcome !== null && !expired
  const busy = phaseInFlight(chat.phase)

  const label = batch.active
    ? 'Batch'
    : held
      ? (OUTCOME_LABEL[outcome] ?? 'batch')
      : busy
        ? (PILL_LABEL[chat.phase] ?? 'thinking')
        : 'idle'

  const tone: Tone = batch.active
    ? 'primary'
    : held
      ? (OUTCOME_TONE[outcome] ?? 'neutral')
      : busy
        ? (PILL_TONE[chat.phase] ?? 'primary')
        : 'neutral'

  return (
    <Box
      data-testid="appbar-status-pill"
      role="status"
      // A `status` region takes no name from its content, so the state it shows is
      // spelled as its name — that is what a spec asserts, and the dot is
      // decoration.
      aria-label={label}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        px: 1,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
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
        variant="body2"
        // The state changes several times a turn and the words are not one length:
        // the room is held at the widest of them so the controls beside the badge
        // do not walk across the bar.
        sx={{ minWidth: '10ch' }}
      >
        {label}
      </Typography>
    </Box>
  )
}
