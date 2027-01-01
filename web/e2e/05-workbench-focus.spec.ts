import { expect, test } from '@playwright/test'

import {
  COMPOSER,
  CONVERSATION,
  CONVERSATION_CARET,
  DOCK_RESIZER,
  FOCUS_GUTTER,
  GUTTER_CONVERSATION,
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
// suites pin there is the state, and whether an element really left the flow is
// decided here.
//
// What the strip's marks are asked is behavioural: each control draws exactly one
// `SvgIcon`, the three draw three different ones, and a state change draws a
// different one. Their sizes and centring are not pinned.
//
// Which icon was drawn is *not* asserted by name: `createSvgIcon` writes the
// Material name into `data-testid` only when `NODE_ENV !== 'production'`, so the
// built app this suite drives carries no such name. The path data is the one thing
// that distinguishes two icons in a production build, and the assertion is that two
// marks differ, never that one equals a spelled-out string — so a Material release
// redrawing an icon cannot break it.
//
// No LLM call and no streamed answer: the reasoning panel is rendered
// unconditionally, so the states below are reachable on a cold, empty WorkBench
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

// The focus strip's own three marks, in the order it draws them. The
// conversation's maximise mark is no longer among them: it lives in its own
// column at the very right of the row.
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

    // The shell: the status strip first, then the row holding the three flex items
    // in document order — the left column, the caret column, the right one — read
    // from the DOM the browser built, not an overlay.
    const shell = await page.getByTestId('workbench-view').evaluate((el, rowSelector) => {
      const testid = (child: Element) => child.getAttribute('data-testid') ?? ''
      const row = el.querySelector(rowSelector)?.parentElement
      return {
        first: el.firstElementChild ? testid(el.firstElementChild) : '',
        row: row ? Array.from(row.children).map((child) => testid(child) || '(unlabelled)') : [],
      }
    }, LEFT_COLUMN)
    expect(shell.first, 'the status strip spans the columns').toBe('workbench-status-bar')
    expect(shell.row, 'the columns and the two strips are flex items of one row').toEqual([
      'workbench-left-column',
      'workbench-caret',
      'workbench-right-column',
      'workbench-conversation-caret',
    ])

    // Every control is labelled, and their names come from the app — the spec only
    // checks they exist, are unique and reach a visible element. The strip is the
    // two focalisations plus the Live View under them, and the conversation's
    // maximise mark sits in its own column at the very right.
    const names = await page
      .locator(FOCUS_GUTTER)
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label') ?? ''))
    expect(names).toHaveLength(3)
    expect(new Set(names).size, 'the controls are distinguishable').toBe(3)
    for (const name of names) {
      await expect(page.getByLabel(name, { exact: true })).toBeVisible()
    }
    await expect(page.locator(GUTTER_CONVERSATION)).toBeVisible()
    await expect(
      page.getByLabel((await page.locator(GUTTER_CONVERSATION).getAttribute('aria-label')) ?? '', {
        exact: true,
      }),
    ).toBeVisible()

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
    }
  })

  test('reasoning: the conversation leaves the flow, the timeline owns the window', async ({
    page,
  }) => {
    await openWorkBench(page)

    await pressControl(page, TOP_CONTROL)
    await expect(page.locator(RIGHT_COLUMN)).toBeHidden()
    expect(await boxOf(page, RIGHT_COLUMN)).toBeNull()
    // The dock and its bar leave with it.
    await expect(page.locator(TOOLS_DOCK)).toBeHidden()
    expect(await boxOf(page, TOOLS_DOCK)).toBeNull()
    // The conversation's maximise column leaves too: it serves a panel that is
    // out of the flow.
    expect(await boxOf(page, CONVERSATION_CARET)).toBeNull()

    // The timeline itself stays in the flow.
    expect(await boxOf(page, REASONING_PANEL)).not.toBeNull()

    // The way back is still on screen: the gutter is the one surface no state
    // hides, and both its controls stay clickable from inside the state.
    await expect(page.locator(FOCUS_GUTTER)).toBeVisible()
    for (const index of [TOP_CONTROL, LOWER_CONTROL]) {
      await expect(control(page, index)).toBeVisible()
      expect(await control(page, index).boundingBox()).not.toBeNull()
    }
  })

  // The conversation's own maximise mark, in the column at the very right of the
  // row: one click gives the conversation panel the screen, a second one puts
  // the tool column back. The reasoning panel keeps its own maximise in the
  // caret gutter, and the two never touch the same axis value at once.
  test('the conversation maximise: the tool column leaves, and the mark restores it', async ({
    page,
  }) => {
    await openWorkBench(page)
    const baseline = await boxes(page, {
      left: LEFT_COLUMN,
      right: RIGHT_COLUMN,
      conversation: CONVERSATION,
    })

    await expect(page.locator(GUTTER_CONVERSATION)).toHaveAttribute('aria-pressed', 'false')
    await page.locator(GUTTER_CONVERSATION).click()
    await expect(page.locator(LEFT_COLUMN)).toBeHidden()
    expect(await boxOf(page, LEFT_COLUMN)).toBeNull()
    await expect(page.locator(GUTTER_CONVERSATION)).toHaveAttribute('aria-pressed', 'true')

    // The conversation itself stays on screen — it is the surface that grew.
    expect(await boxOf(page, CONVERSATION)).not.toBeNull()
    const grown = await boxOf(page, RIGHT_COLUMN)
    expect(grown).not.toBeNull()
    expect(grown!.width).toBeGreaterThan(baseline.right!.width)

    // The mark is still on screen and still the way back.
    await page.locator(GUTTER_CONVERSATION).click()
    const restored = await boxOf(page, LEFT_COLUMN)
    expect(restored).not.toBeNull()
    expect(Math.abs(restored!.x - baseline.left!.x)).toBeLessThanOrEqual(1)
    await expect(page.locator(GUTTER_CONVERSATION)).toHaveAttribute('aria-pressed', 'false')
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
    }
  })

  test('the hide toggle: the column leaves the flow, the composer stays, and the same control reaches it', async ({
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

    // The conversation and the prompt area stay on screen: hiding the tool column
    // never touches the composer.
    expect(await boxOf(page, CONVERSATION)).not.toBeNull()
    expect(await boxOf(page, COMPOSER)).not.toBeNull()

    // The chevron that hid the column is still visible and still clickable once the
    // column is gone.
    await expect(control(page, LOWER_CONTROL)).toBeVisible()
    await pressControl(page, LOWER_CONTROL)

    const restored = await boxOf(page, LEFT_COLUMN)
    expect(restored).not.toBeNull()
    expect(Math.abs(restored!.x - baseline.left!.x)).toBeLessThanOrEqual(1)
  })

  // The asymmetry a reload can show: the hidden column is a furnishing preference
  // and comes back; the focus axis is a reading mode and does not — booting into
  // `reasoning` or `conversation` would leave a screen with no composer.
  test('a reload keeps the hidden column, and drops the focus', async ({ page }) => {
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

  // The pair that says a state is a flag and not a size: the dock is given a size,
  // `reasoning` takes it out of the flow entirely, and the dragged number is never
  // touched.
  //
  // The size is set through the bar's own keyboard contract (ArrowUp grows the
  // dock, `role="separator"`, one step per press) rather than a pointer drag: same
  // handler, same clamp, same write-through. What is only visible here is that the
  // dock really leaves the flow and really comes back.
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

    expect(await boxOf(page, TOOLS_DOCK)).not.toBeNull()
    // The size is the splitter's own stored value, so the number below is the one a
    // state could in principle destroy.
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
  // three say three different things, and that a maximised control's mark follows
  // the state so "maximise" and "restore" are two marks and not one. The icon is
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

    // No mark is blank. The two focalisations draw different marks (the hide
    // control draws the chevron); the focus and the Live View controls may share
    // none of it by name, so only the pair that must differ is compared.
    for (const path of paths) expect(path, 'a mark draws a path').toBeTruthy()
    expect(paths[TOP_CONTROL], 'maximise and hide are two icons').not.toBe(paths[LOWER_CONTROL])

    // Nothing in the strip carries text: the retired mechanism stamped a code point
    // into the DOM, and a private-use one at that. An icon draws no character.
    expect((await page.locator(FOCUS_GUTTER).textContent()) ?? '').toBe('')

    // And both maximise marks follow their state: the focus control's and the
    // conversation strip's each swap their mark once the panel they maximise owns
    // the screen.
    await pressControl(page, TOP_CONTROL)
    expect(await markPath(page, TOP_CONTROL)).not.toBe(paths[TOP_CONTROL])
    // The other two did not move: a state changes one mark, not the strip.
    expect(await markPath(page, LOWER_CONTROL)).toBe(paths[LOWER_CONTROL])
    expect(await markPath(page, LIVE_CONTROL)).toBe(paths[LIVE_CONTROL])

    // The conversation strip draws one mark at rest, and a different one while it
    // is maximised.
    await pressControl(page, TOP_CONTROL)
    const mark = page.locator(GUTTER_CONVERSATION)
    const icons = mark.locator('svg')
    await expect(icons, 'the mark draws exactly one icon').toHaveCount(1)
    await expect(icons.first()).toHaveAttribute('aria-hidden', 'true')
    expect((await page.locator(CONVERSATION_CARET).textContent()) ?? '').toBe('')
    const restGlyph = await mark.locator('svg path').getAttribute('d')
    await mark.click()
    expect(
      await mark.locator('svg path').getAttribute('d'),
      'maximise and restore are two marks',
    ).not.toBe(restGlyph)
  })
})
