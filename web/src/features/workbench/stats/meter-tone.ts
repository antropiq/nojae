// The meter tones: a band answers with a theme role, never with a colour.
//
// The badge and the gauge read the same band, so the two cannot disagree about
// where the edge of the window is — and a later palette refinement stays a theme
// edit rather than a hunt for literals.

import type { MeterBand } from '../../../shared/domain/session-stats'

/** The theme path a band resolves to. */
export const METER_TONE: Record<MeterBand, string> = {
  quiet: 'text.secondary',
  ok: 'success.main',
  warning: 'warning.main',
  critical: 'error.main',
}
