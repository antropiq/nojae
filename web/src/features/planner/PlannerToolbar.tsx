// The Planner toolbar: the screen's two verbs — archive a finished specification,
// and watch the lot a running one is walking.
//
// It owns nothing. The target the two icons act on, and the reasons either is off,
// come from `planner-toolbar-rules`; the tree it reads is the tree's own cached
// answer, so the band costs no second request; and a click writes only the planner
// store's prompt, never a row and never the selection.
//
// Both icons are always drawn: a disabled one keeps its place and says why in its
// tooltip, which is why each button sits in a `<span>` — a disabled MUI button takes
// no pointer events, so the wrapper is what a hover lands on.

import type { ReactNode } from 'react'
import { Box, IconButton, Tooltip } from '@mui/material'
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'
import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'

import { density } from '../../app/theme/density'
import { plannerTreeQuery } from '../../shared/api/planner'
import { useTranslation } from '../../shared/i18n'
import { useBackgroundStore } from '../../store/background'
import { usePlannerStore, type PlannerPrompt } from '../../store/planner'
import { useWorkspaceStore } from '../../store/workspace'
import { PlannerArchiveDialog } from './PlannerArchiveDialog'
import { PlannerSpyDialog } from './PlannerSpyDialog'
import { markerLabelKey } from './planner-tree-rows'
import {
  archiveGate,
  spyGate,
  targetSpecification,
  type Gate,
  type RunningLot,
} from './planner-toolbar-rules'

/** The band's reserved height: a default-size icon button's own row, so no icon's
 * state — enabled, disabled, hovered — ever resizes the pane under it. */
const BAND_HEIGHT = '2.5rem'

const BAND_SX = {
  display: 'flex',
  alignItems: 'center',
  gap: 0.25,
  height: BAND_HEIGHT,
  px: 0.5,
  borderBottom: 1,
  borderColor: 'divider',
  flex: '0 0 auto',
}

/** The word a status is spelled with on screen — the tree's own row word, and a word
 * the vocabulary has never carried shown as itself. */
function statusWord(t: TFunction<'translation'>, status: string): string {
  const key = markerLabelKey(status)
  return key === null ? status : t(key)
}

/** The sentence one icon carries: what it will do, or which condition failed. */
function archiveSentence(gate: Gate, t: TFunction<'translation'>): string {
  if (gate.enabled) return t('planner.toolbar.archiveTitle')
  if (gate.reason === 'wrongStatus')
    return t('planner.toolbar.archiveWrongStatus', { status: statusWord(t, gate.status ?? '') })
  return t('planner.toolbar.archiveNoTarget')
}

function spySentence(gate: Gate, t: TFunction<'translation'>): string {
  if (gate.enabled) return t('planner.toolbar.spyTitle')
  switch (gate.reason) {
    case 'wrongStatus':
      return t('planner.toolbar.spyWrongStatus', { status: statusWord(t, gate.status ?? '') })
    case 'noLot':
      return t('planner.toolbar.spyNoLot')
    case 'otherSpecification':
      return t('planner.toolbar.spyOtherSpec', { title: gate.lot ?? '' })
    default:
      return t('planner.toolbar.spyNoTarget')
  }
}

interface ToolbarIconProps {
  testId: string
  label: string
  tooltip: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}

/** One icon: labelled, keyboard reachable, and explaining itself while it is off. */
function ToolbarIcon({ testId, label, tooltip, disabled, onClick, children }: ToolbarIconProps) {
  return (
    <Tooltip title={tooltip}>
      <span>
        <IconButton
          data-testid={testId}
          color="inherit"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </IconButton>
      </span>
    </Tooltip>
  )
}

export function PlannerToolbar() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  const selected = usePlannerStore((state) => state.selected)
  const rootSelected = usePlannerStore((state) => state.rootSelected)
  const openArchivePrompt = usePlannerStore((state) => state.openArchivePrompt)
  const openSpyPrompt = usePlannerStore((state) => state.openSpyPrompt)
  const progress = useBackgroundStore((state) => state.progress)
  const progressWorkspace = useBackgroundStore((state) => state.progressWorkspace)

  // The tree's own key and the tree's own read: one cache entry, no second request.
  const tree = useQuery({ ...plannerTreeQuery(folder), enabled: booted })

  // The slice's answer belongs to this workspace only, and only while a lot runs.
  const running: RunningLot | null =
    progress !== null && progressWorkspace === folder
      ? { documentation: progress.documentationId, lot: progress.lot }
      : null

  const target = targetSpecification(tree.data, selected, rootSelected)
  const archive = archiveGate(target)
  const spy = spyGate(target, running)

  // A prompt asks about the specification the selection resolves to; it never moves
  // the selection.
  const raise = (open: (prompt: PlannerPrompt) => void) => {
    if (target === null) return
    open({ documentation: target.id, title: target.title })
  }

  return (
    <Box
      component="section"
      role="toolbar"
      aria-label={t('planner.toolbar.ariaLabel')}
      data-testid="planner-toolbar"
      sx={BAND_SX}
    >
      <Box sx={{ ml: 'auto', display: 'flex', gap: 0.25 }}>
        <ToolbarIcon
          testId="planner-toolbar-archive"
          label={t('planner.toolbar.archiveAria')}
          tooltip={archiveSentence(archive, t)}
          disabled={!archive.enabled}
          onClick={() => raise(openArchivePrompt)}
        >
          <Inventory2OutlinedIcon sx={{ fontSize: density.iconSize }} />
        </ToolbarIcon>
        <ToolbarIcon
          testId="planner-toolbar-spy"
          label={t('planner.toolbar.spyAria')}
          tooltip={spySentence(spy, t)}
          disabled={!spy.enabled}
          onClick={() => raise(openSpyPrompt)}
        >
          <VisibilityOutlinedIcon sx={{ fontSize: density.iconSize }} />
        </ToolbarIcon>
      </Box>

      {/* The dialogs read the store the icons raised, so the band hands them nothing. */}
      <PlannerArchiveDialog />
      <PlannerSpyDialog />
    </Box>
  )
}
