// The brand's second line: the settings store's own problem, when it has one.
//
// Either the store cannot be read (its own sentence, naming the path) or it holds
// no model at all — the **store-level** question, see `install-reads`. A
// configured install shows nothing here, and a running turn shows nothing either:
// which model answers a stream is the composer's answer, named where the fix is
// one click away.

import { Typography } from '@mui/material'

export function BrandLine({ storeLine }: { storeLine: string | null }) {
  if (!storeLine) return null

  return (
    <Typography
      data-testid="appbar-brand-line"
      component="span"
      variant="body2"
      sx={{ color: 'error.main', whiteSpace: 'nowrap' }}
    >
      {storeLine}
    </Typography>
  )
}
