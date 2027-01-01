// Two strips of Material **Outlined** icons, both drawn here: the focus gutter
// (the caret column's strip, between the WorkBench's two columns) and the
// conversation gutter (the thin column at the very right of the row). Both are
// presentational by design — the axis is the session store's and the Live View's
// lock is the chat store's own busy rule. These components draw that state and
// call the setters; they decide nothing about the transition.
//
// Neither strip is ever hidden by a state nor by conditional rendering: a gutter
// is where the way back always lives. The focus gutter is the focus control on
// top, the hide control below, the Live View under them — the frequent gesture is
// the upper one. The conversation gutter holds the conversation panel's own
// maximise mark, and the three marks that size the panel's text below it.
//
// The marks used to be glyphs of one generated face, "JetBrains Mono Nerd Icons
// UI", whose code points were named by a table and subset into a woff2. They
// are pure interface icons, so they are Material Icons now and that face is
// retired. The one thing the face was doing that had to be re-established by other
// means is centring: it was subset from the *Propo* variant so that each advance
// equalled its own ink, which is what made a mark centre on its glyph rather than
// on an empty box. An `SvgIcon` has no advance at all — it *is* a box — so each
// mark centres by its own bounds once the `SvgIcon` is the flex item of the
// button that holds it.
//
// One icon per state of the same control, so the mark cannot move: the button is
// the icon's own box and only the icon inside it changes. No size animation
// anywhere — the target must not move under the cursor.

import { Box, IconButton } from '@mui/material'
import ChevronLeftOutlinedIcon from '@mui/icons-material/ChevronLeftOutlined'
import ChevronRightOutlinedIcon from '@mui/icons-material/ChevronRightOutlined'
import CloseFullscreenOutlinedIcon from '@mui/icons-material/CloseFullscreenOutlined'
import FormatSizeOutlinedIcon from '@mui/icons-material/FormatSizeOutlined'
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'
import ZoomInOutlinedIcon from '@mui/icons-material/ZoomInOutlined'
import ZoomOutOutlinedIcon from '@mui/icons-material/ZoomOutOutlined'

import {
  isDefaultStep,
  stepAfter,
  stepBefore,
  TEXT_SIZE_DEFAULT_STEP,
} from '../../../shared/domain/text-size-ladder'
import { useTranslation } from '../../../shared/i18n'
import { useChatStore } from '../../../store/chat'
import { focusOf, useSessionStore } from '../../../store/session'

// The marks' own size: half Material's default 24 px glyph. It is the only size
// in both strips — the buttons and the columns that hold them shrink-wrap around
// it.
const MARK_SIZE = 12

// No padding and no fixed box: the button is exactly as large as the mark it
// holds. One size for every mark, and no transition, so a mark cannot move under
// the cursor.
const markStyle = {
  padding: 0,
  // The size belongs to the icon: an `SvgIcon` is `1em` square, and its own class
  // sets `font-size: 24px`, so only a declaration on the icon shrinks it.
  '& svg': { fontSize: `${MARK_SIZE}px` },
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'text.secondary',
} as const

export function FocusGutter() {
  const { t } = useTranslation()
  const focus = useSessionStore((state) => focusOf(state))
  const leftHidden = useSessionStore((state) => state.leftColumnHidden)
  const toggleFocus = useSessionStore((state) => state.toggleFocus)
  const toggleLeftHidden = useSessionStore((state) => state.toggleLeftHidden)

  const liveView = useChatStore((state) => state.liveView)
  // The Live View is inert while an inference owns the conversation: the mode
  // decides how much of the timeline is in the DOM, and pruning it under a
  // reader mid-stream is what the lock prevents.
  const busy = useChatStore((state) => state.busy())

  return (
    <Box
      data-testid="workbench-focus-gutter"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 0.5,
      }}
    >
      <IconButton
        data-testid="workbench-gutter-focus"
        size="small"
        aria-pressed={focus === 'reasoning'}
        aria-label={
          focus === 'reasoning'
            ? t('workbench.focusGutter.focusRestoreLabel')
            : t('workbench.focusGutter.focusShowLabel')
        }
        title={
          focus === 'reasoning'
            ? t('workbench.focusGutter.focusRestoreTitle')
            : t('workbench.focusGutter.focusShowTitle')
        }
        onClick={toggleFocus}
        sx={markStyle}
      >
        {/* Restore never reuses the maximise motif: "this surface can be
            maximised" at rest, "give the column back" once it owns the screen. */}
        {focus === 'reasoning' ? <CloseFullscreenOutlinedIcon /> : <OpenInFullOutlinedIcon />}
      </IconButton>

      <IconButton
        data-testid="workbench-gutter-hide"
        size="small"
        aria-pressed={leftHidden}
        aria-label={
          leftHidden
            ? t('workbench.focusGutter.hideColumnLabel')
            : t('workbench.focusGutter.showColumnLabel')
        }
        title={
          leftHidden
            ? t('workbench.focusGutter.hideColumnLabel')
            : t('workbench.focusGutter.showColumnLabel')
        }
        onClick={toggleLeftHidden}
        sx={markStyle}
      >
        {/* The chevron points at where the column goes: left folds it out of the
            row, right brings it back. */}
        {leftHidden ? <ChevronRightOutlinedIcon /> : <ChevronLeftOutlinedIcon />}
      </IconButton>

      {/* The Live View of the reasoning timeline: the third control of the same
          strip and no strip of its own, because a pruned history must never take
          the switch away from the screen. The glyph *is* the state — the closed
          eye while the mode keeps only what the panel can hold (the default), the
          open one once the whole history is on screen. No count of what scrolled
          off is drawn, because a number that moves with every painted frame
          restyles the column's edge. */}
      <IconButton
        data-testid="workbench-gutter-live-view"
        size="small"
        disabled={busy}
        aria-pressed={liveView}
        aria-label={
          liveView
            ? t('workbench.focusGutter.liveWholeHistoryLabel')
            : t('workbench.focusGutter.liveKeepLabel')
        }
        title={
          busy
            ? t('workbench.focusGutter.liveLockedTitle')
            : liveView
              ? t('workbench.focusGutter.liveLeaveTitle')
              : t('workbench.focusGutter.liveOnTitle')
        }
        onClick={() => useChatStore.getState().toggleLiveView()}
        sx={markStyle}
      >
        {liveView ? <VisibilityOffOutlinedIcon /> : <VisibilityOutlinedIcon />}
      </IconButton>
    </Box>
  )
}

// The conversation's own strip: the thin column at the very right of the row,
// beside the conversation panel. It holds the maximise mark for that panel — the
// reasoning panel's maximise lives in the caret gutter — and below it the three
// marks that size the transcript's text. Never hidden by a state: like the caret
// column, it is where the way back lives.
export function ConversationGutter() {
  const { t } = useTranslation()
  const focus = useSessionStore((state) => focusOf(state))
  const maximised = focus === 'conversation'

  // The one live verdict, and whether there is a transcript to read.
  const busy = useChatStore((state) => state.busy())
  const empty = useChatStore((state) => state.messages.length === 0)

  const step = useSessionStore((state) => state.textSizeStep)
  const setTextSizeStep = useSessionStore((state) => state.setTextSizeStep)

  const lockTitle = busy
    ? t('workbench.focusGutter.textLockedBusyTitle')
    : t('workbench.focusGutter.textLockedEmptyTitle')
  const readable = !busy && !empty
  // A mark's title names why it is inert; the clamp is not a reason, so a mark at
  // the end of the ladder keeps the title of the action it would have performed.
  const say = (action: string, reason: string | null = null) =>
    !readable ? lockTitle : (reason ?? action)

  return (
    <Box
      data-testid="workbench-conversation-gutter"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 0.5,
      }}
    >
      <IconButton
        data-testid="workbench-gutter-conversation"
        size="small"
        aria-pressed={maximised}
        aria-label={
          maximised
            ? t('workbench.focusGutter.conversationRestoreLabel')
            : t('workbench.focusGutter.conversationMaximiseLabel')
        }
        title={
          maximised
            ? t('workbench.focusGutter.conversationRestoreTitle')
            : t('workbench.focusGutter.conversationMaximiseTitle')
        }
        onClick={() => useSessionStore.getState().toggleConversationFocus()}
        sx={markStyle}
      >
        {maximised ? <CloseFullscreenOutlinedIcon /> : <OpenInFullOutlinedIcon />}
      </IconButton>

      {/* These three are actions, not switches, so none of them carries an
          aria-pressed. A mark locked by the turn or by an empty transcript stays
          mounted in its place. */}
      <IconButton
        data-testid="workbench-gutter-text-bigger"
        size="small"
        disabled={!readable || stepAfter(step) === step}
        aria-label={t('workbench.focusGutter.textBiggerLabel')}
        title={say(t('workbench.focusGutter.textBiggerTitle'))}
        onClick={() => setTextSizeStep(stepAfter(step))}
        sx={markStyle}
      >
        <ZoomInOutlinedIcon />
      </IconButton>

      <IconButton
        data-testid="workbench-gutter-text-smaller"
        size="small"
        disabled={!readable || stepBefore(step) === step}
        aria-label={t('workbench.focusGutter.textSmallerLabel')}
        title={say(t('workbench.focusGutter.textSmallerTitle'))}
        onClick={() => setTextSizeStep(stepBefore(step))}
        sx={markStyle}
      >
        <ZoomOutOutlinedIcon />
      </IconButton>

      {/* The reset target is the ladder's default step, never the current one: no
          arrow glyph here, because a circular arrow is this app's destructive
          Restart elsewhere. */}
      <IconButton
        data-testid="workbench-gutter-text-reset"
        size="small"
        disabled={!readable || isDefaultStep(step)}
        aria-label={t('workbench.focusGutter.textResetLabel')}
        title={say(
          t('workbench.focusGutter.textResetTitle'),
          isDefaultStep(step) ? t('workbench.focusGutter.textAtDefaultTitle') : null,
        )}
        onClick={() => setTextSizeStep(TEXT_SIZE_DEFAULT_STEP)}
        sx={markStyle}
      >
        <FormatSizeOutlinedIcon />
      </IconButton>
    </Box>
  )
}
