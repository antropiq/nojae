// The bar's answer to one question: is this process reachable?
//
// It reads `GET /api/health` through the API client, so the transport-only retry
// rule applies here like anywhere else, and the payload is checked against its
// schema at the boundary. Reachability alone is not the whole answer: the probe
// is open to every caller by design, so a tab the server refuses reads the
// session seam's refused flag and shows "Authentication error" instead of
// "Connected" — the refused state comes from the seam, never re-derived from the
// probe.
//
// What it does **not** answer is whether the selected agent can run, or whether
// the settings store holds a model. That is the composer's and the settings
// dialog's business, where the fix is one click away — one warning in two places
// would be two sentences to keep in step.

import { useQuery } from '@tanstack/react-query'
import { Box, Typography } from '@mui/material'
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined'
import CloudOutlinedIcon from '@mui/icons-material/CloudOutlined'
import HourglassEmptyOutlinedIcon from '@mui/icons-material/HourglassEmptyOutlined'
import PersonOffOutlinedIcon from '@mui/icons-material/PersonOffOutlined'

import { healthQuery } from '../../shared/api/queries'
import { useSessionStore } from '../../shared/api/session-seam'

type LinkState = 'checking' | 'up' | 'refused' | 'down'

const LABEL: Record<LinkState, string> = {
  checking: 'Checking…',
  up: 'Connected',
  refused: 'Authentication error',
  down: 'Disconnected',
}

// The tooltip. A failure keeps the client's own wording — the transport sentence,
// the server's refusal, or the field that broke the schema — because the bar did
// not diagnose it and must not re-spell it.
function detailFor(state: LinkState, error: unknown): string {
  if (state === 'up') return 'The server answered its health probe'
  if (state === 'checking') return 'Asking the server whether it is there'
  // The situation only: the refusal is never named or echoed here.
  if (state === 'refused') return 'This tab is not signed in; sign in to continue'
  return error instanceof Error ? error.message : String(error)
}

export function ConnectionIndicator() {
  const health = useQuery(healthQuery())
  // The refused answer is the seam's, not the probe's: the probe answers 200 to
  // a refused caller by design, so it cannot tell the two apart. It is the
  // gate's own answer — a refusal the tab acted on, or a gate asked of a tab
  // that has not been given a sign-in.
  const refusedTab = useSessionStore(
    (s) => s.refused || (s.requiresAuth === true && !s.signedIn),
  )

  // Refusal outranks the probe: a refused tab is never "Connected", whatever the
  // open probe answered. A refused tab is also never "Checking…" — the tab's
  // state is known — so an in-flight probe on a refused tab still reads the
  // refusal.
  const state: LinkState = refusedTab
    ? 'refused'
    : health.isPending
      ? 'checking'
      : health.isError
        ? 'down'
        : 'up'
  const Icon =
    state === 'up'
      ? CloudOutlinedIcon
      : state === 'refused'
        ? PersonOffOutlinedIcon
        : state === 'down'
          ? CloudOffOutlinedIcon
          : HourglassEmptyOutlinedIcon

  return (
    <Box
      data-testid="connection-indicator"
      role="status"
      // The state is the accessible name, the reason is only a tooltip: a bare
      // `title` would take the name and a spec could not ask the region what it
      // shows.
      aria-label={LABEL[state]}
      title={detailFor(state, health.error)}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        whiteSpace: 'nowrap',
        color:
          state === 'up'
            ? 'success.main'
            : state === 'refused' || state === 'down'
              ? 'error.main'
              : 'text.secondary',
      }}
    >
      <Icon fontSize="small" />
      <Typography component="span" variant="body2">
        {LABEL[state]}
      </Typography>
    </Box>
  )
}
