// The reusable horizontal meter: a fill grows from the left over a quiet track,
// and its colour is a **role** — the band the reading answers with, never a
// literal. `value`/`max` render an empty track (and a dash for the caption) when
// the max is unknown, because a meter with no cap cannot state a level.
//
// The warning bands are the same derivation the occupancy badge answers with, so
// no two meters can disagree about where the edge of a range is.

import { Box, Stack, Typography } from '@mui/material'

import { levelBand } from '../../../shared/domain/session-stats'
import { METER_TONE } from './meter-tone'

export interface GaugeBarProps {
  value: number
  /** The cap. 0 or absent means unknown: the track stays empty. */
  max: number
  /** The sentence the meter is asked with, and the one its tooltip states. */
  label: string
  /** The visible caption beside the track; defaults to the label. */
  caption?: string
  showValue?: boolean
}

export function GaugeBar({ value, max, label, caption, showValue = true }: GaugeBarProps) {
  const known = max > 0
  const percent = known ? Math.min(Math.max((value / max) * 100, 0), 100) : 0
  // The warning band is the same derivation the occupancy badge answers with, so
  // two meters cannot disagree about where the edge of a range is.
  const tone = METER_TONE[levelBand(known ? value / max : null)]

  return (
    <Stack
      direction="row"
      spacing={0.75}
      sx={{ alignItems: 'center', minWidth: 0 }}
      // The meter's own name is the sentence explaining it, and the caption is
      // decoration beside it: one accessible reading, not two.
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuenow={value}
      aria-valuemax={known ? max : undefined}
      title={caption ?? label}
    >
      <Box
        aria-hidden="true"
        sx={{
          position: 'relative',
          flex: '1 1 auto',
          minWidth: 0,
          height: '6px',
          borderRadius: 999,
          overflow: 'hidden',
          bgcolor: 'action.disabledBackground',
        }}
      >
        <Box
          component="span"
          sx={{
            position: 'absolute',
            inset: 0,
            width: `${percent}%`,
            borderRadius: 999,
            bgcolor: tone,
            transition: 'width 0.3s ease',
          }}
        />
      </Box>
      {showValue ? (
        <Typography
          component="span"
          variant="body2"
          aria-hidden="true"
          sx={{
            flex: 'none',
            color: 'text.secondary',
            fontFamily: 'mono.fontFamily',
            whiteSpace: 'nowrap',
          }}
        >
          {known ? `${value}/${max}` : '—'}
        </Typography>
      ) : null}
    </Stack>
  )
}
