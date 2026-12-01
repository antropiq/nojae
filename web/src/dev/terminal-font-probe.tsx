import { Stack, Typography } from '@mui/material'

import { PUA_SAMPLES, TERMINAL_FONT_STACK } from './terminal-font-samples'

// Dev-only check of the terminal's font face: the Latin line must stay on plain
// JetBrains Mono, the PUA lines must draw the Nerd glyphs. The face is
// unicode-range-gated, so the woff2 is fetched only when a glyph in one of the
// four ranges is drawn.
//
// The family is set on each line, not on the container: MUI's Typography carries
// its own family, so it would not inherit.

const monoSx = { fontFamily: TERMINAL_FONT_STACK }

export function TerminalFontProbe() {
  return (
    <Stack data-testid="font-probe" spacing={1} sx={{ p: 2 }}>
      <Typography data-testid="font-probe-latin" sx={monoSx}>
        The quick brown fox jumps over 17 lazy dogs — /dev/null
      </Typography>

      {PUA_SAMPLES.map((sample) => (
        <Stack key={sample.id} direction="row" spacing={2} useFlexGap>
          <Typography variant="caption" sx={{ ...monoSx, whiteSpace: 'nowrap' }}>
            {sample.label}
          </Typography>
          <Typography
            data-testid={`font-probe-glyphs-${sample.id}`}
            sx={{ ...monoSx, fontSize: 22 }}
          >
            {String.fromCodePoint(...sample.points)}
          </Typography>
        </Stack>
      ))}
    </Stack>
  )
}
