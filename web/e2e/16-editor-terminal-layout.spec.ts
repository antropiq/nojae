import { expect, test } from '@playwright/test'

import {
  TERMINAL_HOST,
  TERMINAL_PANE,
  TERMINAL_RESIZER,
  TERMINAL_SLOT,
  openEditor,
  resetScratch,
  teardownScratch,
  waitForShellsGone,
} from './support/editor'

// The Editor's terminal fills the row the horizontal splitter hands it, in the only
// layer that can answer "does it fill the box?": jsdom computes no layout, so the unit
// suites pin the state and this file pins the geometry.
//
// Two facts, both about the *same* box the bar sizes:
//
//   * the pane the grid is painted in is exactly as tall as the row it was given. A
//     content-sized pane keeps the height of the grid xterm last painted, so the row's
//     leftover stays empty below it and the terminal looks like it stops short;
//   * dragging the bar moves that box. A drag that changed nothing is the other half of
//     the same defect: with the pane unable to give ground, the bar has nothing to drag.
//
// Height is read as the slot's own height, not as a pixel count: the splitter's stored
// size comes from the session store, so a spec that pinned a number would break the
// moment the default changed.
//
// No LLM call and no streamed answer: the shell is the app's own, spawned by the pane.

/** The two boxes the contract is about, as the browser laid them out. */
async function heights(page: import('@playwright/test').Page) {
  return page.evaluate(
    (selectors: { slot: string; pane: string }) => {
      const box = (selector: string) => {
        const el = document.querySelector(selector)
        return el ? Math.round(el.getBoundingClientRect().height) : null
      }
      return { slot: box(selectors.slot), pane: box(selectors.pane) }
    },
    { slot: TERMINAL_SLOT, pane: TERMINAL_PANE },
  )
}

test.beforeEach(async ({ request }) => {
  await waitForShellsGone(request)
  resetScratch()
})

test.afterEach(async ({ context, request }) => {
  await teardownScratch(context, request)
})

test('the terminal pane fills the row the splitter gives it', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator(TERMINAL_HOST)).toBeVisible()

  const box = await heights(page)
  expect(box.pane, 'the terminal pane has no box').not.toBeNull()
  // The row, and the pane inside it, are one box: a pane that stopped short would leave
  // a band of the row empty under the grid.
  expect(box.pane).toBe(box.slot)
})

test('dragging the horizontal bar resizes the terminal, upward and down', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator(TERMINAL_HOST)).toBeVisible()
  const start = await heights(page)

  const bar = page.locator(TERMINAL_RESIZER)
  const box = await bar.boundingBox()
  expect(box, 'the terminal resizer has no box').not.toBeNull()

  // Drag the bar up: the bottom pane grows towards the top of the screen, which is the
  // direction `useSplitter` documents for a horizontal bar.
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2, box!.y - 80, { steps: 8 })
  await page.mouse.up()

  const grown = await heights(page)
  expect(grown.slot, 'the row ignored the upward drag').toBeGreaterThan(start.slot!)
  // The pane followed the row it was given, which is the defect this file guards: a
  // content-sized pane keeps its old height and the drag lands on nothing.
  expect(grown.pane).toBe(grown.slot)

  const barAgain = await bar.boundingBox()
  await page.mouse.move(barAgain!.x + barAgain!.width / 2, barAgain!.y + barAgain!.height / 2)
  await page.mouse.down()
  await page.mouse.move(barAgain!.x + barAgain!.width / 2, barAgain!.y + 40, { steps: 8 })
  await page.mouse.up()

  const shrunk = await heights(page)
  expect(shrunk.slot, 'the row ignored the downward drag').toBeLessThan(grown.slot!)
  expect(shrunk.pane).toBe(shrunk.slot)
})
