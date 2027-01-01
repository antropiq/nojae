import { expect, test, type Page } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CONVERSATION,
  CONVERSATION_CARET,
  DRAFT,
  GUTTER_CONVERSATION,
  GUTTER_LIVE,
  GUTTER_TEXT_BIGGER,
  GUTTER_TEXT_RESET,
  GUTTER_TEXT_SMALLER,
  LEFT_COLUMN,
  MESSAGE_CARD,
  REPLY_CARD,
  RIGHT_COLUMN,
  SESSION_INPUT,
  SEND,
  STOP,
  openWorkBench,
  stubChat,
} from './support/workbench'

// The conversation's text size, in the only layer that can measure it.
//
// The unit suites pin the arithmetic (`textSizeLadder.test.ts`) and the pane's
// scroll contract (`workbenchTextSizeApply.test.tsx`), and jsdom lays out nothing:
// it cannot see a glyph grow, it cannot hold a turn in flight the way a browser
// does, and it has no localStorage a reload can read back. So what is decided here
// is the half that *is* the feature — the text really gets bigger and smaller, the
// trio really locks during a turn and unlocks after it, the step really survives a
// reload, and a reader really stays where the pane leaves them.
//
// **Sizes are compared, never named.** The ladder is derived from the theme's base
// size, so an absolute pixel here would be both a styling assertion and a promise
// the ladder does not make: every case below measures the size the conversation
// opens at and asks whether it grew, shrank, or came back to that number.
//
// **Names are read, never typed.** The marks' accessible names belong to the
// catalogues, and a production build carries no icon name in its `data-testid`, so
// the marks are told apart by the ids authored on their buttons and by their path
// data — the way `05-workbench-focus.spec.ts` does it.
//
// Hermetic: the conversation arrives through the composer's own "Load session
// (JSON)" input (spec 09's fixture, so no case waits on a model), and the one turn
// a case needs is held by `stubChat(page, { mode: 'hold' })` until the spec
// releases it. No sleep anywhere: every wait is on something the app itself writes.

const THREAD = [
  { role: 'user', content: 'What sizes the conversation text?' },
  { role: 'assistant', content: 'One declaration on the pane holding the transcript.' },
  { role: 'user', content: 'And the marks?' },
  { role: 'assistant', content: 'Three of them, below the maximise mark, always mounted.' },
]

// How many paragraphs make the pane scroll: enough that a step reflows a flow with
// somewhere to reflow, and still a fixture that loads in one go.
const LONG_PARAGRAPHS = 80
// The pane re-pins to the exact bottom, so the slack a bottom case allows is
// sub-pixel layout rounding and nothing else.
const AT_BOTTOM = 2
// How far off the tail a reader must sit for the pane to stop following it. The
// gesture in the case below goes well past it.
const OFF_TAIL = 100
// A bound on the walks down and up the ladder: the ladder is much shorter, so this
// only keeps a broken clamp from stepping forever.
const WALK_BOUND = 12

/** The long thread: one turn, and a flow with somewhere to scroll. */
const LONG_THREAD = [
  { role: 'user', content: 'Walk me through the pane.' },
  {
    role: 'assistant',
    content: Array.from(
      { length: LONG_PARAGRAPHS },
      (_, index) => `Paragraph ${index + 1} of a transcript long enough to scroll.`,
    ).join('\n\n'),
  },
]

// `useSplitter`-style storage keys are the app's, and a key is not an accessible
// name: naming it is how a case proves the step was written and what a reset left
// behind, without spelling the step's own number.
const STEP_KEY = 'nojae:chatTextSizeStep'

/** The trio, in the order the strip draws them. */
const TRIO = [GUTTER_TEXT_BIGGER, GUTTER_TEXT_SMALLER, GUTTER_TEXT_RESET]
/** The strip in full: the maximise mark above the three. */
const STRIP = [GUTTER_CONVERSATION, ...TRIO]

const mark = (page: Page, selector: string) => page.locator(selector)

/** The rendered size of a reply's text — a reading of the layout, never a promise. */
function renderedSize(page: Page): Promise<number> {
  return page
    .locator(REPLY_CARD)
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
}

/** Where the reader sits: the distance from the bottom of the flow. */
function gapToBottom(page: Page): Promise<number> {
  return page
    .locator(CONVERSATION)
    .evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
}

function scrollTopOf(page: Page): Promise<number> {
  return page.locator(CONVERSATION).evaluate((el) => el.scrollTop)
}

function storedStep(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), STEP_KEY)
}

/** Two frames: enough for a scroll event the pane listens to to have been handled. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
  )
}

/** The width of every box a step could in principle squeeze or stretch. */
async function columnWidths(page: Page): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {}
  for (const [name, selector] of Object.entries({
    left: LEFT_COLUMN,
    right: RIGHT_COLUMN,
    panel: CONVERSATION,
    caret: CONVERSATION_CARET,
  })) {
    const box = await page.locator(selector).boundingBox()
    out[name] = box?.width ?? null
  }
  return out
}

/**
 * A session file in a temp folder of the OS's own choosing, so the spec names no
 * path of any machine's.
 */
async function sessionFile(messages: { role: string; content: string }[]): Promise<string> {
  const body = { format: 'nojae-chat-session', version: 4, messages }
  const dir = await mkdtemp(join(tmpdir(), 'nojae-text-size-'))
  const path = join(dir, 'session.json')
  await writeFile(path, JSON.stringify(body), 'utf8')
  return path
}

/** The loaded thread, with the card count proving the fixture before the feature. */
async function openConversation(
  page: Page,
  messages: { role: string; content: string }[],
): Promise<void> {
  await openWorkBench(page)
  await page.locator(SESSION_INPUT).setInputFiles(await sessionFile(messages))
  await expect(page.locator(MESSAGE_CARD)).toHaveCount(messages.length)
}

/** A reload, then the same thread loaded again: the step must still be the one in force. */
async function reloadWithThread(
  page: Page,
  messages: { role: string; content: string }[],
): Promise<void> {
  await page.reload()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  await expect(page.locator(DRAFT)).toBeVisible()
  await page.locator(SESSION_INPUT).setInputFiles(await sessionFile(messages))
  await expect(page.locator(MESSAGE_CARD)).toHaveCount(messages.length)
}

// -- the lock ----------------------------------------------------------------

test('the trio locks while the model is replying, and unlocks once it has ended', async ({
  page,
}) => {
  const chat = await stubChat(page, { mode: 'hold' })
  await openConversation(page, THREAD)

  // A step taken before the turn, so all three marks are live at the moment the turn
  // locks them: the reset mark is inert at the ladder's default step by design.
  await mark(page, GUTTER_TEXT_BIGGER).click()
  await expect(page.locator(GUTTER_TEXT_RESET)).toBeEnabled()

  await page.locator(DRAFT).fill('and what about the pane')
  await page.keyboard.press('Enter')
  await expect(page.locator(STOP)).toBeVisible()

  for (const selector of TRIO) {
    await expect(mark(page, selector), 'the mark stays mounted while the turn holds').toBeVisible()
    await expect(mark(page, selector)).toBeDisabled()
  }
  // The app says one thing in two places: the trio's lock is the sentence the Live
  // View mark carries while it is locked, read here rather than typed.
  const lockedBy = await mark(page, GUTTER_LIVE).getAttribute('title')
  expect(lockedBy, 'the live mark is locked too').toBeTruthy()
  for (const selector of TRIO) {
    await expect(mark(page, selector)).toHaveAttribute('title', lockedBy ?? '')
  }
  // The maximise mark serves a busy conversation, so it is not part of the lock.
  await expect(mark(page, GUTTER_CONVERSATION)).toBeEnabled()

  chat.release()
  await expect(page.locator(SEND)).toBeVisible()
  for (const selector of TRIO) {
    await expect(mark(page, selector)).toBeEnabled()
  }
})

test('a cold, empty WorkBench keeps the strip mounted with its three marks inert', async ({
  page,
}) => {
  await openWorkBench(page)

  // Nothing to read yet, and the way back is still on screen: the strip is a
  // furnishing, never a conditional render.
  await expect(page.locator(CONVERSATION_CARET)).toBeVisible()
  expect(await page.locator(MESSAGE_CARD).count(), 'the bench is empty').toBe(0)
  for (const selector of STRIP) {
    await expect(mark(page, selector)).toBeVisible()
  }
  await expect(mark(page, GUTTER_CONVERSATION)).toBeEnabled()

  for (const selector of TRIO) {
    await expect(mark(page, selector)).toBeDisabled()
  }
  // All three say the same thing, and it is a reason rather than the action they
  // would have performed: a mark that repeats its own label says nothing.
  const titles = await Promise.all(
    TRIO.map((selector) => mark(page, selector).getAttribute('title')),
  )
  const labels = await Promise.all(
    TRIO.map((selector) => mark(page, selector).getAttribute('aria-label')),
  )
  expect(titles[0], 'the lock has a sentence').toBeTruthy()
  expect(new Set(titles).size, 'one reason for all three').toBe(1)
  expect(labels).not.toContain(titles[0])
})

// -- the measured zoom -------------------------------------------------------

test('bigger makes the reply text larger, and the reset brings it back and locks itself', async ({
  page,
}) => {
  await openConversation(page, THREAD)
  const opened = await renderedSize(page)

  await mark(page, GUTTER_TEXT_BIGGER).click()
  await expect.poll(() => renderedSize(page)).toBeGreaterThan(opened)
  await expect(
    mark(page, GUTTER_TEXT_RESET),
    'off the default, so it can be taken back',
  ).toBeEnabled()

  await mark(page, GUTTER_TEXT_RESET).click()
  await expect.poll(() => renderedSize(page)).toBeCloseTo(opened, 3)
  await expect(mark(page, GUTTER_TEXT_RESET)).toBeDisabled()
})

test('smaller goes the other way, and each step mark stops at its own end', async ({ page }) => {
  await openConversation(page, THREAD)
  const opened = await renderedSize(page)

  await mark(page, GUTTER_TEXT_SMALLER).click()
  await expect.poll(() => renderedSize(page)).toBeLessThan(opened)

  // Down to the smallest step. A mark at its end is inert, so the press a reader
  // would make there lands nowhere: it is disabled, not hidden, and it is the
  // disabled state that stops the ladder.
  let smallest = await renderedSize(page)
  for (
    let step = 0;
    step < WALK_BOUND && (await mark(page, GUTTER_TEXT_SMALLER).isEnabled());
    step += 1
  ) {
    await mark(page, GUTTER_TEXT_SMALLER).click()
    await expect.poll(() => renderedSize(page)).toBeLessThan(smallest)
    smallest = await renderedSize(page)
  }
  await expect(mark(page, GUTTER_TEXT_SMALLER)).toBeDisabled()
  await expect(mark(page, GUTTER_TEXT_BIGGER)).toBeEnabled()

  // And up to the largest, one measured step at a time.
  let largest = smallest
  for (
    let step = 0;
    step < WALK_BOUND && (await mark(page, GUTTER_TEXT_BIGGER).isEnabled());
    step += 1
  ) {
    await mark(page, GUTTER_TEXT_BIGGER).click()
    await expect.poll(() => renderedSize(page)).toBeGreaterThan(largest)
    largest = await renderedSize(page)
  }
  await expect(mark(page, GUTTER_TEXT_BIGGER)).toBeDisabled()
  expect(largest, 'the ladder spans more than the default').toBeGreaterThan(smallest)

  // From either end the reset travels back to the size the bench opened at.
  await mark(page, GUTTER_TEXT_RESET).click()
  await expect.poll(() => renderedSize(page)).toBeCloseTo(opened, 3)
})

test('a reload comes back at the step the reader last left it at', async ({ page }) => {
  await openConversation(page, THREAD)
  const opened = await renderedSize(page)

  await mark(page, GUTTER_TEXT_BIGGER).click()
  await expect.poll(() => renderedSize(page)).toBeGreaterThan(opened)
  const zoomed = await renderedSize(page)
  expect(await storedStep(page), 'the step is written where a reload can read it').not.toBeNull()

  await reloadWithThread(page, THREAD)
  await expect.poll(() => renderedSize(page)).toBeCloseTo(zoomed, 3)

  await mark(page, GUTTER_TEXT_RESET).click()
  await expect.poll(() => renderedSize(page)).toBeCloseTo(opened, 3)
  // A reset stores the default step, it does not remove the key: the family stays
  // a family, whatever the ladder is set to.
  expect(await storedStep(page), 'the reset writes too').not.toBeNull()

  await reloadWithThread(page, THREAD)
  await expect.poll(() => renderedSize(page)).toBeCloseTo(opened, 3)
})

// -- where the reader is left ------------------------------------------------

test('a reader at the bottom is carried through the reflow a step causes', async ({ page }) => {
  await openConversation(page, LONG_THREAD)
  await expect
    .poll(() => page.locator(CONVERSATION).evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(0)
  await expect
    .poll(() => gapToBottom(page), 'the pane opens pinned at its tail')
    .toBeLessThanOrEqual(AT_BOTTOM)

  await mark(page, GUTTER_TEXT_BIGGER).click()
  await settle(page)
  expect(await gapToBottom(page), 'the tail is still the tail').toBeLessThanOrEqual(AT_BOTTOM)
})

test('a reader who scrolled up is left exactly where they were', async ({ page }) => {
  await openConversation(page, LONG_THREAD)
  await expect
    .poll(() => gapToBottom(page), 'the pane opens pinned at its tail')
    .toBeLessThanOrEqual(AT_BOTTOM)

  // A real gesture, so the pane's own scroll listener sees the reader leave the tail.
  await page.locator(CONVERSATION).hover()
  await page.mouse.wheel(0, -600)
  await expect.poll(() => gapToBottom(page)).toBeGreaterThan(OFF_TAIL)
  await settle(page)
  const where = await scrollTopOf(page)

  await mark(page, GUTTER_TEXT_BIGGER).click()
  await settle(page)
  expect(await scrollTopOf(page), 'no re-anchoring and no guess').toBe(where)
})

test('a step sizes the text and nothing else: the columns keep their boxes', async ({ page }) => {
  await openConversation(page, THREAD)
  const opened = await renderedSize(page)
  const before = await columnWidths(page)

  await mark(page, GUTTER_TEXT_BIGGER).click()
  await expect.poll(() => renderedSize(page)).toBeGreaterThan(opened)

  const after = await columnWidths(page)
  for (const name of Object.keys(after)) {
    expect(after[name], `${name} is still in the flow`).not.toBeNull()
    // A pixel of slack for sub-pixel layout rounding, nothing else.
    expect(Math.abs((after[name] ?? 0) - (before[name] ?? 0))).toBeLessThanOrEqual(1)
  }
})

// -- the strip itself --------------------------------------------------------

test('the strip is four distinct controls, each drawing one icon', async ({ page }) => {
  await openWorkBench(page)

  const buttons = page.locator(CONVERSATION_CARET).getByRole('button')
  await expect(buttons).toHaveCount(STRIP.length)

  // The names are the catalogues': they exist, they differ, and none is empty.
  const names = await buttons.evaluateAll((els) =>
    els.map((el) => el.getAttribute('aria-label') ?? ''),
  )
  expect(names.every(Boolean), 'every mark is named').toBe(true)
  expect(new Set(names).size, 'no two marks answer to the same name').toBe(STRIP.length)

  for (const selector of STRIP) {
    // One icon per mark, and the mark that would be pressed is the mark that is there.
    await expect(page.locator(`${selector} svg`)).toHaveCount(1)
  }
  // The three step marks are three different icons — told apart by their path data,
  // because a production build carries no icon name to compare.
  const paths = await Promise.all(
    TRIO.map((selector) => page.locator(`${selector} svg path`).getAttribute('d')),
  )
  expect(new Set(paths).size, 'the trio draws three marks').toBe(TRIO.length)
  // Actions, not switches: unlike the maximise mark above them.
  for (const selector of TRIO) {
    await expect(mark(page, selector)).not.toHaveAttribute('aria-pressed')
  }
  await expect(mark(page, GUTTER_CONVERSATION)).toBeEnabled()
})
