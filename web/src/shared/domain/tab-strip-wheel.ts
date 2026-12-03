// Wheel-over-tab-strip scrolling: a vertical notch scrolls the strip sideways,
// but only once its tabs overflow it. While they fit there is nothing to
// scroll, so the event is left alone and the pane under the pointer keeps its
// own vertical scrolling.

/** The three numbers of a strip this helper reads — an `Element` satisfies it. */
export interface StripLike {
  scrollWidth: number
  clientWidth: number
  scrollLeft: number
}

/** The part of a wheel event this helper reads, so a test can hand it a plain object. */
export interface WheelLike {
  deltaX: number
  deltaY: number
  deltaMode: number
  preventDefault(): void
}

/**
 * Returns the pixels to add to the strip's `scrollLeft`, or null when the
 * caller must not consume the event at all.
 */
export function wheelScrollDelta(strip: StripLike | null, event: WheelLike): number | null {
  if (!strip || strip.scrollWidth <= strip.clientWidth) return null
  // A trackpad means sideways with `deltaX`, a mouse with the vertical notch:
  // take whichever axis moved more, so a diagonal gesture is read as its
  // dominant axis instead of the two being added.
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (!delta) return null
  // `deltaMode` counts the deltas in 0 = pixels, 1 = lines, 2 = pages. Firefox
  // reports lines, and reading 3 lines as 3 pixels makes the wheel feel dead
  // there, so each unit becomes pixels before scrolling.
  const unit = [1, 16, strip.clientWidth][event.deltaMode] ?? 1
  return delta * unit
}

// `passive: false` where this is registered is what lets the preventDefault
// run; without the cancel, a notch over the tabs would also scroll the page
// behind them.
export function scrollStripWithWheel(strip: StripLike | null, event: WheelLike): void {
  if (!strip) return
  const delta = wheelScrollDelta(strip, event)
  if (delta === null) return
  event.preventDefault()
  strip.scrollLeft += delta
}
