// The WorkBench's status bar: the session's four readouts on one thin strip,
// just above the reasoning panel and spanning both columns.
//
// The four readouts, left to right: the inference state (what the conversation
// is doing right now), the elapsed clock, the token rate, and the context
// occupancy. The state leads because it is the one that changes several times a
// turn; the figures are static between turns and read best grouped at the far
// end, away from the motion.
//
// It is presentational: the state comes from the two slices the shell owns
// (`shared/domain/bar-state.ts`), and the figures from the stats' own reads. The
// bar draws them and says nothing about what they compute.

import { Box, Stack } from '@mui/material'

import type { BarBatchState, BarChatState } from '../../../shared/domain/bar-state'
import { SessionClock } from '../stats/SessionClock'
import { StatBadges } from '../stats/StatBadges'
import { StateReadout } from '../stats/StateReadout'

export function StatusBar({ chat, batch }: { chat: BarChatState; batch: BarBatchState }) {
  return (
    <Stack
      data-testid="workbench-status-strip"
      direction="row"
      spacing={2}
      sx={{ alignItems: 'center', minHeight: 24 }}
    >
      <StateReadout chat={chat} batch={batch} />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, color: 'text.secondary' }}>
        <SessionClock />
        <StatBadges />
      </Box>
    </Stack>
  )
}
