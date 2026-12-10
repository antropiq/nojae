// The WorkBench's status bar: the session's four readouts on one thin strip,
// just above the reasoning panel and spanning both columns.
//
// The four readouts, left to right: the inference state (what the conversation
// is doing right now), the elapsed clock, the token rate, and the context
// occupancy. The state leads because it is the one that changes several times a
// turn; the figures are static between turns and read best grouped at the far
// end, away from the motion.
//
// The session's file list sits at the **far right**, past the four: it is the one
// control of the strip — a click opens a floating panel — and the readouts are
// answers to read at a glance, so a control beside them would be the thing the
// eye keeps landing on.
//
// The free space between them holds the running light, centred: it is the one
// place on the strip with no readout of its own, and the light is decoration
// rather than a figure, so it takes the room the readouts leave and gives none
// back. The space is reserved whether the light is lit or not, so nothing on the
// strip moves when a turn starts or ends.
//
// It is presentational: the state comes from the two slices the shell owns
// (`shared/domain/bar-state.ts`), the figures from the stats' own reads, and the
// file list from `store/session-files`, which the screen arms once. The bar draws
// them and says nothing about what they compute.

import { Box, Stack } from '@mui/material'

import type { BarBatchState, BarChatState } from '../../../shared/domain/bar-state'
import { SessionClock } from '../stats/SessionClock'
import { StatBadges } from '../stats/StatBadges'
import { StateReadout } from '../stats/StateReadout'
import { SessionFilesControl } from './SessionFilesControl'
import { SessionGlow } from './SessionGlow'
import { NO_SESSION_FILES, type SessionFilesList } from './session-files-list'

export function StatusBar({
  chat,
  batch,
  sessionFiles = NO_SESSION_FILES,
}: {
  chat: BarChatState
  batch: BarBatchState
  sessionFiles?: SessionFilesList
}) {
  return (
    <Stack
      data-testid="workbench-status-strip"
      direction="row"
      sx={{ alignItems: 'center', minHeight: 24, gap: 2 }}
    >
      <StateReadout chat={chat} batch={batch} />
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, color: 'text.secondary' }}>
        <SessionClock />
        <StatBadges />
      </Box>
      {/* The strip's one free space, so the list sits at its far end and the
          readouts keep their own spacing. The running light is centred in it, and
          the space is held whether the light is lit or not: nothing on the strip
          moves when a turn starts or ends. */}
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <SessionGlow chat={chat} batch={batch} />
      </Box>
      <SessionFilesControl
        body={sessionFiles.body}
        count={sessionFiles.count}
        // The lot's own flag, the same one the screen tabs lock on.
        batchActive={batch.active}
        error={sessionFiles.error}
      />
    </Stack>
  )
}
