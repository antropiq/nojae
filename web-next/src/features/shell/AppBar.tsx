// The bar that is always visible: navigation, indicators, controls.
//
// It owns no view. The two screens stay mounted below it and are hidden with
// `display`, never by conditional rendering here — unmounting the Editor would
// kill its open buffers and its live terminal session.
//
// The brand's second line is deliberately absent. The current bar carries a
// store-level warning there, and that read (`/api/config`) does not exist in this
// tree yet; the line arrives with the rest of the bar's controls, and a health
// indicator is not a substitute for it.

import { AppBar as MaterialAppBar, Stack, Toolbar, Typography } from '@mui/material'
import ShowChartOutlinedIcon from '@mui/icons-material/ShowChartOutlined'

import type { ActiveView } from '../../store/session'
import { ConnectionIndicator } from './ConnectionIndicator'
import { ThemeToggle } from './ThemeToggle'
import { ViewTabs } from './ViewTabs'

export function AppBar({
  activeView,
  onSelectView,
}: {
  activeView: ActiveView
  onSelectView: (view: ActiveView) => void
}) {
  return (
    <MaterialAppBar data-testid="appbar" position="static" color="default" enableColorOnDark>
      <Toolbar variant="dense" sx={{ gap: 1 }}>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <ShowChartOutlinedIcon fontSize="small" aria-hidden="true" />
          <Typography variant="h6" component="span" sx={{ letterSpacing: '0.02em' }}>
            Nojaé
          </Typography>
        </Stack>

        <ViewTabs activeView={activeView} onSelect={onSelectView} />

        <Stack direction="row" spacing={1} sx={{ ml: 'auto', alignItems: 'center' }}>
          <ConnectionIndicator />
          <ThemeToggle />
        </Stack>
      </Toolbar>
    </MaterialAppBar>
  )
}
