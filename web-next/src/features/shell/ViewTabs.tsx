// The two screens, as two controls.
//
// A click writes one field of the session store and nothing else: there is no
// router, so the URL bar stays untouched and two tabs on the same address can sit
// on two different screens — and on two different folders.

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
}: {
  activeView: ActiveView
  onSelect: (view: ActiveView) => void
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
          onClick={() => onSelect(view)}
        >
          {label}
        </Button>
      ))}
    </Box>
  )
}
