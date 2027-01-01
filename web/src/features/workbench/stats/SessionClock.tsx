// The elapsed clock of the status bar: the whole app has one session at a time
// (a WorkBench reply or a batch turn), so this single readout follows whichever
// one is live. Between two replies it holds the total the conversation has spent,
// because asking again continues the same session; only Restart puts it back to
// 00:00:00.
//
// **The total excludes the seconds a turn spent waiting on a refused endpoint** —
// a 40-minute provider outage is not a 40-minute session. The turn's own span is
// still the derivation's answer (`turnSpanText`), but it is not drawn here.
//
// The digits are never blanked when an answer lands, and `running` only ever
// moves the emphasis.

import { useEffect, useState } from 'react'
import { Box, Tooltip, Typography } from '@mui/material'

import ScheduleIcon from '@mui/icons-material/Schedule'

import { useTranslation } from '../../../shared/i18n'
import {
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
  const { t } = useTranslation()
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
    <Tooltip
      title={t(
        running ? 'workbench.status.clock.titleRunning' : 'workbench.status.clock.titleIdle',
      )}
    >
      {/* One figure: the digits alone, no chrome. The mark is decoration and the
          `min-width` is the width of `00:00:00` in tabular digits, so the strip
          never shifts as the clock passes a minute or an hour. */}
      <Box
        component="span"
        data-testid="session-clock"
        role="timer"
        aria-label={t(
          running ? 'workbench.status.clock.labelRunning' : 'workbench.status.clock.labelIdle',
        )}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          color: running ? 'primary.main' : 'text.secondary',
          whiteSpace: 'nowrap',
        }}
      >
        <ScheduleIcon sx={{ fontSize: 14, opacity: 0.7 }} aria-hidden="true" />
        <Typography
          component="span"
          variant="caption"
          sx={{
            minWidth: '8ch',
            fontFamily: 'mono.fontFamily',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {digits}
        </Typography>
      </Box>
    </Tooltip>
  )
}
