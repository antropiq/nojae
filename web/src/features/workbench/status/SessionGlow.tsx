// The strip's running light: a thin luminescent bar in the status strip's free
// space, lit only while a session runs.
//
// It answers the app's one busy rule (`inferenceRunning`) and restates no phase
// list, so it cannot disagree with the state readout beside it about whether a
// turn is in flight. Nothing is drawn when nothing runs — the free space is the
// room the readouts and the file list keep for themselves.
//
// The tone is the palette's two warm roles, red and orange, read off the theme
// and never spelled here: both colour schemes answer with their own warm pair,
// and a later palette refinement moves this with everything else. The gradient
// fades out at both ends so the bar reads as a light and not as a rule with two
// edges.
//
// The breathing is opacity alone. The halo is a box-shadow, so fading the element
// fades the glow with it — one animated property, nothing to keep in step.

import { Box } from '@mui/material'
import { alpha } from '@mui/material/styles'

import type { BarBatchState, BarChatState } from '../../../shared/domain/bar-state'
import { inferenceRunning } from '../../../shared/domain/inference-state'

/** The widest the light reads. It fills the room it is given up to this, and
 * shrinks below it, so a narrow window costs the light its length and nothing
 * else on the strip. */
const BAR_MAX_WIDTH = 280

/** One breath of the light, in milliseconds. */
const BREATH_MS = 2400

export function SessionGlow({ chat, batch }: { chat: BarChatState; batch: BarBatchState }) {
  if (!inferenceRunning({ chat, batch })) return null

  return (
    <Box
      data-testid="workbench-session-glow"
      // Decoration: the state readout beside it is what announces the state, and
      // a second reading of the same fact would say it twice.
      aria-hidden="true"
      sx={(theme) => {
        const red = theme.palette.error.main
        const orange = theme.palette.warning.main
        return {
          // The room it is given, up to its own widest: the strip's free space is
          // the light's, and a narrow window costs it length and nothing else.
          flex: `1 1 ${BAR_MAX_WIDTH}px`,
          minWidth: 0,
          maxWidth: BAR_MAX_WIDTH,
          height: 3,
          borderRadius: 999,
          background: `linear-gradient(90deg, ${alpha(red, 0)} 0%, ${red} 30%, ${orange} 70%, ${alpha(orange, 0)} 100%)`,
          boxShadow: `0 0 10px ${alpha(orange, 0.55)}, 0 0 3px ${alpha(red, 0.5)}`,
          animation: `nojaeSessionGlow ${BREATH_MS}ms ease-in-out infinite`,
          '@keyframes nojaeSessionGlow': {
            '0%, 100%': { opacity: 0.45 },
            '50%': { opacity: 1 },
          },
        }
      }}
    />
  )
}
