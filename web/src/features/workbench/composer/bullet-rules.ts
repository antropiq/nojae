// The bullet row's drawing rules, kept apart from the component that draws them.
//
// A bullet is a row of nojae's settings store, so the row count is the store's and
// nothing here invents slots. The number a bullet is drawn with is its **position**:
// the id is what a write addresses a row by and never changes, while the position is
// what the user sees, and it moves when a bullet before it is deleted.
//
// The one colour the client owns is its own drawing rule: an *empty* bullet is drawn
// gray whatever colour its row carries. That gray is read from the theme rather than
// spelled here, so the later palette refinement stays a theme edit. The colour a
// **new** bullet starts with is the store's, from the read's `caps`.

import type { Theme } from '@mui/material/styles'

/** The tooltip's preview cap; the full text stays in the store. */
export const BULLET_TOOLTIP_MAX_CHARS = 150

/** A bullet as the store holds it. */
export interface Bullet {
  id: number
  color: string
  content: string
}

/**
 * The client's own gray, read off the theme: what an empty bullet is drawn with,
 * and what a new bullet starts on while the read has answered no colour.
 *
 * No hex belongs in this tree — the store's colours are data, and this one is the
 * client's drawing rule.
 */
export function clientGray(palette: Theme['palette']): string {
  return palette.grey[600]
}

/** The number a bullet is drawn with: its position, not its id. */
export function bulletNumber(index: number): number {
  return index + 1
}

export function isFilled(bullet: Bullet | undefined): boolean {
  return !!bullet && bullet.content !== ''
}

/**
 * The colour a bullet is drawn with: the row's own once it holds text, the
 * client's gray while it is empty. The stored colour is kept but ignored until
 * content comes back.
 */
export function bulletColor(bullet: Bullet, emptyColor: string): string {
  return isFilled(bullet) ? bullet.color : emptyColor
}

/**
 * Black or white number by background luminance (ITU-R BT.601 luma), so the number
 * stays readable whatever colour the bullet is drawn with.
 *
 * It is asked about the colour that is **drawn**, not about the row's colour: an
 * empty bullet's number sits on the client's gray, not on a colour nobody sees.
 * The answer is a theme path, never a hex, so the two inks come from the palette.
 */
export function bulletTextColor(color: string): 'common.black' | 'common.white' {
  const hex = color.replace('#', '')
  if (hex.length !== 6) return 'common.white'
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return 'common.white'
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? 'common.black' : 'common.white'
}

/** The tooltip's preview, capped. An empty bullet has nothing to preview. */
export function bulletTooltip(bullet: Bullet): string | undefined {
  if (!isFilled(bullet)) return undefined
  return bullet.content.length > BULLET_TOOLTIP_MAX_CHARS
    ? `${bullet.content.slice(0, BULLET_TOOLTIP_MAX_CHARS)}…`
    : bullet.content
}
