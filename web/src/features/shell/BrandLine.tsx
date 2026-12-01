// The brand's second line: one sentence, whichever half of the answer it is.
//
// Either the settings store has a problem (its own sentence, naming the path) or
// it holds no model at all — the **store-level** question, see `install-reads`.
// A configured install shows nothing here while it is idle: the model a turn runs
// on is the composer's answer, and one warning in two places would mean two
// sentences to keep in step.
//
// Once a reply streams the line becomes the running model instead. The two cannot
// coexist — a store that cannot answer cannot run a turn — so the store line wins
// and the bar keeps room for one sentence only.
//
// The running half names the agent the turn was **sent** as (`chat.agentMode`,
// recorded when the request opened), never the composer's current selection: a
// dropdown moved mid-reply, or a lot running under its own pin, must not make the
// bar name a stranger to the stream. A turn that carries no agent names no model
// either — the selection is not the turn's.
//
// The line is gone the moment the reply ends: a model that is not answering
// anything is not worth a line, and keeping the last one on screen would pass it
// off as current.

import { Typography } from '@mui/material'

import { phaseInFlight } from '../../shared/domain/inference-state'
import { runningOnLine } from '../../shared/domain/running-line'
import { agentRowOf, useAgentsRead, useConfigRead } from './install-reads'
import type { BarChatState } from './bar-state'

export function BrandLine({ storeLine, chat }: { storeLine: string | null; chat: BarChatState }) {
  const agents = useAgentsRead()
  const config = useConfigRead()

  // Both halves are required: `phaseInFlight` says a turn is running, and the
  // agent it was sent as says which one. Without the second, the line would
  // credit the stream with whatever the dropdown happens to hold.
  const running =
    phaseInFlight(chat.phase) && chat.agentMode
      ? runningOnLine(agentRowOf(agents.data, chat.agentMode), config.data?.models)
      : null

  const text = storeLine ?? running
  if (!text) return null

  return (
    <Typography
      data-testid="appbar-brand-line"
      component="span"
      variant="body2"
      sx={{ color: storeLine ? 'error.main' : 'text.secondary', whiteSpace: 'nowrap' }}
    >
      {text}
    </Typography>
  )
}
