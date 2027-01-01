// The reasoning panel: the chronology of everything the conversation on the
// right does NOT show — the model's streamed thinking and the tool-call badges,
// in the order the backend emitted them (reasoning → calls → next round's
// reasoning…). It is append-only, which is what makes an entry's key stable.
//
// Two things make a long stream affordable, and both are already ported: the
// line cut (`shared/domain/reasoning-lines.ts`) and the Live View window
// (`shared/domain/reasoning-window.ts`). This component owns neither — it owns
// the two measurements they need (the cut width in columns, the box's height in
// rows) and the painting of the result.
//
// Only the *painting* is capped. `block.text` stays the source of truth for
// saving and reloading a session, so what leaves the panel is screen, never
// bytes, and a reloaded session paints its rows whole. The window is render
// state, held here and not in the messages.
//
// The box is measured in rows once per inference and then frozen: it can change
// under the panel mid-flux (the screen focalised, the composer dragged, the dock
// folded) and a window following it would prune or resurrect whole blocks under
// the reader's eyes. That is also why the dock's fold and the Live View's switch
// are locked while a reply streams.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Stack } from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { MIN_BUDGET, TAB_WIDTH } from '../../../shared/domain/reasoning-lines'
import { boxCapacity } from '../../../shared/domain/reasoning-window'
import { useAutoScroll } from '../../../shared/hooks/use-auto-scroll'
import { useChatStore } from '../../../store/chat'
import { GaugeBar } from '../stats/GaugeBar'
import { ReasoningLine } from './ReasoningLine'
import { ToolBadge } from './ToolBadge'
import { pruneRowCaches, timelineOf, windowOf } from './timeline'

// A floor so a font that measures oddly (or a dock folded to nothing) cannot
// reduce the panel to a sliver; a ceiling so the timeline stays bounded whatever
// the box's height is.
export const LIVE_MIN_ROWS = 8
const LIVE_MAX_ROWS = 400

// The panel's own flex floor. The dock splitter's `minOther` is 200 px and this
// is the 160 px inside it — the two must agree about how small the timeline may
// get, or the clamp and the floor disagree and the column overflows. The
// derivation of 200 is in `WorkBenchView.tsx`, where the clamp lives.
const TIMELINE_MIN_HEIGHT = 160

// Long probe on purpose: one advance width measured over 100 characters divides
// away the sub-pixel error of a single glyph, keeping the cut width exact enough
// that no row wraps by one character too few.
const MEASURE_CHARS = 'x'.repeat(100)
// One character, for the row's own height, measured the same way by the window:
// the row's height is the font's line box whatever the row holds.
const MEASURE_ROW = 'x'

export function ReasoningPanel() {
  const { t } = useTranslation()
  const transcript = useChatStore((state) => state.messages)
  const liveView = useChatStore((state) => state.liveView)
  const busy = useChatStore((state) => state.busy())

  const scrollerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const measureRef = useRef<HTMLLIElement>(null)

  // Rows of the box the timeline may cost. 0 = never measured, which reads as
  // "no window" rather than as a window of nothing.
  const [windowRows, setWindowRows] = useState(0)
  // The same number, frozen for one inference, so no box change mid-flux can
  // prune or resurrect blocks under the reader's eyes.
  const [pinned, setPinned] = useState({ busy: false, rows: 0 })
  // The cut width, in columns.
  const [budget, setBudget] = useState(MIN_BUDGET)

  // The window of one inference is decided as the reply starts, from the box the
  // panel had at rest — the box it has, since at rest the window follows it and a
  // reply never resizes it. Deciding it there rather than at the first painted row
  // keeps the first frame of thinking from painting a whole long timeline and
  // pruning it after. Releasing it when the reply ends returns the switch to use.
  //
  // Adjusted while rendering rather than from an effect: the value the panel
  // paints this frame is the one the transition decided, and an effect would
  // paint one frame at the unfrozen size first.
  if (pinned.busy !== busy) {
    setPinned({ busy, rows: busy ? windowRows : 0 })
  }

  // The cut width, in columns: the panel is monospace, so one column has one
  // advance width and the row count is arithmetic. Both numbers are read off the
  // elements, never assumed, because both belong to the theme.
  useEffect(() => {
    const host = measureRef.current
    if (!host) return

    function remeasure() {
      const el = measureRef.current
      const probe = el?.firstElementChild
      if (!el || !probe) return
      const advance = probe.getBoundingClientRect().width / probe.textContent.length
      const columns = advance > 0 ? Math.floor(el.clientWidth / advance) : 0
      const next = Math.max(MIN_BUDGET, columns)
      setBudget((current) => (current === next ? current : next))
    }

    remeasure()
    // Observe the row host itself, not the scroller: its content box is the width
    // a reasoning row really gets, so this also fires when a scrollbar appears
    // and steals a few columns.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(remeasure)
    observer.observe(host)
    // A webfont swapping in changes the advance width without changing any box,
    // so it needs its own nudge — otherwise the column count stays the fallback
    // font's.
    const fonts = document.fonts
    if (fonts) void fonts.ready.then(remeasure)
    return () => observer.disconnect()
  }, [])

  // Rows of the box the timeline costs. The scroller gives the box's height, the
  // list its padding and the row its own height. Only the bottom padding is
  // subtracted — the scroll is pinned to the bottom, so that padding is always
  // inside the box while the top one sits above the top edge.
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return

    function measure() {
      const box = scrollerRef.current
      const strip = listRef.current
      if (!box || !strip) return
      const row = strip.querySelector('[data-reasoning-row="measure"]')
      if (!row) return // no list laid out (a headless host): no box to fill
      const style = window.getComputedStyle(strip)
      const pad = Number.parseFloat(style.paddingBottom || '0')
      const inside = box.clientHeight - (Number.isFinite(pad) ? pad : 0)
      const capacity = boxCapacity({ inside, rowHeight: row.getBoundingClientRect().height })
      if (!capacity) return
      const rows = Math.min(LIVE_MAX_ROWS, Math.max(LIVE_MIN_ROWS, capacity))
      setWindowRows((current) => (current === rows ? current : rows))
    }

    // At rest the window follows the box, so a folded dock or a focalised screen
    // resizes it before the next inference measures. A ResizeObserver callback is
    // the layout's own notification, so the box read there is settled and forces
    // no reflow. Mid-inference the window is frozen, whatever moved.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (useChatStore.getState().busy()) return
      measure()
    })
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scrollerRef])

  const entries = useMemo(() => timelineOf(transcript), [transcript])

  // The window's budget in rows: the whole timeline when the mode is off, the
  // frozen number while a reply streams, and the box's own count at rest. A 0
  // (never measured) reads as "no window", never as a window of nothing.
  const capacity = !liveView
    ? Number.POSITIVE_INFINITY
    : (busy ? pinned.rows : windowRows) || Number.POSITIVE_INFINITY

  // The rows of every flow, cut incrementally from each flow's own cache, then
  // the window's slice of them. `dropped` is deliberately never read here: the
  // mode says nothing about what left the screen — the eye reads it off the caret
  // column's own glyph, and a count of removed rows would restyle the strip on
  // every painted frame.
  const view = useMemo(() => windowOf(entries, capacity, budget), [entries, budget, capacity])

  // A flow that left the thread (Restart, the edit gesture) takes its row cache
  // with it, so the cache cannot outlive the conversation it describes.
  useEffect(() => {
    pruneRowCaches(entries)
  }, [entries])

  // The scroller is pinned to its bottom as the timeline grows, which is what
  // keeps the window's tail and the reader's eye together on their own.
  const { onScroll } = useAutoScroll(scrollerRef, view)

  return (
    <Box
      data-testid="reasoning-panel"
      aria-label={t('workbench.reasoning.panelLabel')}
      sx={{
        flex: '1 1 0',
        minHeight: TIMELINE_MIN_HEIGHT,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
      }}
    >
      <Box
        ref={scrollerRef}
        data-testid="reasoning-scroller"
        onScroll={onScroll}
        // Live View on: the panel paints only the rows its box can hold and the
        // scroll is pinned to its bottom, so there is nothing above the top to
        // scroll back to — a bar would only let the reader drag the pruned head
        // into view and end up off the bottom of the thinking.
        sx={{
          flex: '1 1 auto',
          minHeight: 0,
          overflowY: liveView ? 'hidden' : 'auto',
          overscrollBehavior: 'contain',
        }}
      >
        <Box
          ref={listRef}
          component="ul"
          sx={{
            m: 0,
            p: 1,
            listStyle: 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: 0.5,
            fontFamily: 'mono.fontFamily',
            fontSize: '0.8rem',
            lineHeight: 1.45,
            color: 'text.secondary',
            // The tab advance the column budget counts with: this must stay equal
            // to `TAB_WIDTH` in `shared/domain/reasoning-lines.ts`, or the row
            // count drifts from the rows that are painted.
            tabSize: TAB_WIDTH,
          }}
        >
          {view.units.map((unit) =>
            unit.block.block.kind === 'tool' ? (
              // Keyed by the entry's place in emission order, which never moves:
              // a sliding window takes units out at one end only, and the ones
              // still on screen keep their nodes.
              <ToolBadge key={unit.id} tool={unit.block.block.tool} />
            ) : (
              <Box key={unit.id} component="li" sx={{ m: 0, p: 0, minWidth: 0 }}>
                {(unit.rows ?? []).map((row, index) => (
                  <ReasoningLine key={index} text={row} />
                ))}
              </Box>
            ),
          )}
          {/* Zero-height measuring row, last so it cannot shift any content: it
              sits in the list's content box, so its width is the width available
              to a reasoning row, and the probe inside gives the font's advance
              width. The second span is one real row, for the Live View's window:
              the row's height belongs to the theme and cannot be known before
              the first row is painted. */}
          <Box
            ref={measureRef}
            component="li"
            aria-hidden="true"
            sx={{
              height: 0,
              // It is the list's last item, so the list's gap would still put a
              // blank line under it: the offset takes that gap back.
              mt: -0.5,
              overflow: 'hidden',
              visibility: 'hidden',
              pointerEvents: 'none',
              lineHeight: 0,
            }}
          >
            {/* `nowrap` is load-bearing: without it the probe would wrap to the
                host's width and report that width instead of its own. */}
            <Box component="span" sx={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
              {MEASURE_CHARS}
            </Box>
            <Box component="span">
              <Box
                component="span"
                data-reasoning-row="measure"
                sx={{
                  display: 'block',
                  height: '1.45em',
                  whiteSpace: 'pre',
                  overflow: 'hidden',
                }}
              >
                {MEASURE_ROW}
              </Box>
            </Box>
          </Box>
        </Box>
      </Box>

      <IterationGauge />
    </Box>
  )
}

// The gauge's place is here — the tool-loop position of the current reply, read
// off the `tool_call` frames the server reports. The gauge itself is a meter, and
// the meters are the stats folder's.
function IterationGauge() {
  const { t } = useTranslation()
  const messages = useChatStore((state) => state.messages)
  // Walked backwards without copying the transcript: this re-runs on every
  // published frame while a reply streams.
  let iteration = 0
  let max = 0
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message?.role === 'assistant') {
      iteration = message.mcpIteration
      max = message.mcpMax
      break
    }
  }
  return (
    <Stack
      sx={{
        flex: 'none',
        px: 0.75,
        py: 0.5,
        borderTop: '1px solid',
        borderColor: 'divider',
      }}
    >
      <GaugeBar
        value={iteration}
        max={max}
        label={t('workbench.reasoning.iterationTitle')}
        caption={t('workbench.reasoning.iterationCaption', {
          title: t('workbench.reasoning.iterationTitle'),
        })}
      />
    </Stack>
  )
}
