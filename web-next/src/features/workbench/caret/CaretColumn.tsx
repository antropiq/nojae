// The caret column: the thin third flex item between the WorkBench's two
// columns. It is the gutter's frame — the width the marks sit in — and nothing
// else: the three controls and what they mean are `tools/FocusGutter.tsx`.
//
// The column is never hidden by a state and never by conditional rendering: it is
// the one surface all three focalisations keep, because it is where the way back
// always lives.

import { Box } from '@mui/material'

import { FocusGutter, GUTTER_MARK_SIZE } from '../tools/FocusGutter'

/** The column's width: the box the marks sit in, and nothing else. */
export const CARET_COLUMN_WIDTH = GUTTER_MARK_SIZE

export function CaretColumn() {
  return (
    <Box
      data-testid="workbench-caret"
      sx={{
        flex: `0 0 ${CARET_COLUMN_WIDTH}px`,
        alignSelf: 'flex-start',
        display: 'flex',
      }}
    >
      <FocusGutter />
    </Box>
  )
}
