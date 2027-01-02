// The screens, as a tab strip: the labels sitting on the bar with a rule under the
// one that is showing. The strip is the control and the rule is its state, so a tab
// carries no fill, no border and no radius — nothing that would read as a button
// next to the bar's real buttons.
//
// A click writes one field of the session store and nothing else: there is no
// router, so the URL bar stays untouched and two tabs on the same address can sit
// on two different screens — and on two different folders.
//
// A running batch pins the app to the WorkBench: every tab goes inert, because the
// lot owns the conversation across the gap between two task turns and leaving the
// other screens reachable would advertise one with nothing running in it.

import { Tab, Tabs } from '@mui/material'
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined'
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined'
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined'
import { useTranslation } from '../../shared/i18n'

import { density } from '../../app/theme/density'
import type { ActiveView } from '../../store/session'

// The strip's order, and only that: the screen the app opens on comes from the
// session store, not from this list's first entry.
const VIEWS = [
  { view: 'planner', labelKey: 'planner', Icon: AccountTreeOutlinedIcon },
  { view: 'workbench', labelKey: 'workbench', Icon: DashboardOutlinedIcon },
  { view: 'editor', labelKey: 'editor', Icon: CodeOutlinedIcon },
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
  const { t } = useTranslation()
  return (
    <Tabs
      value={activeView}
      onChange={(_event, value: ActiveView) => onSelect(value)}
      // The strip never overflows the bar, so it never shows scroll buttons.
      variant="scrollable"
      scrollButtons={false}
      aria-label={t('appbar.tabs.ariaLabel')}
      sx={{
        // The strip keeps the width of its labels. `Tabs` clips with
        // `overflow: hidden`, so on a narrow bar the squeeze has to land on the
        // location field, which truncates its path by design — not on a tab.
        flex: '0 0 auto',
        // The strip is as tall as its labels plus the rule under them: Material's
        // own minimum is the height of a stacked icon-over-label tab.
        minHeight: 0,
        '& .MuiTabs-list': { gap: 1.5 },
      }}
    >
      {VIEWS.map(({ view, labelKey, Icon }) => {
        const label = t(`appbar.tabs.${labelKey}`)
        return (
          <Tab
            key={view}
            value={view}
            data-testid={`tab-${view}`}
            // `label` rather than children, so the accessible name stays the screen's
            // name and the icon stays decoration.
            label={label}
            icon={<Icon sx={{ fontSize: density.iconSize }} />}
            iconPosition="start"
            disabled={batchActive}
            title={batchActive ? t('appbar.tabs.unavailableBatch') : label}
            sx={{
              minHeight: 0,
              minWidth: 0,
              // The strip's own gap separates the labels; Material's button padding
              // is what made each one a wide block.
              p: '4px 8px',
              // Sentence case and the bar's own text size: the caps and the wide
              // tracking are what made these read as buttons.
              textTransform: 'none',
              letterSpacing: 0,
              // The quiet label of the screen that is not showing, and the accent for
              // the one that is — the role `primary` already names for an active tab.
              '&:hover': { color: 'text.primary' },
            }}
          />
        )
      })}
    </Tabs>
  )
}
