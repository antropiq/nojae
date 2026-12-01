// The bullet row's drawing rules, kept apart from the component that draws them.
//
// A bullet is a row of nojae's settings store, so the row count is the store's and
// nothing here invents slots. The number a bullet is drawn with is its **position**:
// the id is what a write addresses a row by and never changes, while the position is
// what the user sees, and it moves when a bullet before it is deleted.
//
// The one colour named here is the client's own drawing rule: an *empty* bullet is
// drawn gray whatever colour its row carries. The colour a new bullet starts with is
// the store's, from the read's `caps`, and that number is FE-45's to read.

/** The tooltip's preview cap; the full text stays in the store. */
export const BULLET_TOOLTIP_MAX_CHARS = 150

/** A bullet as the store holds it. */
export interface Bullet {
  id: number
  color: string
  content: string
}

/** An empty bullet is always drawn the client's gray, whatever colour its row carries. */
export const EMPTY_BULLET_COLOR = 'action.disabledBackground'

/** The number a bullet is drawn with: its position, not its id. */
export function bulletNumber(index: number): number {
  return index + 1
}

export function isFilled(bullet: Bullet | undefined): boolean {
  return !!bullet && bullet.content !== ''
}

/**
 * Black or white number by background luminance (ITU-R BT.601 luma), so the number
 * stays readable whatever colour the user chose.
 */
export function bulletTextColor(color: string): string {
  const hex = color.replace('#', '')
  if (hex.length !== 6) return '#ffffff'
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#ffffff'
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#000000' : '#ffffff'
}

/** The tooltip's preview, capped. An empty bullet has nothing to preview. */
export function bulletTooltip(bullet: Bullet): string | undefined {
  if (!isFilled(bullet)) return undefined
  return bullet.content.length > BULLET_TOOLTIP_MAX_CHARS
    ? `${bullet.content.slice(0, BULLET_TOOLTIP_MAX_CHARS)}…`
    : bullet.content
}
