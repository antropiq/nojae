// The caret column: the thin third flex item between the WorkBench's two
// columns. It is the gutter's frame, and nothing else: the three controls and
// what they mean are `tools/FocusGutter.tsx`.
//
// The column is never hidden by a state and never by conditional rendering: it is
// the one surface all three focalisations keep, because it is where the way back
// always lives.

import { Box } from '@mui/material'

import { FocusGutter } from '../tools/FocusGutter'

export function CaretColumn() {
  return (
    <Box
      data-testid="workbench-caret"
      sx={{
        // It carries no width of its own: the column is as wide as the marks it
        // holds, so the icons are the only thing that sizes it.
        flex: '0 0 auto',
        alignSelf: 'flex-start',
        display: 'flex',
      }}
    >
      <FocusGutter />
    </Box>
  )
}
