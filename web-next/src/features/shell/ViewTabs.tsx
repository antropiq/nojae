// The two screens, as two controls.
//
// A click writes one field of the session store and nothing else: there is no
// router, so the URL bar stays untouched and two tabs on the same address can sit
// on two different screens — and on two different folders.
//
// A running batch pins the app to the WorkBench: both controls go inert, because
// the lot owns the conversation across the gap between two task turns and leaving
// the Editor reachable would advertise a screen with nothing running in it.

import { Box, Button } from '@mui/material'
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'

import type { ActiveView } from '../../store/session'

const VIEWS = [
  { view: 'workbench', label: 'WorkBench', Icon: DashboardOutlinedIcon },
  { view: 'editor', label: 'Editor', Icon: CodeOutlinedIcon },
] as const

export function ViewTabs({
  activeView,
  onSelect,
  batchActive = false,
}: {
  activeView: ActiveView
  onSelect: (view: ActiveView) => void
  batchActive?: boolean
}) {
  return (
    <Box role="tablist" aria-label="Screens" sx={{ display: 'flex', gap: 0.5 }}>
      {VIEWS.map(({ view, label, Icon }) => (
        <Button
          key={view}
          data-testid={`tab-${view}`}
          role="tab"
          aria-selected={activeView === view}
          variant={activeView === view ? 'contained' : 'text'}
          startIcon={<Icon />}
          disabled={batchActive}
          title={batchActive ? 'Unavailable while a batch runs' : label}
          onClick={() => onSelect(view)}
        >
          {label}
        </Button>
      ))}
    </Box>
  )
}
