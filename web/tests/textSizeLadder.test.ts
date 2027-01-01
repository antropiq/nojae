import { describe, expect, it } from 'vitest'

import {
  TEXT_SIZE_DEFAULT_STEP,
  TEXT_SIZE_STEP_COUNT,
  TEXT_SIZE_STEP_OFFSET,
  clampStep,
  isDefaultStep,
  stepAfter,
  stepBefore,
  stepFromStored,
  textSizePx,
} from '../src/shared/domain/text-size-ladder'

// The conversation's text-size ladder, pinned where it is one decision. Every
// number here is measured against the DEFAULT step, never against a pixel the
// module was told: that is what keeps a hardcoded size from passing.

const LAST = TEXT_SIZE_STEP_COUNT - 1

describe('the ladder', () => {
  it('holds an odd number of steps with the default in the middle', () => {
    expect(TEXT_SIZE_STEP_COUNT).toBe(7)
    expect(TEXT_SIZE_DEFAULT_STEP).toBe(Math.floor(LAST / 2))
  })

  it('answers the base exactly on the default step, whatever the base is', () => {
    for (const base of [12, 14, 16, 18]) {
      expect(textSizePx(base, TEXT_SIZE_DEFAULT_STEP)).toBe(base)
    }
  })

  it('reaches three steps each way from the base', () => {
    const base = 14
    const reach = TEXT_SIZE_DEFAULT_STEP * TEXT_SIZE_STEP_OFFSET
    expect(textSizePx(base, 0)).toBe(base - reach)
    expect(textSizePx(base, LAST)).toBe(base + reach)
  })

  it('moves the whole ladder when the base moves', () => {
    // Every rung shifts by the same amount as the base does; the middle rung is
    // still exactly the app default, so no rung is pinned to a pixel.
    for (const base of [12, 16, 18]) {
      for (let step = 0; step <= LAST; step += 1) {
        expect(textSizePx(base, step)).toBe(textSizePx(14, step) + (base - 14))
      }
    }
  })

  it('spends one step worth of pixels per rung', () => {
    for (let step = 1; step <= LAST; step += 1) {
      expect(textSizePx(14, step) - textSizePx(14, step - 1)).toBe(TEXT_SIZE_STEP_OFFSET)
    }
  })
})

describe('clampStep', () => {
  it('holds a step inside the ladder', () => {
    for (let step = 0; step <= LAST; step += 1) {
      expect(clampStep(step)).toBe(step)
    }
    expect(clampStep(-5)).toBe(0)
    expect(clampStep(LAST + 1)).toBe(LAST)
    expect(clampStep(99)).toBe(LAST)
  })

  it('answers the default for anything that is not a whole step', () => {
    for (const raw of [Number.NaN, Number.POSITIVE_INFINITY, 3.5, -0.5]) {
      expect(clampStep(raw)).toBe(TEXT_SIZE_DEFAULT_STEP)
    }
  })
})

describe('stepBefore / stepAfter', () => {
  it('moves exactly one step in the middle of the ladder', () => {
    expect(stepAfter(TEXT_SIZE_DEFAULT_STEP)).toBe(TEXT_SIZE_DEFAULT_STEP + 1)
    expect(stepBefore(TEXT_SIZE_DEFAULT_STEP)).toBe(TEXT_SIZE_DEFAULT_STEP - 1)
  })

  it('answers the same step at either end', () => {
    expect(stepBefore(0)).toBe(0)
    expect(stepAfter(LAST)).toBe(LAST)
  })

  it('never leaves the ladder, even from a nonsense step', () => {
    for (const raw of [Number.NaN, -5, 99, 3.5]) {
      const step = clampStep(raw)
      expect(stepBefore(step)).toBeGreaterThanOrEqual(0)
      expect(stepAfter(step)).toBeLessThanOrEqual(LAST)
    }
  })
})

describe('isDefaultStep', () => {
  it('is true only on the reset target', () => {
    expect(isDefaultStep(TEXT_SIZE_DEFAULT_STEP)).toBe(true)
    expect(isDefaultStep(TEXT_SIZE_DEFAULT_STEP - 1)).toBe(false)
    expect(isDefaultStep(TEXT_SIZE_DEFAULT_STEP + 1)).toBe(false)
  })
})

describe('stepFromStored', () => {
  it('reads a stored step back', () => {
    for (let step = 0; step <= LAST; step += 1) {
      expect(stepFromStored(String(step))).toBe(step)
    }
  })

  it('answers the default for an unreadable stored value', () => {
    for (const raw of [null, '', '   ', 'abc', '3.5', '99', '-1']) {
      expect(stepFromStored(raw)).toBe(TEXT_SIZE_DEFAULT_STEP)
    }
  })

  it('never throws on a stored value of any shape', () => {
    for (const raw of ['+', '1e', 'NaN', 'Infinity', '{}']) {
      expect(() => stepFromStored(raw)).not.toThrow()
    }
  })
})
