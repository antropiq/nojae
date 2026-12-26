// The WorkBench screen: two columns and the caret column between them.
//
// The left column is the reasoning timeline above the tools dock, the right is
// the conversation above the composer, and every splitter sizes only its own
// column — the composer bar never reaches the left one. The caret column holds
// the controls that move the screen's focalisation.
//
// The focalisation reaches the DOM as a display value on the two columns, never
// as conditional rendering: the reasoning panel caches its displayed rows and its
// measured column width, so unmounting it would re-cut every reasoning line of
// the session and lose the scroll position. Hiding keeps the splitters and the
// auto-scroll's refs alive (invariant 8). Nothing here resizes — a state leaves
// elements out of the flow — so `normal` finds both columns exactly as they were
// dragged.
//
// Both halves of the right column stay mounted with the screen, so a glance at
// the Editor costs the conversation nothing. The composer's own state lives in
// `store/composer.ts`, which is why a tab switch does not empty a written brief.
//
// The two **installation-scoped** reads the composer answers from — the agent list
// and the model catalogue — are the ones the shell issued at boot, read back from
// the same cache entry through the declarations in `shared/api/queries.ts`.
// Nothing here re-fetches them, and a folder change re-reads neither.
//
// The memory bullets are the third install-scoped read. They are read back the same
// way, and re-asked when this screen is **entered**: they may have been edited from
// another surface meanwhile. A folder change asks nothing of them — a bullet is a
// habit of the user, not of one tree.

import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Box } from '@mui/material'

import { agentsQuery, configQuery } from '../../shared/api/queries'
import { useTranslation } from '../../shared/i18n'
import { queryClient } from '../../app/query-client'
import { queryKeys } from '../../shared/api/keys'
import { useSplitter } from '../../shared/hooks/use-splitter'
import { useAgentsStore } from '../../store/agents'
import { promptHelperCaps, promptHelperRows, promptHelpersQuery } from '../../store/prompt-helpers'
import { inferenceRunning } from '../../shared/domain/inference-state'
import { focusOf, useSessionStore } from '../../store/session'
import { useChatStore } from '../../store/chat'
import { useBatchStore } from '../../store/batch'
import { useBackgroundStore } from '../../store/background'
import { useWorkspaceStore } from '../../store/workspace'
import { useSessionFiles } from '../../store/session-files'
import { Composer } from './composer/Composer'
import { ConversationGutter } from './tools/FocusGutter'
import { CaretColumn } from './caret/CaretColumn'
import { ReasoningPanel } from './reasoning/ReasoningPanel'
import { MessageList } from './conversation/MessageList'
import { StatusBar } from './status/StatusBar'
import { TOOL_PANEL_WIDTH, ToolsDock } from './tools/ToolsDock'

// The dock keeps its bar plus two switches and their hub titles. 200 px is what
// leaves the timeline above it its own 160 px floor (`ReasoningPanel.tsx`) plus
// the bar and the column gaps: any less and the clamp and the flex floor cannot
// both be honoured, and the column overflows. 104 px is the dock's own floor —
// its head strip and its two switches.
const DOCK_MIN_HEIGHT = 104
const TIMELINE_MIN_OTHER = 200

// The composer's floor: its button row plus a usable textarea. It is the same
// number the splitter clamps to, so the flex floor and the drag clamp agree.
const COMPOSER_MIN_HEIGHT = 96

// One tool panel's width: the dock stacks the two side by side, so the column is
// twice this plus the gap between them. The width is fixed — both panels are
// always rendered, so a workspace whose hub declaration files hold nothing costs
// the reasoning timeline no width at all.
const LEFT_COLUMN_WIDTH = 2 * TOOL_PANEL_WIDTH + 8

/** The thin bar of a column's splitter: a 10 px hit area showing a pill. */
const barStyle = {
  flex: '0 0 auto',
  height: '10px',
  my: -0.5,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  touchAction: 'none',
  border: 0,
  borderRadius: 999,
  bgcolor: 'transparent',
  '&::before': {
    content: '""',
    width: '48px',
    height: '3px',
    borderRadius: 999,
    bgcolor: 'divider',
  },
  '&:hover::before, &:focus-visible::before': {
    width: '72px',
    bgcolor: 'primary.main',
  },
} as const

/** The pill grows again while a drag is under way. */
const draggingStyle = { '&::before': { width: '96px' } } as const

export function WorkBenchView() {
  const { t } = useTranslation()
  const agents = useQuery(agentsQuery())
  const config = useQuery(configQuery())
  const bullets = useQuery(promptHelpersQuery())
  const adopt = useAgentsStore((state) => state.adopt)

  const focus = useSessionStore((state) => focusOf(state))
  const leftHidden = useSessionStore((state) => state.leftColumnHidden)
  const dockCollapsed = useSessionStore((state) => state.dockCollapsed)
  const activeView = useSessionStore((state) => state.activeView)

  // The lot's activity, read from the slice that owns it: the composer, the tool
  // panels and the dropdown all lock on the same flag, and a prop would be a
  // second copy of it.
  const lotActive = useBatchStore((state) => state.active)
  const lotStatus = useBatchStore((state) => state.status)
  const turnPhase = useChatStore((state) => state.phase)

  // The session's file list, armed **here** and nowhere else: the strip is the one
  // surface that shows it, and a timer read belongs to one owner rather than to
  // whichever component happens to render. The run flag is the app's one busy rule,
  // so the poll starts and stops with the turn exactly as the tab glyph does.
  //
  // A background lot writes to the same folder from the server, so a lot running on
  // this very workspace counts as running here too: the list has to keep up while
  // the tasks change the tree. It is the tab's folder that decides — an answer that
  // belongs to another workspace is nobody's.
  const workspace = useWorkspaceStore((state) => state.workspace)
  const backgroundLot = useBackgroundStore((state) =>
    state.progressWorkspace === workspace ? state.progress : null,
  )
  const running =
    inferenceRunning({ chat: { phase: turnPhase }, batch: { active: lotActive } }) ||
    backgroundLot !== null
  const sessionFiles = useSessionFiles(workspace, running)

  const leftColRef = useRef<HTMLDivElement>(null)
  const rightColRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)

  // Two splitters, one per column: the right one sizes the composer row, the left
  // one the tools dock under the reasoning timeline. Each takes its own *column*
  // as its shell, so it measures the column it lives in and sizes the pane after
  // its bar.
  const dockSplit = useSplitter({
    shellRef: leftColRef,
    resizedRef: dockRef,
    sizeKey: 'chatToolsColumn',
    minResized: DOCK_MIN_HEIGHT,
    minOther: TIMELINE_MIN_OTHER,
    ariaLabel: t('workbench.splitter.toolsAria'),
  })
  const composerSplit = useSplitter({
    shellRef: rightColRef,
    resizedRef: composerRef,
    sizeKey: 'chatSplit',
    minResized: COMPOSER_MIN_HEIGHT,
    ariaLabel: t('workbench.splitter.composerAria'),
  })

  // The read's rows resolve the selection the first time they land: a tab that
  // remembered an agent keeps it, a tab that did not gets the list's first entry.
  // The composer reads that selection from the same slice, so the dropdown, the
  // gate and the payload can never disagree about which agent is in play.
  useEffect(() => {
    if (agents.data) adopt(agents.data.agents)
  }, [agents.data, adopt])

  // Entering this screen re-asks the bullets: they are the install's rows, and they
  // can have been edited from the dialog, from another tab, or by hand. The key is
  // install-scoped, so a folder change never reaches this — only a view change does.
  // Landing on the screen for the first time asks nothing: the shell's boot read is
  // what filled the row.
  const seenView = useRef(activeView)
  useEffect(() => {
    const left = seenView.current
    seenView.current = activeView
    if (activeView !== 'workbench' || left === 'workbench') return
    void queryClient.invalidateQueries({ queryKey: queryKeys.promptHelpers() })
    // The session's file list is read once and never polled while the screen sleeps
    // (nothing is running then), so it must be re-asked on entering: a file the
    // Editor trashed — or the agent wrote — while this screen was hidden still sits
    // in the cached answer, and the panel would go on listing it.
    void queryClient.invalidateQueries({ queryKey: queryKeys.fsSessionFiles(workspace) })
  }, [activeView, workspace])

  // `reasoning` takes the dock and its bar out as well as the right column: left
  // in the flow the dock would still claim its minimum height, so the timeline
  // would gain width but not height.
  const reasoning = focus === 'reasoning'
  const dockInFlow = !reasoning
  // The conversation's maximisation: its panel keeps the column's width *and* its
  // height, so the composer bar and its splitter leave the flow. Hidden, never
  // unmounted, for the same reason as the columns above.
  const conversationMaximised = focus === 'conversation'
  const composerInFlow = !conversationMaximised
  // The left column leaves the flow when the hide flag says so, or when the
  // conversation owns the screen — but never while the reasoning owns it: the
  // timeline lives in that column, and hiding it would empty the screen. The
  // hide flag is the hide toggle's alone; the axis never writes it.
  const leftColumnOut = !reasoning && (leftHidden || conversationMaximised)

  return (
    <Box
      data-testid="workbench-view"
      role="tabpanel"
      aria-label={t('workbench.ariaLabel')}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
      }}
    >
      {/* The screen's status strip: the session's four readouts, above the two
          columns and spanning them both. It survives the focalisations — the
          state readout belongs to the timeline's most of all — and is never
          hidden by a state: the whole screen is already hidden when the Editor
          shows, and that hides it with it. */}
      <Box
        data-testid="workbench-status-bar"
        sx={{
          px: 1,
          pb: 0.5,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <StatusBar
          chat={{ phase: turnPhase }}
          batch={{ active: lotActive, status: lotStatus }}
          sessionFiles={sessionFiles}
        />
      </Box>

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          gap: 1,
          flex: 1,
          minHeight: 0,
          boxSizing: 'border-box',
          p: 1,
        }}
      >
        <Box
          ref={leftColRef}
          data-testid="workbench-left-column"
          sx={{
            // Hidden, never unmounted: the panel's row caches, its measured width
            // and its scroll position survive every focalisation.
            display: leftColumnOut ? 'none' : 'flex',
            flexDirection: 'column',
            gap: 0,
            minHeight: 0,
            minWidth: 0,
            flex: reasoning ? '1 1 auto' : `0 0 ${LEFT_COLUMN_WIDTH}px`,
          }}
        >
          <ReasoningPanel />
          {/* The bar belongs to the dock's body: folding takes both out of the flow,
            and the dock then sizes itself by its head strip. The reasoning state
            hides it rather than removing it — a state moves elements out of the
            flow, it does not rebuild them. The column's width is not the dock's to
            decide: it is the two panels' width whatever the hub files hold. */}
          {!dockCollapsed ? (
            <Box
              data-testid="workbench-dock-resizer"
              {...dockSplit.handleProps}
              sx={{
                ...barStyle,
                ...(dockSplit.dragging ? draggingStyle : {}),
                display: dockInFlow ? 'flex' : 'none',
              }}
            />
          ) : null}
          {/* The dock's panels and its fold control are the tools' own; the geometry
            they sit in — this pane, its bar, and the height the bar drags — is the
            layout's, and is wired here. */}
          <Box
            ref={dockRef}
            component="section"
            data-testid="workbench-tools-dock"
            aria-label={t('workbench.toolsDock.sectionLabel')}
            sx={{
              display: dockInFlow ? 'block' : 'none',
              // A folded dock takes its own height from its content, so the dragged
              // basis goes with the fold and comes back with it: the fold is a flag,
              // never a size.
              ...(dockCollapsed ? {} : { ...dockSplit.sizedPaneStyle, minHeight: DOCK_MIN_HEIGHT }),
            }}
          >
            <ToolsDock />
          </Box>
        </Box>

        <CaretColumn />

        <Box
          ref={rightColRef}
          data-testid="workbench-right-column"
          sx={{
            display: reasoning ? 'none' : 'flex',
            flexDirection: 'column',
            gap: 0,
            minHeight: 0,
            minWidth: 0,
            flex: '1 1 auto',
          }}
        >
          <Box
            sx={{
              // The maximised conversation takes the whole column: no share of it
              // goes to the composer's basis while that pane is out of the flow.
              ...(composerInFlow
                ? (composerSplit.otherPaneStyle ?? { flex: '4 1 0' })
                : { flex: '1 1 auto' }),
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <MessageList />
          </Box>
          <Box
            data-testid="workbench-composer-resizer"
            {...composerSplit.handleProps}
            sx={{
              ...(composerSplit.dragging ? { ...barStyle, ...draggingStyle } : barStyle),
              display: composerInFlow ? 'flex' : 'none',
            }}
          />
          <Box
            ref={composerRef}
            data-testid="workbench-composer-pane"
            sx={{
              ...(composerInFlow
                ? { ...(composerSplit.sizedPaneStyle ?? { flex: '1 1 0' }) }
                : {}),
              display: composerInFlow ? 'block' : 'none',
              minHeight: composerInFlow ? COMPOSER_MIN_HEIGHT : 0,
            }}
          >
            <Composer
              agents={agents.data}
              config={config.data}
              batch={{ active: lotActive }}
              bullets={promptHelperRows(bullets)}
              caps={promptHelperCaps(bullets)}
              // The pencil's card: the Agents dialog is mounted at the shell and its
              // open flag is the agents slice's, so a tab switch cannot close it.
              onEditAgents={() => useAgentsStore.getState().openDialog()}
            />
          </Box>
        </Box>

        {/* The conversation's maximise strip, as the shell that frames the gutter:
            the very right of the row, past the conversation panel, and out of the
            flow while the reasoning owns the screen — a state, never a conditional
            render. */}
        <Box
          data-testid="workbench-conversation-caret"
          sx={{ flex: '0 0 auto', alignSelf: 'flex-start', display: reasoning ? 'none' : 'flex' }}
        >
          <ConversationGutter />
        </Box>
      </Box>
    </Box>
  )
}
