import { expect, test } from '@playwright/test'

import {
  CARET_COLUMN,
  CONVERSATION,
  DOCK_RESIZER,
  FOCUS_GUTTER,
  GUTTER_FOCUS,
  GUTTER_HIDE,
  GUTTER_LIVE,
  LEFT_COLUMN,
  REASONING_PANEL,
  REASONING_SCROLLER,
  RIGHT_COLUMN,
  TOOLS_DOCK,
  openWorkBench,
} from './support/workbench'

// The WorkBench's focalisation, in the only layer that can answer "is it out of the
// flow?": jsdom reports a hidden column as present in the DOM, so what the unit
// suites pin there is the state and the display value it writes, and the geometry
// itself — the box a state hands the reasoning timeline, the height a dragged dock
// comes back at — is decided here.
//
// The strip's marks used to be font glyphs, which made this the only layer that
// could answer "is the mark actually drawn": jsdom loads no @font-face and measures
// no text. **That mechanism is gone.** Decision 3 moved the six marks to Material
// Icons, so the face they were subset from is retired and the two things this file
// used to assert about it — that each mark is one glyph of `JetBrains Mono Nerd
// Icons UI`, and that each is centred on its own *ink advance* — describe something
// that no longer exists.
//
// This is the intentional change the migration plan requires to be recorded, and
// the design system's icon section is that record: the spec is **rewritten to
// assert the behaviour**, not deleted. What is asserted now is that each control
// draws exactly one `SvgIcon`, that the three controls draw three different ones,
// that a state change draws a different one, and that the mark's box is centred in
// its control and on the column's centre line. The centring the retired face
// provided by subsetting the *Propo* variant is now provided by the `SvgIcon` being
// the flex item of its button — so the trap it guarded against (a mark whose ink
// hangs off its advance) cannot recur, and the assertion that catches a rule nudging
// a mark sideways still runs.
//
// Which icon was drawn is *not* asserted by name: `createSvgIcon` writes the
// Material name into `data-testid` only when `NODE_ENV !== 'production'`, so the
// built app this suite drives carries no such name. The path data is the one thing
// that distinguishes two icons in a production build, and the assertion is that two
// marks differ, never that one equals a spelled-out string — so a Material release
// redrawing an icon cannot break it.
//
// No LLM call and no streamed answer: the reasoning panel is rendered
// unconditionally, so every box below is measurable on a cold, empty WorkBench
// screen. A spec that waited for an answer would depend on the suite's model
// connection and turn flaky for reasons that have nothing to do with layout.
//
// The controls' accessible names belong to the app and are never typed here: they
// change with the state (the focus control reads "Show the reasoning only" until it
// is pressed, then "Restore the tool column"), so `pressControl` asks the DOM for
// the name the control carries *now* and clicks that name back through `getByLabel`.
// Which of the two stacked controls is meant is positional, because the stack is the
// design (focus on top, hide below, the Live View under both); the first case below
// asserts all three names exist and differ, so a renamed, duplicated or missing
// control fails there instead of silently pressing the wrong one here.

// `useSplitter`'s own key for the dock's dragged height. A storage key is not an
// accessible name: naming it here is how the spec can prove no state transition
// rewrote it.
const DOCK_SIZE_KEY = 'nojae:chatToolsColumn'

const TOP_CONTROL = 0
const LOWER_CONTROL = 1
// The third mark of the strip: the Live View of the reasoning timeline. Its name is
// not state-dependent, so it is the one control this spec may name.
const LIVE_CONTROL = 2

function control(page: import('@playwright/test').Page, index: number) {
  return page.locator(FOCUS_GUTTER).getByRole('button').nth(index)
}

async function pressControl(page: import('@playwright/test').Page, index: number): Promise<void> {
  const label = await control(page, index).getAttribute('aria-label')
  if (!label) throw new Error(`control ${index} carries no accessible name`)
  await page.getByLabel(label, { exact: true }).click()
}

async function boxOf(page: import('@playwright/test').Page, selector: string) {
  return page.locator(selector).boundingBox()
}

// A box, or null when the element is out of the flow — which in this app means
// `display: none`, the verdict the whole design rests on.
async function boxes(page: import('@playwright/test').Page, selectors: Record<string, string>) {
  const out: Record<string, Awaited<ReturnType<typeof boxOf>>> = {}
  for (const [name, selector] of Object.entries(selectors)) {
    out[name] = await boxOf(page, selector)
  }
  return out
}

/** The one `path` a mark draws, as its data. Two marks differ ⇒ two icons differ. */
function markPath(page: import('@playwright/test').Page, index: number) {
  return page
    .locator(FOCUS_GUTTER)
    .getByRole('button')
    .nth(index)
    .locator('svg path')
    .getAttribute('d')
}

test.describe('WorkBench focus layout: three states, one gutter', () => {
  test('normal: both columns in the flow, the gutter between them', async ({ page }) => {
    await openWorkBench(page)

    // The shell's three children in document order — a flex item, not an overlay,
    // read from the DOM the browser built: the left column, the caret column, the
    // right one.
    const children = await page
      .getByTestId('workbench-view')
      .evaluate((el) =>
        Array.from(el.children).map((child) => child.getAttribute('data-testid') ?? ''),
      )
    expect(children).toEqual(['workbench-left-column', 'workbench-caret', 'workbench-right-column'])

    // Every control is labelled, and their names come from the app — the spec only
    // checks they exist, are unique and reach a visible element. The strip is the
    // two focalisations plus the Live View under them.
    const names = await page
      .locator(FOCUS_GUTTER)
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label') ?? ''))
    expect(names).toHaveLength(3)
    expect(new Set(names).size, 'the controls are distinguishable').toBe(3)
    for (const name of names) {
      await expect(page.getByLabel(name, { exact: true })).toBeVisible()
    }

    // Everything measurable has a box: nothing is hidden in `normal`.
    const measured = await boxes(page, {
      left: LEFT_COLUMN,
      right: RIGHT_COLUMN,
      panel: REASONING_PANEL,
      dock: TOOLS_DOCK,
      gutter: FOCUS_GUTTER,
    })
    for (const [name, box] of Object.entries(measured)) {
      expect(box, `${name} is in the flow`).not.toBeNull()
      expect(box!.width, `${name} has a width`).toBeGreaterThan(0)
    }
  })

  test('reasoning: the conversation leaves the flow, the timeline owns the window', async ({
    page,
  }) => {
    await openWorkBench(page)
    const baseline = await boxes(page, { panel: REASONING_PANEL, gutter: FOCUS_GUTTER })

    await pressControl(page, TOP_CONTROL)
    await expect(page.locator(RIGHT_COLUMN)).toBeHidden()
    expect(await boxOf(page, RIGHT_COLUMN)).toBeNull()
    // The dock and its bar leave with it, or the timeline would gain width and
    // still lose its height to the dock's minimum.
    await expect(page.locator(TOOLS_DOCK)).toBeHidden()
    expect(await boxOf(page, TOOLS_DOCK)).toBeNull()

    // The maximised sketch: wider *and* taller than the baseline, the height being
    // the part a dock strip left behind would fail.
    const panel = await boxOf(page, REASONING_PANEL)
    expect(panel!.width, 'the timeline takes the row').toBeGreaterThan(baseline.panel!.width)
    expect(panel!.height, 'the timeline takes the column').toBeGreaterThan(baseline.panel!.height)

    // The way back is still on screen: the gutter is the one surface no state
    // hides, and both its controls stay clickable from inside the state.
    await expect(page.locator(FOCUS_GUTTER)).toBeVisible()
    for (const index of [TOP_CONTROL, LOWER_CONTROL]) {
      await expect(control(page, index)).toBeVisible()
      expect(await control(page, index).boundingBox()).not.toBeNull()
    }
  })

  test('the way back: the same control restores the baseline boxes', async ({ page }) => {
    await openWorkBench(page)
    const before = await boxes(page, {
      left: LEFT_COLUMN,
      right: RIGHT_COLUMN,
      panel: REASONING_PANEL,
      dock: TOOLS_DOCK,
    })

    await pressControl(page, TOP_CONTROL)
    await pressControl(page, TOP_CONTROL)

    const after = await boxes(page, {
      left: LEFT_COLUMN,
      right: RIGHT_COLUMN,
      panel: REASONING_PANEL,
      dock: TOOLS_DOCK,
    })
    for (const name of Object.keys(after)) {
      expect(after[name], `${name} is back in the flow`).not.toBeNull()
      // A pixel of slack: sub-pixel layout rounding, nothing else.
      expect(Math.abs(after[name]!.x - before[name]!.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(after[name]!.y - before[name]!.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(after[name]!.width - before[name]!.width)).toBeLessThanOrEqual(1)
      expect(Math.abs(after[name]!.height - before[name]!.height)).toBeLessThanOrEqual(1)
    }
  })

  // The strip is one column of marks, so the honest signal about it is measured
  // twice: each control fills the column's width, and the mark's own box sits on the
  // column's centre line *and* on its control's. The first half catches a rule that
  // nudges a control sideways; the second catches a mark that stopped being the flex
  // item and started hanging off its box — the failure the retired font used to
  // produce by other means. The column carries no width of its own, so the equality
  // below is what keeps it shrink-wrapped around the marks.
  test('the three controls share the column centre line, and each mark is centred', async ({
    page,
  }) => {
    await openWorkBench(page)

    const column = await boxOf(page, CARET_COLUMN)
    const centre = column!.x + column!.width / 2
    await expect(page.locator(FOCUS_GUTTER).getByRole('button')).toHaveCount(3)

    for (const index of [TOP_CONTROL, LOWER_CONTROL, LIVE_CONTROL]) {
      const box = await control(page, index).boundingBox()
      expect(box, `control ${index} is in the flow`).not.toBeNull()
      // Same width and same left edge: the controls fill the strip, so the three
      // are vertically aligned with each other.
      expect(Math.abs(box!.width - column!.width), `control ${index} width`).toBeLessThanOrEqual(1)
      expect(Math.abs(box!.x - column!.x), `control ${index} left edge`).toBeLessThanOrEqual(1)

      const mark = await page
        .locator(FOCUS_GUTTER)
        .getByRole('button')
        .nth(index)
        .locator('svg')
        .boundingBox()
      expect(mark, `control ${index} draws a mark`).not.toBeNull()
      // The mark's box is centred on the column's line, and on its own control's.
      const markCentre = mark!.x + mark!.width / 2
      expect(Math.abs(markCentre - centre), `control ${index} mark`).toBeLessThanOrEqual(1)
      const controlCentre = box!.x + box!.width / 2
      expect(
        Math.abs(markCentre - controlCentre),
        `control ${index} mark in its box`,
      ).toBeLessThanOrEqual(1)
      const vertical = Math.abs(mark!.y + mark!.height / 2 - (box!.y + box!.height / 2))
      expect(vertical, `control ${index} mark is vertically centred`).toBeLessThanOrEqual(1)
    }
  })

  test('conversation: the column leaves the flow and the same control reaches it', async ({
    page,
  }) => {
    await openWorkBench(page)
    const baseline = await boxes(page, {
      left: LEFT_COLUMN,
      conversation: CONVERSATION,
    })

    await pressControl(page, LOWER_CONTROL)
    await expect(page.locator(LEFT_COLUMN)).toBeHidden()
    expect(await boxOf(page, LEFT_COLUMN)).toBeNull()
    // The panel and the dock go with their column, without a rule of their own.
    expect(await boxOf(page, REASONING_PANEL)).toBeNull()
    expect(await boxOf(page, TOOLS_DOCK)).toBeNull()

    const conversation = await boxOf(page, CONVERSATION)
    expect(conversation!.width, 'the conversation takes the row').toBeGreaterThan(
      baseline.conversation!.width,
    )

    // The chevron that hid the column is still visible and still clickable once the
    // column is gone.
    await expect(control(page, LOWER_CONTROL)).toBeVisible()
    await pressControl(page, LOWER_CONTROL)

    const restored = await boxOf(page, LEFT_COLUMN)
    expect(restored).not.toBeNull()
    expect(Math.abs(restored!.x - baseline.left!.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(restored!.width - baseline.left!.width)).toBeLessThanOrEqual(1)
  })

  // The asymmetry a reload can show: `conversation` is a furnishing preference and
  // comes back; `reasoning` is a reading mode and does not — booting into it would
  // leave a screen with no composer.
  test('a reload keeps conversation, and drops reasoning', async ({ page }) => {
    await openWorkBench(page)

    await pressControl(page, LOWER_CONTROL)
    await expect(page.locator(LEFT_COLUMN)).toBeHidden()
    await page.reload()
    await expect(page.getByTestId('workbench-view')).toBeVisible()
    await expect(page.locator(LEFT_COLUMN)).toBeHidden()
    await expect(page.locator(GUTTER_HIDE)).toHaveAttribute('aria-pressed', 'true')

    await pressControl(page, LOWER_CONTROL)
    await pressControl(page, TOP_CONTROL)
    await expect(page.locator(RIGHT_COLUMN)).toBeHidden()
    await page.reload()
    await expect(page.getByTestId('workbench-view')).toBeVisible()
    await expect(page.locator(LEFT_COLUMN)).toBeVisible()
    await expect(page.locator(RIGHT_COLUMN)).toBeVisible()
    await expect(page.locator(GUTTER_FOCUS)).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator(GUTTER_HIDE)).toHaveAttribute('aria-pressed', 'false')
  })

  // The pair that says a state is a flag and not a size: the dock is given a height,
  // `reasoning` takes it out of the flow entirely, and it comes back at the height
  // it had — the dragged number never touched.
  //
  // The height is set through the bar's own keyboard contract (ArrowUp grows the
  // dock, `role="separator"`, one step per press) rather than a pointer drag: same
  // handler, same clamp, same write-through — and it does not depend on how fast the
  // mouse moves. The storage half of the same rule ("no state reads or writes it") is
  // `tests/chatLayoutFocus.test.tsx`; what is only visible here is that the
  // *rendered* height survives.
  test('a dock height given before reasoning comes back after it', async ({ page }) => {
    await openWorkBench(page)

    const beforeDrag = await boxOf(page, TOOLS_DOCK)
    expect(beforeDrag).not.toBeNull()

    // The bar, by role and scoped to the column that owns it: the composer column
    // carries a separator of its own, and its label is the app's to write — neither
    // is copied here.
    const bar = page.locator(LEFT_COLUMN).getByRole('separator')
    await expect(bar, 'exactly one bar sizes the left column').toHaveCount(1)
    await expect(bar, 'the left column carries its own bar').toBeVisible()
    await expect(page.locator(DOCK_RESIZER)).toBeVisible()
    await bar.focus()
    // Enough steps to clear the dock's default basis by a margin a rounding
    // difference cannot eat.
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press('ArrowUp')
    }

    const dragged = await boxOf(page, TOOLS_DOCK)
    expect(dragged!.height, 'the bar grew the dock').toBeGreaterThan(beforeDrag!.height)
    // The height is the splitter's own stored value, so the number below is the one
    // a state could in principle destroy.
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), DOCK_SIZE_KEY)
    expect(stored, 'the drag persisted').not.toBeNull()

    await pressControl(page, TOP_CONTROL)
    // Out of the flow, not resized: no box at all, and the same for its bar.
    expect(await boxOf(page, TOOLS_DOCK)).toBeNull()
    expect(await boxOf(page, DOCK_RESIZER)).toBeNull()
    expect(
      await page.evaluate((key) => window.localStorage.getItem(key), DOCK_SIZE_KEY),
      'reasoning did not touch the stored height',
    ).toBe(stored)

    await pressControl(page, TOP_CONTROL)
    const restored = await boxOf(page, TOOLS_DOCK)
    expect(restored).not.toBeNull()
    expect(Math.abs(restored!.height - dragged!.height)).toBeLessThanOrEqual(1)
    expect(await page.evaluate((key) => window.localStorage.getItem(key), DOCK_SIZE_KEY)).toBe(
      stored,
    )
  })

  // Live View's geometry, the half jsdom cannot see (see `tests/reasoningWindow.test.ts`
  // for the rule): in live mode the timeline's scroller must not offer a vertical bar
  // at all. The panel pins its scroll to its own bottom and prunes what leaves the
  // box, so a bar would only be a drag target able to pull the pruned head back and
  // leave the reader off the end of the flow. The computed value of the box is what
  // the layout answers, so no stream is needed: the rule lives on the scroller,
  // whatever is inside it.
  test('the Live View clips the timeline instead of scrolling it', async ({ page }) => {
    await openWorkBench(page)

    const scroller = page.locator(REASONING_SCROLLER)
    await expect(scroller).toHaveCount(1)
    const overflowY = () => scroller.evaluate((el) => getComputedStyle(el).overflowY)

    // On is the default: the panel paints only what its box holds, so the box clips
    // and no bar can appear — the reader cannot be taken off the bottom of the flow.
    await expect(page.locator(GUTTER_LIVE)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(overflowY).toBe('hidden')

    // The first click is the one that gives the whole history back: unbounded, so
    // the box scrolls again.
    await pressControl(page, LIVE_CONTROL)
    await expect(page.locator(GUTTER_LIVE)).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(overflowY).toBe('auto')

    await pressControl(page, LIVE_CONTROL)
    await expect(page.locator(GUTTER_LIVE)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(overflowY).toBe('hidden')
  })

  // All three controls are real `<button>`s, which is what makes them reachable
  // without a mouse — chrome the user hits repeatedly has to be.
  test('the keyboard drives the controls', async ({ page }) => {
    await openWorkBench(page)

    await control(page, TOP_CONTROL).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(RIGHT_COLUMN)).toBeHidden()
    await expect(page.locator(GUTTER_FOCUS)).toHaveAttribute('aria-pressed', 'true')

    await page.keyboard.press('Space')
    await expect(page.locator(RIGHT_COLUMN)).toBeVisible()
    await expect(page.locator(GUTTER_FOCUS)).toHaveAttribute('aria-pressed', 'false')

    await control(page, LOWER_CONTROL).focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(LEFT_COLUMN)).toBeHidden()

    await page.keyboard.press('Space')
    await expect(page.locator(LEFT_COLUMN)).toBeVisible()
    await expect(page.locator(GUTTER_HIDE)).toHaveAttribute('aria-pressed', 'false')
  })

  // The marks are Material `SvgIcon`s now, so what this case can answer — and what
  // it exists to answer — is that each control draws exactly one of them, that the
  // three say three different things, and that the focus control's mark follows the
  // state so "maximise" and "restore" are two marks and not one. The icon is
  // decoration: the button carries the name, and the svg is hidden from a reader.
  test('the strip marks are icons, and change with the state', async ({ page }) => {
    await openWorkBench(page)

    const buttons = page.locator(FOCUS_GUTTER).getByRole('button')
    await expect(buttons).toHaveCount(3)

    const paths: (string | null)[] = []
    for (const index of [TOP_CONTROL, LOWER_CONTROL, LIVE_CONTROL]) {
      const button = buttons.nth(index)
      const icons = button.locator('svg')
      await expect(icons, `control ${index} draws exactly one icon`).toHaveCount(1)
      // The icon is decoration: a screen reader gets the button's label, never a
      // character.
      await expect(icons.first()).toHaveAttribute('aria-hidden', 'true')
      await expect(icons.first()).toHaveAttribute('focusable', 'false')
      expect(await button.getAttribute('aria-label'), `control ${index} is named`).toBeTruthy()
      paths.push(await markPath(page, index))
    }

    // No mark is blank, and the three controls say three different things.
    for (const path of paths) expect(path, 'a mark draws a path').toBeTruthy()
    expect(new Set(paths).size, 'the three marks are three icons').toBe(3)

    // Nothing in the strip carries text: the retired mechanism stamped a code point
    // into the DOM, and a private-use one at that. An icon draws no character.
    expect((await page.locator(FOCUS_GUTTER).textContent()) ?? '').toBe('')

    // And the focus control's mark follows the state, so "maximise" and "restore"
    // are two marks and not one.
    await pressControl(page, TOP_CONTROL)
    expect(await markPath(page, TOP_CONTROL)).not.toBe(paths[TOP_CONTROL])
    // The other two did not move: a state changes one mark, not the strip.
    expect(await markPath(page, LOWER_CONTROL)).toBe(paths[LOWER_CONTROL])
    expect(await markPath(page, LIVE_CONTROL)).toBe(paths[LIVE_CONTROL])
  })
})
