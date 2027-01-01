// The conversation's text-size ladder, in one place.
//
// The steps are OFFSETS from the theme's base font size, never fixed pixels: the
// middle step means "exactly the app's default" whatever that default happens to
// be, so a theme that moves its base moves the whole ladder with it. Nothing
// here knows today's base.
//
// Pure, so the arithmetic is testable without a DOM and no component holds a
// number of its own.

/** How many steps the ladder holds. */
export const TEXT_SIZE_STEP_COUNT = 7

/** The middle step: the app's default size and the reset target. */
export const TEXT_SIZE_DEFAULT_STEP = 3

/** Pixels one step is worth. */
export const TEXT_SIZE_STEP_OFFSET = 2

/** The pixel size a step means for a given base. */
export function textSizePx(base: number, step: number): number {
  return base + (step - TEXT_SIZE_DEFAULT_STEP) * TEXT_SIZE_STEP_OFFSET
}

/**
 * A usable step from anything: out of range is clamped into the ladder, while a
 * value that is not a whole number is nonsense rather than a place on the ladder
 * and answers the default.
 */
export function clampStep(step: number): number {
  if (!Number.isFinite(step) || !Number.isInteger(step)) return TEXT_SIZE_DEFAULT_STEP
  return Math.min(Math.max(step, 0), TEXT_SIZE_STEP_COUNT - 1)
}

/** One step down, held at the smallest. */
export function stepBefore(step: number): number {
  return Math.max(0, clampStep(step) - 1)
}

/** One step up, held at the largest. */
export function stepAfter(step: number): number {
  return Math.min(TEXT_SIZE_STEP_COUNT - 1, clampStep(step) + 1)
}

/** True on the default step, which is the one time the reset does nothing. */
export function isDefaultStep(step: number): boolean {
  return step === TEXT_SIZE_DEFAULT_STEP
}

/**
 * The defensive read of a stored step: anything unreadable — no key at all, or a
 * value outside the ladder — answers the default rather than a step this build
 * has no mark for.
 */
export function stepFromStored(raw: string | null): number {
  if (raw === null || raw.trim() === '') return TEXT_SIZE_DEFAULT_STEP
  const step = Number(raw)
  if (!Number.isInteger(step) || step < 0 || step > TEXT_SIZE_STEP_COUNT - 1) {
    return TEXT_SIZE_DEFAULT_STEP
  }
  return step
}
