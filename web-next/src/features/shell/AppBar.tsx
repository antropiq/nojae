// The bar that is always visible: navigation, the working location, indicators,
// controls.
//
// It owns no view. The two screens stay mounted below it and are hidden with
// `display`, never by conditional rendering here — unmounting the Editor would
// kill its open buffers and its live terminal session.
//
// It owns no state either. The folder comes from the workspace store, the screen
// from the session store, and the busy answer from the two halves the chat and
// batch slices hand down (`bar-state.ts`): the bar restates no phase list, and
// says nothing about the selected agent — that is the composer's answer, where
// the fix is one click away.
//
// The reads it makes are the **installation-scoped** ones (`/api/config`,
// `/api/agents`), issued at boot and read back from the same cache entry. A tab
// moving to another folder re-reads none of them: servers, models and agents are
// rows of the install's settings store, the same in every folder.
//
// The settings control arrives with the dialog it opens: a button that opens
// nothing is a control a spec would then assert on for the wrong reason.

import { AppBar as MaterialAppBar, Box, Stack, Toolbar, Typography } from '@mui/material'
import ShowChartOutlinedIcon from '@mui/icons-material/ShowChartOutlined'

import { inferenceRunning } from '../../shared/domain/inference-state'
import type { ActiveView } from '../../store/session'
import { IDLE_BATCH, IDLE_CHAT, type BarBatchState, type BarChatState } from './bar-state'
import { BrandLine } from './BrandLine'
import { BusyPill } from './BusyPill'
import { ConnectionIndicator } from './ConnectionIndicator'
import { LocationField } from './LocationField'
import { SoundToggle } from './SoundToggle'
import { ThemeToggle } from './ThemeToggle'
import { ViewTabs } from './ViewTabs'
import { storeLineOf, useConfigRead } from './install-reads'

export function AppBar({
  activeView,
  onSelectView,
  chat = IDLE_CHAT,
  batch = IDLE_BATCH,
}: {
  activeView: ActiveView
  onSelectView: (view: ActiveView) => void
  chat?: BarChatState
  batch?: BarBatchState
}) {
  const config = useConfigRead()
  const running = inferenceRunning({ chat, batch })

  return (
    <MaterialAppBar data-testid="appbar" position="static" color="default" enableColorOnDark>
      <Toolbar variant="dense" sx={{ gap: 1.5 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
          <ShowChartOutlinedIcon fontSize="small" aria-hidden="true" />
          <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <Typography variant="h6" component="span" sx={{ letterSpacing: '0.02em' }}>
              Nojaé
            </Typography>
            <BrandLine storeLine={storeLineOf(config)} chat={chat} />
          </Box>
        </Stack>

        <ViewTabs activeView={activeView} onSelect={onSelectView} batchActive={batch.active} />

        <LocationField locked={running} />

        <Stack direction="row" spacing={1} sx={{ ml: 'auto', alignItems: 'center' }}>
          <ConnectionIndicator />
          <BusyPill chat={chat} batch={batch} />
          <SoundToggle chat={chat} batch={batch} />
          <ThemeToggle />
        </Stack>
      </Toolbar>
    </MaterialAppBar>
  )
}
