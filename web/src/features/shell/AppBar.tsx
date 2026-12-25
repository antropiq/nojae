// The bar that is always visible: navigation, the working location, indicators,
// controls.
//
// It owns no view. The two screens stay mounted below it and are hidden with
// `display`, never by conditional rendering here — unmounting the Editor would
// kill its open buffers and its live terminal session.
//
// It owns no state either. The folder comes from the workspace store, the screen
// from the session store, and the busy answer from the two halves the chat and
// batch slices hand down (`shared/domain/bar-state.ts`): the bar restates no
// phase list, and says nothing about the selected agent — that is the composer's
// answer, where the fix is one click away.
//
// The session indicators (rate, context, clock, state) are **not** here: they
// belong to the conversation and live in the WorkBench's own status bar. The bar
// still reads the two halves for what remains of its own: the location lock, the
// settings lock and the sound toggle.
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
import { useTranslation } from '../../shared/i18n'

import { inferenceRunning } from '../../shared/domain/inference-state'
import {
  IDLE_BATCH,
  IDLE_CHAT,
  type BarBatchState,
  type BarChatState,
} from '../../shared/domain/bar-state'
import type { ActiveView } from '../../store/session'
import { BrandLine } from './BrandLine'
import { ConnectionIndicator } from './ConnectionIndicator'
import { LocationField } from './LocationField'
import { RestartButton } from './RestartButton'
import { SettingsButton } from './SettingsButton'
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
  const { t } = useTranslation()
  const config = useConfigRead()
  const running = inferenceRunning({ chat, batch })

  return (
    // `color="default"` without `enableColorOnDark`: that flag is for a bar painted
    // with a palette colour, and on a default bar it pins the surface to Material's
    // own grey-900 — a stock near-black beside a Solarized page. Left alone, the bar
    // takes the raised tone of whichever scheme is live.
    <MaterialAppBar data-testid="appbar" position="static" color="default">
      <Toolbar variant="dense" sx={{ gap: 1.5 }}>
        {/* The bar is three sections: the identity with the workspace picker, the
            group, the controls. The two outer ones share the free space equally,
            which is what keeps the group centred in the bar instead of being
            pushed by whichever side is wider. */}
        <Stack direction="row" spacing={1.5} sx={{ flex: 1, alignItems: 'center', minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
            <ShowChartOutlinedIcon fontSize="small" aria-hidden="true" />
            <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <Typography variant="h6" component="span" sx={{ letterSpacing: '0.02em' }}>
                {t('appbar.brand')}
              </Typography>
              <BrandLine storeLine={storeLineOf(config, t('appbar.noModelConfigured'))} />
            </Box>
          </Stack>

          <LocationField locked={running} />
        </Stack>

        {/* The two screens, kept centred on their own. */}
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <ViewTabs activeView={activeView} onSelect={onSelectView} batchActive={batch.active} />
        </Stack>

        <Stack
          direction="row"
          spacing={1}
          sx={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}
        >
          {/* The reserved slot the indicator sits in: the row never wraps and the
              longest label cannot resize the bar — the sign-in screen mirrors
              this same region. */}
          <Box sx={{ display: 'flex', alignItems: 'center', whiteSpace: 'nowrap' }}>
            <ConnectionIndicator />
          </Box>
          {/* The settings control sits with the other controls, and is inert for the
              whole time the model is busy — the dialog's hub sections read this
              folder's declaration, and a turn decides its tools before it runs. */}
          <SettingsButton busy={running} />
          <SoundToggle chat={chat} batch={batch} />
          <ThemeToggle />
          {/* The restart is the bar's last control and takes no lock from `running`:
              it is inert only while its own write is in flight. */}
          <RestartButton />
        </Stack>
      </Toolbar>
    </MaterialAppBar>
  )
}
