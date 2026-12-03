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

import type { ReactNode } from 'react'
import { AppBar as MaterialAppBar, Box, Stack, Toolbar, Typography } from '@mui/material'
import ShowChartOutlinedIcon from '@mui/icons-material/ShowChartOutlined'

import { inferenceRunning } from '../../shared/domain/inference-state'
import type { ActiveView } from '../../store/session'
import { IDLE_BATCH, IDLE_CHAT, type BarBatchState, type BarChatState } from './bar-state'
import { BrandLine } from './BrandLine'
import { BusyPill } from './BusyPill'
import { ConnectionIndicator } from './ConnectionIndicator'
import { LocationField } from './LocationField'
import { SettingsButton } from './SettingsButton'
import { SoundToggle } from './SoundToggle'
import { ThemeToggle } from './ThemeToggle'
import { ViewTabs } from './ViewTabs'
import { storeLineOf, useConfigRead } from './install-reads'

/**
 * The two meters the bar carries, handed in rather than imported: the readings
 * belong to the WorkBench's `stats/`, and a feature does not import a sibling.
 * The bar owns where they sit — the counters left of the tab strip, the clock
 * beside the status pill — and says nothing about what they compute.
 */
export interface AppBarMeters {
  counters?: ReactNode
  clock?: ReactNode
}

export function AppBar({
  activeView,
  onSelectView,
  chat = IDLE_CHAT,
  batch = IDLE_BATCH,
  meters = {},
}: {
  activeView: ActiveView
  onSelectView: (view: ActiveView) => void
  chat?: BarChatState
  batch?: BarBatchState
  meters?: AppBarMeters
}) {
  const config = useConfigRead()
  const running = inferenceRunning({ chat, batch })

  return (
    // `color="default"` without `enableColorOnDark`: that flag is for a bar painted
    // with a palette colour, and on a default bar it pins the surface to Material's
    // own grey-900 — a stock near-black beside a Solarized page. Left alone, the bar
    // takes the raised tone of whichever scheme is live.
    <MaterialAppBar data-testid="appbar" position="static" color="default">
      <Toolbar variant="dense" sx={{ gap: 1.5 }}>
        {/* The bar is three sections: the identity, the group, the controls. The two
            outer ones share the free space equally, which is what keeps the group
            centred in the bar instead of being pushed by whichever side is wider. */}
        <Stack direction="row" spacing={1.5} sx={{ flex: 1, alignItems: 'center', minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
            <ShowChartOutlinedIcon fontSize="small" aria-hidden="true" />
            <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <Typography variant="h6" component="span" sx={{ letterSpacing: '0.02em' }}>
                Nojaé
              </Typography>
              <BrandLine storeLine={storeLineOf(config)} />
            </Box>
          </Stack>

          {meters.counters}
        </Stack>

        {/* One group, kept centred: the two screens and the folder they work on. */}
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <ViewTabs activeView={activeView} onSelect={onSelectView} batchActive={batch.active} />

          <LocationField locked={running} />
        </Stack>

        <Stack
          direction="row"
          spacing={1}
          sx={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}
        >
          <ConnectionIndicator />
          {/* The clock sits immediately left of the pill: one pair, the session's
              length and its state. */}
          {meters.clock}
          <BusyPill chat={chat} batch={batch} />
          {/* The settings control sits with the other controls, and is inert for the
              whole time the model is busy — the dialog's hub sections read this
              folder's declaration, and a turn decides its tools before it runs. */}
          <SettingsButton busy={running} />
          <SoundToggle chat={chat} batch={batch} />
          <ThemeToggle />
        </Stack>
      </Toolbar>
    </MaterialAppBar>
  )
}
