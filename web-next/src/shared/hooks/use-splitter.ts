import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'

import { useSessionStore, type PanelSizeKey } from '../../store/session'

// Draggable splitter inside a two-pane shell, serving both the WorkBench's
// collapsible left column and the Editor's tree / pane / terminal split.
//
// `orientation` names the separator bar, as `aria-orientation` does, and with it
// which pane the drag measures:
//   'horizontal' (default) — the bar spans the shell; the pane *after* it (the
//   bottom one, `resizedRef`) grows upwards: ↑↓ keys, `row-resize` cursor.
//   'vertical' — the bar stands between the panes; the pane *before* it (the
//   left one, `resizedRef`) grows to the right: ←→ keys, `col-resize` cursor.
//
// The width lives in the session store, never in component state: the caret
// column and the Editor's splits read the same numbers, and the store is the one
// writer of the localStorage keys, so a reload restores them.
//
// `sizeVar` is the CSS custom property the size reaches the layout through, so a
// grid shell keeps naming its tracks in CSS instead of taking inline flex bases.

// A keyboard nudge, and the fraction of the shell it starts from when nothing
// has been dragged yet — roughly the untouched CSS ratio of each shell.
const KEYBOARD_STEP = 24
const DEFAULT_FRACTION = 1 / 5

export type SplitterOrientation = 'horizontal' | 'vertical'

/** A CSS custom property name, so a typo cannot silently target a real style. */
export type SizeVar = `--${string}`

/** The style object a shell carries while a size is set. */
export type ShellStyle = CSSProperties & { [property: SizeVar]: string }

/** What goes on the separator element, spread as-is. */
export type SplitterHandleProps = {
  role: 'separator'
  'aria-orientation': SplitterOrientation
  'aria-label': string
  'aria-valuenow': number | undefined
  tabIndex: 0
  style: { cursor: 'col-resize' | 'row-resize' }
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void
  onDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void
}

export interface SplitterOptions {
  /** The element the two panes live in — the box the clamps measure against. */
  shellRef: RefObject<HTMLElement | null>
  /** The pane the drag sizes. */
  resizedRef: RefObject<HTMLElement | null>
  /** Which panel this split is, and the key its width persists under. */
  sizeKey: PanelSizeKey
  orientation?: SplitterOrientation
  minResized?: number
  minOther?: number
  /** 0 = unbounded; 0.5 caps the pane at half the shell. */
  maxRatio?: number
  sizeVar?: SizeVar
  /** Names the bar for a screen reader. */
  ariaLabel?: string
}

function extent(el: HTMLElement | null, vertical: boolean): number {
  if (!el) return 0
  return vertical ? el.getBoundingClientRect().width : el.getBoundingClientRect().height
}

function shellExtent(shell: HTMLElement | null, vertical: boolean): number {
  if (!shell) return 0
  // The panes live inside the shell's padding, so the space they can be given
  // is the content box.
  const inside = vertical ? shell.clientWidth : shell.clientHeight
  const style = window.getComputedStyle(shell)
  const pad = vertical
    ? Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
    : Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
  return inside - (Number.isFinite(pad) ? pad : 0)
}

export function useSplitter({
  shellRef,
  resizedRef,
  sizeKey,
  orientation = 'horizontal',
  minResized = 96,
  minOther = 160,
  maxRatio = 0,
  sizeVar,
  ariaLabel = 'Resize panel',
}: SplitterOptions) {
  // A vertical bar measures width; a horizontal one measures height.
  const vertical = orientation === 'vertical'

  const size = useSessionStore((state) => state.panelSizes[sizeKey])
  const setPanelSize = useSessionStore((state) => state.setPanelSize)

  const [dragging, setDragging] = useState(false)
  const startCoord = useRef(0)
  const startSize = useRef(0)

  const clamp = useCallback(
    (value: number) => {
      // A hidden shell answers <= 0 (no layout at all): nothing to clamp against.
      const box = shellExtent(shellRef.current, vertical)
      const available = box > 0 ? box : Number.POSITIVE_INFINITY
      let max = Math.max(minResized, available - minOther)
      if (maxRatio > 0) max = Math.min(max, available * maxRatio)
      return Math.min(Math.max(value, minResized), max)
    },
    [shellRef, vertical, minResized, minOther, maxRatio],
  )

  const apply = useCallback(
    (value: number) => setPanelSize(sizeKey, clamp(value)),
    [setPanelSize, sizeKey, clamp],
  )

  // Grid shells take the size as a custom property on the shell itself, so the
  // template keeps naming its tracks; flex shells get the basis pair instead.
  const shellStyle: ShellStyle | undefined =
    size !== undefined && sizeVar ? { [sizeVar]: `${size}px` } : undefined
  const sizedPaneStyle = sizeVar || size === undefined ? undefined : { flex: `0 0 ${size}px` }
  const otherPaneStyle = sizeVar || size === undefined ? undefined : { flex: '1 1 auto' }

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const resized = resizedRef.current
    if (!resized) return
    event.preventDefault()
    setDragging(true)
    startCoord.current = vertical ? event.clientX : event.clientY
    startSize.current = extent(resized, vertical)
    // The bar keeps the drag even when the pointer leaves it. jsdom has no
    // pointer capture, so the call is guarded rather than assumed.
    const bar = event.currentTarget
    if (typeof bar.setPointerCapture === 'function') bar.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragging) return
    const coord = vertical ? event.clientX : event.clientY
    // The bottom pane grows towards the shell's origin, the left pane away from
    // it — the sign is all that differs between the two orientations.
    const delta = coord - startCoord.current
    apply(vertical ? startSize.current + delta : startSize.current - delta)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragging) return
    setDragging(false)
    const bar = event.currentTarget
    if (typeof bar.hasPointerCapture === 'function' && bar.hasPointerCapture(event.pointerId)) {
      bar.releasePointerCapture(event.pointerId)
    }
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const growKey = vertical ? 'ArrowRight' : 'ArrowUp'
    const shrinkKey = vertical ? 'ArrowLeft' : 'ArrowDown'
    if (event.key === growKey || event.key === shrinkKey) {
      event.preventDefault()
      const step = event.key === growKey ? KEYBOARD_STEP : -KEYBOARD_STEP
      // With nothing dragged yet, start from the shell's own CSS default.
      const current =
        size ?? Math.max(shellExtent(shellRef.current, vertical) * DEFAULT_FRACTION, minResized)
      apply(current + step)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setPanelSize(sizeKey, null)
    }
  }

  // Double-click puts the shell's own CSS default back.
  const onDoubleClick = (_event: ReactMouseEvent<HTMLElement>) => {
    setPanelSize(sizeKey, null)
  }

  // A ResizeObserver catches window resizes and the moment the shell gains
  // layout again when its view becomes visible — no resize event fires for the
  // latter, and the first callback doubles as the initial check.
  useEffect(() => {
    const shell = shellRef.current

    function onResize() {
      // Read the width from the store, so the handler never closes over a stale
      // one. While the shell is hidden it has no layout and its extent is 0:
      // clamping a restored size against a zero-size shell collapses it to the
      // minimum, which is what made a saved split look lost after a refresh.
      const current = useSessionStore.getState().panelSizes[sizeKey]
      if (current === undefined || shellExtent(shell, vertical) <= 0) return
      setPanelSize(sizeKey, clamp(current))
    }

    if (typeof ResizeObserver !== 'undefined' && shell) {
      const observer = new ResizeObserver(onResize)
      observer.observe(shell)
      return () => observer.disconnect()
    }

    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [shellRef, vertical, clamp, setPanelSize, sizeKey])

  // Spread onto the separator element.
  const handleProps: SplitterHandleProps = {
    role: 'separator',
    'aria-orientation': orientation,
    'aria-label': ariaLabel,
    'aria-valuenow': size,
    tabIndex: 0,
    style: { cursor: vertical ? 'col-resize' : 'row-resize' },
    onPointerDown,
    onPointerMove,
    onPointerUp,
    // A cancelled pointer (a touch gesture the OS takes over) ends the drag the
    // same way: left armed, the next move would resize without a button held.
    onPointerCancel: onPointerUp,
    onKeyDown,
    onDoubleClick,
  }

  return { dragging, size, shellStyle, sizedPaneStyle, otherPaneStyle, handleProps }
}
