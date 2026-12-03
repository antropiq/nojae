// The elapsed clock: the whole app has one session at a time (a WorkBench reply
// or a batch turn), so this single readout follows whichever one is live — and
// keeps ticking while the user watches the Editor, which is what makes a
// background session readable at all. Between two replies it holds the total the
// conversation has spent, because asking again continues the same session; only
// Restart puts it back to 00:00:00.
//
// **The total excludes the seconds a turn spent waiting on a refused endpoint** —
// a 40-minute provider outage is not a 40-minute session. The turn's own span is
// still the derivation's answer (`turnSpanText`), but it is not drawn here: the
// caption under the digits made the actions row taller than the bar.
//
// The digits are never blanked when an answer lands, and `running` only ever
// moves the emphasis and the label.

import { useEffect, useState } from 'react'
import { Box, Tooltip, Typography } from '@mui/material'

import {
  clockLabel,
  clockTitle,
  formatElapsed,
  sessionElapsedMs,
  sessionRunning,
} from '../../../shared/domain/session-stats'
import { useSessionActivity } from './session-reads'

/**
 * Ticked on its own interval rather than on stream frames, so the digits keep
 * advancing during a long tool call or a stalled first token as well.
 */
export const CLOCK_TICK_MS = 250

export function SessionClock() {
  // The turn, not the transcript: a streamed token changes neither figure, and
  // the digits move on the tick.
  const turn = useSessionActivity()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const running = sessionRunning(turn)
  const digits = formatElapsed(sessionElapsedMs(turn, now))

  return (
    <Tooltip title={clockTitle(running)}>
      {/* One row: the digits alone, on the single line the actions row is sized
          for. `min-width` is the width of `00:00:00` in tabular digits, so the
          row never shifts as the clock passes a minute or an hour. */}
      <Box
        component="span"
        data-testid="session-clock"
        role="timer"
        aria-label={clockLabel(running)}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '8ch',
          px: 1,
          py: 0.25,
          border: '1px solid',
          borderColor: running ? 'primary.main' : 'divider',
          borderRadius: 999,
          color: running ? 'primary.main' : 'text.secondary',
          fontFamily: 'mono.fontFamily',
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
        }}
      >
        <Typography component="span" variant="body2">
          {digits}
        </Typography>
      </Box>
    </Tooltip>
  )
}
