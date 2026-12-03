// One display row of the reasoning timeline.
//
// Its height is known before it is painted (font size × line height), so growing
// a flow never resizes a row that has finished streaming, and the panel's scroll
// position and its Live View window can both be derived by arithmetic instead of
// by measuring the DOM. `pre` keeps the characters exactly as received: the cut
// already happened in `shared/domain/reasoning-lines.ts`, and a re-wrap here
// would defeat it.
//
// The row is the theme's line box in `em`, so it answers to the list's font size
// and line height rather than to a px value.

import { memo } from 'react'
import { Box } from '@mui/material'

export const ReasoningLine = memo(function ReasoningLine({ text }: { text: string }) {
  return (
    <Box
      component="span"
      data-testid="reasoning-line"
      sx={{
        display: 'block',
        height: '1.45em',
        whiteSpace: 'pre',
        overflow: 'hidden',
      }}
    >
      {text}
    </Box>
  )
})
