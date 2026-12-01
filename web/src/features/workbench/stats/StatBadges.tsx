// The two session counters — generation speed and context-window occupancy.
//
// They read whichever session is live and **hold their figures once it ends**,
// because the conversation they measured is still on screen; only Restart clears
// them. The occupancy figure is compared against the endpoint's context window,
// which `/api/config` answers **per model**, so the cap is read off the model of
// the agent in play — never off the catalogue's first entry.
//
// The last turn's own span (`turnSpanText`) is the third figure these meters
// answer with, and it is deliberately not drawn here or under the clock: the
// caption made the bar's actions row taller than the bar. The pair is still the
// derivation's answer, and the clock's tooltip says which of the two readings
// excludes the endpoint wait.

import { Box, Stack, Tooltip, Typography } from '@mui/material'

import { useSessionMeters } from './session-reads'
import { METER_TONE } from './meter-tone'

export function StatBadges() {
  const meters = useSessionMeters()

  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
      <MeterBadge
        testId="session-rate"
        text={meters.rateText}
        title={meters.rateTitle}
        tone={METER_TONE[meters.rateBand]}
        width={110}
      />
      <MeterBadge
        testId="session-context"
        text={meters.context.text}
        title={meters.context.title}
        tone={METER_TONE[meters.context.band]}
        width={140}
      />
    </Stack>
  )
}

/** One counter: the figure, its tone, and the sentence that explains it. */
function MeterBadge({
  testId,
  text,
  title,
  tone,
  width,
}: {
  testId: string
  text: string
  title: string
  tone: string
  width: number
}) {
  return (
    <Tooltip title={title}>
      <Box
        component="span"
        data-testid={testId}
        role="status"
        // A `status` region takes no name from its content, so the figure it shows
        // is spelled as its name — that is what a spec asserts.
        aria-label={text}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          px: 1,
          py: 0.25,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 999,
          color: tone,
          whiteSpace: 'nowrap',
          width: width,
        }}
      >
        <Typography component="span" variant="body2">
          {text}
        </Typography>
      </Box>
    </Tooltip>
  )
}
