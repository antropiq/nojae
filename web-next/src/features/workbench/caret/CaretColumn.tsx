// The caret column: the thin third flex item between the WorkBench's two
// columns, holding the controls that move the screen's focalisation.
//
// Presentational by design: the axis is the session store's and the Live View's
// lock is the chat store's own busy rule — this component draws that state and
// calls the setters, and decides nothing about the transition.
//
// It is never hidden by a state and never by conditional rendering: it is the one
// surface all three focalisations keep, because it is where the way back always
// lives. The focus control is on top, the hide control below it, the Live View
// under both — the frequent gesture is the upper one.
//
// Each control draws one icon per state of *itself*, so the mark cannot move: the
// box is the button's and only the icon inside it changes. No size animation
// anywhere — the target must not move under the cursor.

import { Box, IconButton } from '@mui/material'
import ChevronLeftOutlinedIcon from '@mui/icons-material/ChevronLeftOutlined'
import ChevronRightOutlinedIcon from '@mui/icons-material/ChevronRightOutlined'
import CloseFullscreenOutlinedIcon from '@mui/icons-material/CloseFullscreenOutlined'
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'

import { useChatStore } from '../../../store/chat'
import { focusOf, useSessionStore } from '../../../store/session'

/** The column's width: the box the marks sit in, and nothing else. */
export const CARET_COLUMN_WIDTH = 28

// One size for every mark, so a control under the other two cannot be smaller
// than them, and no transition, so a mark cannot move under the cursor. The
// SvgIcon is the flex item, so each mark centres by its own bounds.
const markStyle = {
  width: CARET_COLUMN_WIDTH,
  height: CARET_COLUMN_WIDTH,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'text.secondary',
} as const

export function CaretColumn() {
  const focus = useSessionStore((state) => focusOf(state))
  const toggleFocus = useSessionStore((state) => state.toggleFocus)
  const toggleLeftHidden = useSessionStore((state) => state.toggleLeftHidden)
  const leftHidden = useSessionStore((state) => state.leftColumnHidden)

  const reasoning = focus === 'reasoning'
  const liveView = useChatStore((state) => state.liveView)
  // The Live View is inert while an inference owns the conversation: the mode
  // decides how much of the timeline is in the DOM, and pruning it under a reader
  // mid-stream is what the lock prevents.
  const busy = useChatStore((state) => state.busy())

  return (
    <Box
      data-testid="workbench-caret"
      sx={{
        flex: `0 0 ${CARET_COLUMN_WIDTH}px`,
        alignSelf: 'flex-start',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 0.5,
      }}
    >
      <IconButton
        data-testid="workbench-caret-focus"
        size="small"
        aria-pressed={reasoning}
        aria-label={reasoning ? 'Restore the tool column' : 'Show the reasoning only'}
        title={reasoning ? 'Restore the tool column' : 'Show the reasoning timeline alone'}
        onClick={toggleFocus}
        sx={markStyle}
      >
        {/* Restore never reuses the maximise motif: "this surface can be
            maximised" at rest, "give the column back" once it owns the screen. */}
        {reasoning ? <CloseFullscreenOutlinedIcon /> : <OpenInFullOutlinedIcon />}
      </IconButton>

      <IconButton
        data-testid="workbench-caret-hide"
        size="small"
        aria-pressed={leftHidden}
        aria-label={leftHidden ? 'Show the tool column' : 'Hide the tool column'}
        title={leftHidden ? 'Show the tool column' : 'Hide the tool column'}
        onClick={toggleLeftHidden}
        sx={markStyle}
      >
        {/* The chevron points at where the column goes: left folds it out of the
            row, right brings it back. */}
        {leftHidden ? <ChevronRightOutlinedIcon /> : <ChevronLeftOutlinedIcon />}
      </IconButton>

      <IconButton
        data-testid="workbench-caret-live-view"
        size="small"
        disabled={busy}
        aria-pressed={liveView}
        aria-label={
          liveView ? 'Show the whole reasoning history' : 'Keep only the reasoning on screen'
        }
        title={
          busy
            ? 'Locked while the model is replying'
            : liveView
              ? 'Leave the live view: the whole reasoning history comes back on screen'
              : 'Live view: keep only the reasoning on screen — the history above it is dropped, for speed'
        }
        onClick={() => useChatStore.getState().toggleLiveView()}
        sx={markStyle}
      >
        {/* The closed eye while the mode keeps only what the panel can hold (the
            default), the open one once the whole history is on screen. No count
            of what scrolled off is drawn: a number that moves with every painted
            frame restyles the column's edge. */}
        {liveView ? <VisibilityOffOutlinedIcon /> : <VisibilityOutlinedIcon />}
      </IconButton>
    </Box>
  )
}
