// The two session counters — generation speed and context-window occupancy —
// drawn as one figure each: a short label and the value, no chrome.
//
// They read whichever session is live and **hold their figures once it ends**,
// because the conversation they measured is still on screen; only Restart clears
// them. The occupancy figure is compared against the endpoint's context window,
// which `/api/config` answers **per model**, so the cap is read off the model of
// the agent in play — never off the catalogue's first entry.
//
// The last turn's own span (`turnSpanText`) is the third figure these meters
// answer with, and it is deliberately not drawn here: the pair is still the
// derivation's answer, and the clock's tooltip says which of the two readings
// excludes the endpoint wait.

import { Box, Tooltip, Typography } from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { formatFillPercent } from '../../../shared/domain/session-stats'
import { useSessionMeters } from './session-reads'
import { METER_TONE } from './meter-tone'

export function StatBadges() {
  const { t } = useTranslation()
  const meters = useSessionMeters()

  return (
    <>
      <MeterFigure
        testId="session-rate"
        label={t('workbench.status.rate')}
        text={meters.rateText}
        title={t('workbench.status.rateTitle')}
        tone={METER_TONE[meters.rateBand]}
        width={9}
      />
      <MeterFigure
        testId="session-context"
        label={t('workbench.status.context')}
        text={meters.context.text}
        title={
          meters.context.fill === null
            ? t('workbench.status.contextTitle')
            : t('workbench.status.contextTitleFill', {
                percent: formatFillPercent(meters.context.fill),
              })
        }
        tone={METER_TONE[meters.context.band]}
        width={15}
      />
    </>
  )
}

/** One counter: the label, the figure, its tone, and the sentence that explains it. */
function MeterFigure({
  testId,
  label,
  text,
  title,
  tone,
  width,
}: {
  testId: string
  label: string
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
          alignItems: 'baseline',
          gap: 0.5,
          whiteSpace: 'nowrap',
        }}
      >
        <Typography
          component="span"
          variant="caption"
          sx={{
            color: 'text.secondary',
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
          }}
        >
          {label}
        </Typography>
        <Typography
          component="span"
          variant="caption"
          sx={{
            color: tone,
            // The figures change as the stream runs: the room is held at the
            // widest they read, so the strip beside them never walks.
            minWidth: `${width}ch`,
            fontFamily: 'mono.fontFamily',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {text}
        </Typography>
      </Box>
    </Tooltip>
  )
}
