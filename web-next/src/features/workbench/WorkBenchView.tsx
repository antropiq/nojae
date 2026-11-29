// The WorkBench screen: the transcript above, the composer below.
//
// Both halves stay mounted with the screen (invariant 8), so a glance at the
// Editor costs the conversation nothing. The composer's own state lives in
// `store/composer.ts`, which is why a tab switch does not empty a written brief.
//
// The two **installation-scoped** reads the composer answers from — the agent list
// and the model catalogue — are the ones the shell issued at boot, read back from
// the same cache entry through the declarations in `shared/api/queries.ts`.
// Nothing here re-fetches them, and a folder change re-reads neither.

import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Stack } from '@mui/material'

import { agentsQuery, configQuery } from '../../shared/api/queries'
import { useAgentsStore } from '../../store/agents'
import { MessageList } from './conversation/MessageList'
import { Composer } from './composer/Composer'

export function WorkBenchView() {
  const agents = useQuery(agentsQuery())
  const config = useQuery(configQuery())
  const adopt = useAgentsStore((state) => state.adopt)

  // The read's rows resolve the selection the first time they land: a tab that
  // remembered an agent keeps it, a tab that did not gets the list's first entry.
  // The composer reads that selection from the same slice, so the dropdown, the
  // gate and the payload can never disagree about which agent is in play.
  useEffect(() => {
    if (agents.data) adopt(agents.data.agents)
  }, [agents.data, adopt])

  return (
    <Stack
      data-testid="workbench-view"
      role="tabpanel"
      aria-label="WorkBench"
      sx={{ height: '100%', minHeight: 0 }}
    >
      <MessageList />
      <Composer agents={agents.data} config={config.data} batch={{ active: false }} />
    </Stack>
  )
}
