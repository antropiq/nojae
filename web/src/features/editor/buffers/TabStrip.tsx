// The Editor's centre-top: one chip per open buffer, in the order they were opened.
//
// This is **not** a Material `Tabs` bar. `Tabs` fights the overflow behaviour this app
// needs: the strip has to scroll sideways under a vertical notch, once — and only
// once — its chips overflow it, and that rule lives in
// `shared/domain/tab-strip-wheel.ts`. The strip is a plain scrollable list with
// `role="tablist"`, and the chips are cells of it: a chip is a `div` wrapping buttons,
// because a button cannot contain another button.
//
// The chip's three parts, in order:
//
//   * the freshness marker — a button of its own, and *first*, so an ellipsised name
//     can never push it away. It is the way back to a conflict the user turned down:
//     the conflict lives on the record and is never lost, only un-shown.
//   * the name — the tab itself, carrying the dirty dot **before** the label so the dot
//     survives an ellipsis, and a visually hidden label for the two markers that carry
//     no text of their own.
//   * the × — every close gesture (the ×, the middle-click, Ctrl+W, the tree's
//     "Close") asks `requestCloseTab`, the one place that knows a dirty buffer cannot
//     be closed by a single gesture.
//
// The keyboard model is the one the tree and the app bar keep: a roving tabindex,
// ← → / Home / End, and the DOM focus following the selection.
//
// The two save affordances sit *beside* the scroller, not inside it: a button that
// scrolls away with the strip is a button the user cannot find.

import { useCallback, useEffect, useRef } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Box, IconButton, Stack, Tooltip } from '@mui/material'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined'
import PlaylistAddCheckOutlinedIcon from '@mui/icons-material/PlaylistAddCheckOutlined'

import { density } from '../../../app/theme/density'
import { trText, useTranslation } from '../../../shared/i18n'
import { dirtyCountOf } from '../../../shared/domain/editor-buffers'
import { scrollStripWithWheel } from '../../../shared/domain/tab-strip-wheel'
import { useEditorStore } from '../../../store/editor'
import {
  STALE_ARIA_KEYS,
  STALE_LABEL_KEYS,
  STALE_TITLE_KEYS,
  TAB_STRIP_MIN_HEIGHT,
  canSaveActive,
  closeLabelKey,
  isDirtyTab,
  saveAllTitle,
  saveButtonTitle,
  showSaveAll,
  staleMarkOf,
  stripTitleKey,
  tabId,
  tabStepIndex,
  tabTitle,
} from './tab-strip-rules'

export interface TabStripProps {
  /** The reverse link to the tree: a click on the chip that is *already* active
   * changes nothing in `active`, so the pane's own watcher cannot carry it — the
   * strip reveals that file's row itself. */
  onReveal?: (path: string) => void
}

export function TabStrip({ onReveal }: TabStripProps) {
  const { t } = useTranslation()
  const open = useEditorStore((state) => state.open)
  const active = useEditorStore((state) => state.active)
  const stripRef = useRef<HTMLDivElement>(null)

  const activeIndex = open.findIndex((item) => item.key === active)
  const dirtyCount = dirtyCountOf(open)

  // The wheel scrolls the strip sideways once its tabs overflow it — and cancels
  // nothing while they fit, so the pane under the pointer keeps its own vertical
  // scrolling. Bound by hand rather than as a React `onWheel`, because the handler
  // needs `passive: false` to be able to cancel the event, and a passive listener
  // cannot.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const onWheel = (event: WheelEvent) => scrollStripWithWheel(strip, event)
    strip.addEventListener('wheel', onWheel, { passive: false })
    return () => strip.removeEventListener('wheel', onWheel)
  }, [])

  const selectTab = useCallback(
    (key: string) => {
      useEditorStore.getState().focusTab(key)
      const record = useEditorStore.getState().recordForKey(key)
      if (record) onReveal?.(record.path)
    },
    [onReveal],
  )

  // The marker is the answer set reached a second time: focusing the chip and
  // re-stamping its conflict are one gesture.
  const raiseConflict = useCallback(
    (key: string) => {
      selectTab(key)
      useEditorStore.getState().raiseConflict(key)
    },
    [selectTab],
  )

  // ← → / Home / End move the *selection*, and the caret follows it. The chip is
  // looked up by id rather than by index arithmetic, so a chip that failed to render
  // cannot throw.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = tabStepIndex(event.key, activeIndex, open.length)
      if (target === null) return
      event.preventDefault()
      const record = open[target]
      if (!record) return
      selectTab(record.key)
      // The panel and its surface render on the next paint; the caret moves with them.
      requestAnimationFrame(() => {
        document.getElementById(tabId(target))?.focus()
      })
    },
    [activeIndex, open, selectTab],
  )

  const closeTab = useCallback((key: string) => {
    useEditorStore.getState().requestCloseTab(key)
  }, [])

  // The middle-click is the chip's second close gesture. `preventDefault` keeps the
  // browser's autoscroll (or its paste-on-middle-click) out of it.
  const onMiddleClick = useCallback(
    (event: MouseEvent, key: string) => {
      if (event.button !== 1) return
      event.preventDefault()
      closeTab(key)
    },
    [closeTab],
  )

  return (
    <Stack
      component="header"
      direction="row"
      data-testid="editor-area-head"
      sx={{
        alignItems: 'stretch',
        gap: 0.5,
        px: 0.5,
        minHeight: TAB_STRIP_MIN_HEIGHT,
        borderBottom: '1px solid',
        borderColor: 'divider',
        flex: '0 0 auto',
      }}
    >
      <Box
        ref={stripRef}
        component="div"
        role="tablist"
        aria-label={t('editor.area.stripAria')}
        data-testid="editor-tab-strip"
        title={t(stripTitleKey(dirtyCount), { count: dirtyCount })}
        onKeyDown={onKeyDown}
        sx={{
          display: 'flex',
          alignItems: 'stretch',
          gap: 0,
          // The strip fills the row's free width, so the save toolbar beside it stays
          // pinned to the right edge however many chips the strip holds.
          flex: '1 1 auto',
          minWidth: 0,
          // The chips are the strip's only content and they stretch to it, so the row
          // is exactly one chip tall. `overflowY: hidden` keeps the horizontal scroller
          // from adding a vertical one.
          overflowX: 'auto',
          overflowY: 'hidden',
          // The overflow hint, not chrome: a default scrollbar would steal a third of
          // the chip's height.
          scrollbarWidth: 'thin',
          scrollbarColor: 'var(--mui-palette-divider) transparent',
          '&::-webkit-scrollbar': { height: 4 },
          '&::-webkit-scrollbar-track': { background: 'none' },
          '&::-webkit-scrollbar-thumb': { borderRadius: 1, backgroundColor: 'divider' },
        }}
      >
        {open.map((record, index) => (
          <TabChip
            key={record.key}
            record={record}
            index={index}
            selected={record.key === active}
            onSelect={selectTab}
            onRaiseConflict={raiseConflict}
            onClose={closeTab}
            onMiddleClick={onMiddleClick}
          />
        ))}
      </Box>

      {/* The save toolbar: a fixed-width container beside the scroller, so it never
          scrolls away with the chips and never shifts as tabs come and go. */}
      <Stack
        direction="row"
        data-testid="editor-save-toolbar"
        sx={{ alignItems: 'center', gap: 0.25, flex: '0 0 auto' }}
      >
        <SaveButtons />
      </Stack>
    </Stack>
  )
}

/** One chip: the cell, and the buttons inside it. */
function TabChip({
  record,
  index,
  selected,
  onSelect,
  onRaiseConflict,
  onClose,
  onMiddleClick,
}: {
  record: Parameters<typeof tabTitle>[0]
  index: number
  selected: boolean
  onSelect: (key: string) => void
  onRaiseConflict: (key: string) => void
  onClose: (key: string) => void
  onMiddleClick: (event: MouseEvent, key: string) => void
}) {
  const { t } = useTranslation()
  const stale = staleMarkOf(record)
  const dirty = isDirtyTab(record)

  return (
    <Box
      component="div"
      data-testid="editor-tab"
      // The record's path, so a spec can reach the chip of a buffer that was moved or
      // re-pointed — the label shows the name, which a move leaves unchanged.
      data-path={record.path}
      title={tabTitle(record)}
      onMouseUp={(event) => onMiddleClick(event, record.key)}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        // The cell carries the strip's one gap; the chip's three buttons carry no
        // margin of their own, which is what keeps the name and the × centred in a
        // row this short.
        gap: 0.5,
        pl: 0.75,
        flex: '0 0 auto',
        // One fixed width for every chip, so the × lands at the same place on each
        // tab; a longer name is ellipsised and the chip's title carries it in full.
        width: '16ch',
        border: '1px solid',
        borderColor: 'divider',
        borderBottom: 0,
        borderRadius: 0,
        bgcolor: 'background.default',
        color: 'text.secondary',
        // Adjacent chips share one line rather than drawing two.
        '& + &': { borderLeft: 0 },
        // The tab is one clickable surface, so the hover feedback belongs to the cell
        // and the inner buttons stay transparent.
        '&:hover': { bgcolor: 'action.hover' },
        // An inset bar marks the selected chip: the strip clips horizontally, so a
        // border would move its neighbours.
        ...(selected ? { boxShadow: 'inset 0 2px 0 var(--mui-palette-primary-main)' } : {}),
      }}
    >
      {stale ? (
        <Box
          component="button"
          type="button"
          data-testid="editor-tab-stale"
          aria-label={t(STALE_ARIA_KEYS[stale])}
          title={t(STALE_TITLE_KEYS[stale])}
          onClick={() => onRaiseConflict(record.key)}
          sx={{
            flex: '0 0 auto',
            alignSelf: 'center',
            width: 9,
            height: 9,
            margin: 0,
            p: 0,
            border: '2px solid',
            borderColor: stale === 'deleted' ? 'error.main' : 'warning.main',
            borderRadius: '50%',
            background: 'none',
            cursor: 'pointer',
          }}
        />
      ) : null}

      <Box
        component="button"
        type="button"
        role="tab"
        id={tabId(index)}
        data-testid="editor-tab-name"
        aria-selected={selected}
        aria-controls="editor-pane"
        // The roving tabindex: only the selected chip is in the tab order.
        tabIndex={selected ? 0 : -1}
        onClick={() => onSelect(record.key)}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          flex: '1 1 auto',
          minWidth: 0,
          // The button takes the cell's full height. `align-self: stretch` states the
          // same intent as `height: 100%` without the content-box arithmetic that made
          // the button taller than the cell it lives in.
          alignSelf: 'stretch',
          margin: 0,
          p: 0,
          border: 0,
          borderRadius: 0,
          background: 'none',
          fontFamily: 'var(--mui-font-family-monospace)',
          fontSize: '0.75rem',
          lineHeight: 1,
          color: 'inherit',
          cursor: 'pointer',
          position: 'relative',
        }}
      >
        {dirty ? (
          <Box
            component="span"
            data-testid="editor-tab-dirty"
            aria-hidden="true"
            sx={{
              flex: '0 0 auto',
              width: 7,
              height: 7,
              borderRadius: '50%',
              bgcolor: 'text.primary',
            }}
          />
        ) : null}
        <Box
          component="span"
          data-testid="editor-tab-label"
          sx={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {record.name}
        </Box>
        {/* The two markers carry no text of their own, so their meaning rides in the
            chip's accessible name here. */}
        {dirty ? <HiddenLabel>{t('editor.area.unsavedLabel')}</HiddenLabel> : null}
        {stale ? <HiddenLabel>{t(STALE_LABEL_KEYS[stale])}</HiddenLabel> : null}
      </Box>

      <IconButton
        size="small"
        data-testid="editor-tab-close"
        aria-label={t(closeLabelKey(), { name: record.name })}
        title={t('editor.area.close')}
        onClick={() => onClose(record.key)}
        sx={{
          flex: '0 0 auto',
          alignSelf: 'stretch',
          // The same margin reset as the chip's other two buttons, named on the
          // buttons themselves rather than by a rule that reaches every control.
          margin: 0,
          borderRadius: 0,
          width: '1.4rem',
          // The × glyph's own line box must not be padded out by an inherited
          // line-height, or it is no longer centred in the cell.
          lineHeight: 1,
          color: 'inherit',
        }}
      >
        <CloseOutlinedIcon sx={{ fontSize: density.iconSize }} />
      </IconButton>
    </Box>
  )
}

/** The two save buttons, beside the scroller. Both are icon + title + aria-label, the
 * same shape as a chip's ×. Save-all appears only when there is more than one dirty
 * buffer: with one, the plain Save button *is* save-all. */
function SaveButtons() {
  const { t } = useTranslation()
  const open = useEditorStore((state) => state.open)
  const active = useEditorStore((state) => state.active)
  const record = open.find((item) => item.key === active) ?? null
  const dirtyCount = dirtyCountOf(open)
  const savable = canSaveActive(record)
  const saveTitle = saveButtonTitle(record)
  const saveAll = saveAllTitle(dirtyCount)

  return (
    <>
      <Tooltip title={trText(t, saveTitle)}>
        <span>
          <IconButton
            size="small"
            data-testid="editor-save"
            disabled={!savable}
            aria-label={t(savable ? 'editor.area.saveAria' : 'editor.area.saveNothingAria')}
            onClick={() => {
              if (active) void useEditorStore.getState().saveFile(active)
            }}
          >
            <SaveOutlinedIcon sx={{ fontSize: density.iconSize }} />
          </IconButton>
        </span>
      </Tooltip>
      {showSaveAll(dirtyCount) ? (
        <Tooltip title={trText(t, saveAll)}>
          <span>
            <IconButton
              size="small"
              data-testid="editor-save-all"
              aria-label={t('editor.area.saveAllAria')}
              onClick={() => void useEditorStore.getState().saveAllDirty()}
            >
              <PlaylistAddCheckOutlinedIcon sx={{ fontSize: density.iconSize }} />
            </IconButton>
          </span>
        </Tooltip>
      ) : null}
    </>
  )
}

/** The visually hidden pattern, once, for the labels only a screen reader reads. It
 * is positioned absolutely against its own chip — without that anchor the hidden box
 * is placed against the document and extends the page. */
function HiddenLabel({ children }: { children: string }) {
  return (
    <Box
      component="span"
      sx={{
        position: 'absolute',
        width: 1,
        height: 1,
        p: 0,
        m: -1,
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        whiteSpace: 'nowrap',
        border: 0,
      }}
    >
      {children}
    </Box>
  )
}
