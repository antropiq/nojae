import { expect, test, type Locator, type Page } from '@playwright/test'

import {
  CONVERSATION,
  DRAFT,
  MESSAGE_CARD,
  MESSAGE_COPY,
  REPLY_CARD,
  SEND,
  USER_CARD,
  openWorkBench,
  stubParkedTurn,
  type ParkedTurn,
} from './support/workbench'

// The question the agent asks, and its two labels. They come from the stub, not from
// a catalogue: an option's label is the agent's own text, so it is the one string in
// this file that no language switch can change.
const QUESTION = 'Stage and commit the changes?'
const CHOSEN = 'Yes, on this branch'
const OTHER = 'No, leave them alone'
const OPTIONS = [CHOSEN, OTHER]
const USER_TURN = 'Are the tests green?'
// The reply in two halves, so "the reply carries on" is a comparison and not a guess:
// the text before the question must still be there after the answer.
const OPENING = 'All the tests are green.'
const TAIL = 'Committed on this branch as 4f21c0a.'

// The two endings of one parked turn, in the only layer that can answer them. The
// unit suites pin the frame, the entry's states, the route's body and the store's
// actions; jsdom lays nothing out, sends nothing and holds no keyboard. What is
// decided here is that the panel is really **inside** the streaming reply's card and
// not covering or displacing it, that a click really travels to the answer route and
// back into the same open turn, and that the **X** really leaves the keyboard in the
// composer's field.
//
// No model and no timer: the turn is `stubParkedTurn`'s own two-phase stream, and
// every wait below is on a frame, a click or a route.

/** The parked turn, opened, with the question drawn in its reply card. */
async function askAQuestion(
  page: Page,
): Promise<{ parked: ParkedTurn; card: Locator; group: Locator }> {
  const parked = await stubParkedTurn(page, {
    question: QUESTION,
    options: OPTIONS,
    opening: OPENING,
    tail: TAIL,
  })
  await openWorkBench(page)

  await page.locator(DRAFT).fill(USER_TURN)
  await page.locator(SEND).click()

  // One reply, and the question drawn in it: the group's own name is the question,
  // so this locates the panel by what it is rather than by where it landed.
  const card = page.locator(REPLY_CARD)
  await expect(card).toHaveCount(1)
  const group = card.getByRole('group', { name: QUESTION })
  await expect(group).toBeVisible()
  return { parked, card, group }
}

/** What the keyboard is on, by its testid — the only way to ask "where did focus
 * really go" without reading a colour or measuring a box. */
async function focusedTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)
}

/** One piece of a card as the eye meets it: prose, or a line of the question block. */
interface CardRun {
  block: boolean
  text: string
}

/**
 * A card read in DOM order, as its prose and its question block in the sequence
 * they are drawn. The reading order is therefore a comparison of places in a
 * list — never a style, a class or a measured position.
 */
async function cardReadingOrder(card: Locator): Promise<CardRun[]> {
  return card.evaluate((element) => {
    // The block is the piece the options' group sits in: whatever the surface is
    // made of, it is the one child of the card holding that group.
    const group = element.querySelector('[role="group"]')
    let block: Element | null = null
    for (
      let node = group?.parentElement ?? null;
      node && node !== element;
      node = node.parentElement
    ) {
      if (node.parentElement === element) block = node
    }
    const runs: CardRun[] = []
    const walk = (node: Node): void => {
      node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.textContent ?? '').trim()
          if (!text) return
          const last = runs[runs.length - 1]
          const inBlock = block !== null && block.contains(child)
          if (last && last.block === inBlock) last.text += text
          else runs.push({ block: inBlock, text })
          return
        }
        walk(child)
      })
    }
    walk(element)
    return runs
  })
}

/**
 * How the chosen option's line reads: whether the answer mark is on that line,
 * and whether it is drawn *inside* the option's own text — the one way a mark
 * can end up printed over the label it marks.
 */
async function optionMark(
  group: Locator,
  label: string,
): Promise<{
  onLine: boolean
  overLabel: boolean
}> {
  return group.evaluate((element, text) => {
    const mark = element.querySelector('[role="img"]')
    const option = [...element.querySelectorAll('*')].find(
      (node) => node.children.length === 0 && node.textContent?.trim() === text,
    )
    if (!mark || !option) return { onLine: false, overLabel: false }
    // Same line means one shared box above the option holds the mark too, which is
    // what a column beside the label is.
    let shared = false
    for (let node = option.parentElement; node && node !== element; node = node.parentElement) {
      if (node.contains(mark)) shared = true
    }
    const overLabel = option.contains(mark)
    return { onLine: shared && !overLabel, overLabel }
  }, label)
}

test('a click answers the question and the reply carries on in its own card', async ({ page }) => {
  const { parked, card, group } = await askAQuestion(page)

  // The panel is the reply's own: inside the card that is streaming, with both
  // options reachable as links whose names are the agent's own words — same case
  // and all, since the label is what travels back to the model.
  const chosen = group.getByRole('link', { name: CHOSEN, exact: true })
  const other = group.getByRole('link', { name: OTHER, exact: true })
  await expect(chosen).toBeVisible()
  await expect(other).toBeVisible()
  const dismiss = card.getByTestId('message-interaction-dismiss')
  await expect(dismiss).toBeEnabled()

  await chosen.click()

  // One post, addressed by this tab's session and this folder, carrying the pending
  // question's id and the clicked label verbatim.
  await expect.poll(() => parked.answers.length, { timeout: 5000 }).toBe(1)
  const answer = parked.answers[0]!
  expect(answer.session, 'the answer names the tab that sent it').toBeTruthy()
  expect(answer.url).toContain('workspace=')
  expect(answer.body).toEqual({ questionId: parked.questionId, label: CHOSEN })

  // The panel locks: every option is still on screen with its text, but the block
  // offers no link any more, and so is the **X**.
  await expect(group.getByRole('link')).toHaveCount(0)
  await expect(group.getByText(CHOSEN, { exact: true })).toBeVisible()
  await expect(group.getByText(OTHER, { exact: true })).toBeVisible()
  await expect(dismiss).toBeDisabled()

  // The chosen line keeps the agent's own label, and the mark that tells the two
  // apart is a named element beside it — not a piece drawn over the label.
  await expect(group.getByRole('img', { name: /.+/ })).toHaveCount(1)
  const mark = await optionMark(group, CHOSEN)
  expect(mark.overLabel, 'the mark never sits inside the option it marks').toBe(false)
  expect(mark.onLine, "the mark is on the chosen option's own line").toBe(true)

  // The reply reads in its own order: the text streamed before the question, the
  // question, then the text the answer produced. One user turn, one reply, and the
  // click added neither.
  const reading = await cardReadingOrder(card)
  const openingAt = reading.findIndex((run) => run.text.includes(OPENING))
  const tailAt = reading.findIndex((run) => run.text.includes(TAIL))
  const questionAt = reading.findIndex((run) => run.block)
  expect(openingAt, "the opening is the reply's prose").toBeGreaterThanOrEqual(0)
  expect(reading[openingAt]!.block).toBe(false)
  expect(tailAt, "the tail is the reply's prose").toBeGreaterThanOrEqual(0)
  expect(reading[tailAt]!.block).toBe(false)
  expect(questionAt, 'the question block is drawn').toBeGreaterThanOrEqual(0)
  expect(openingAt, 'the text before the question still comes first').toBeLessThan(questionAt)
  expect(tailAt, 'the text after the answer still comes last').toBeGreaterThan(questionAt)

  await expect(page.locator(CONVERSATION).locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(1)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
  // The turn ended on the stream's own terminal frame, so the composer is back.
  await expect(page.locator(SEND)).toBeVisible()
})

test('the X hands the floor back, and the reply still wraps up in its own card', async ({
  page,
}) => {
  const { parked, card } = await askAQuestion(page)
  const dismiss = card.getByTestId('message-interaction-dismiss')

  await dismiss.click()

  // The block is out of the card, and the reply keeps its own copy chip.
  await expect(card.getByRole('group')).toHaveCount(0)
  await expect(dismiss).toHaveCount(0)
  await expect(card.locator(MESSAGE_COPY)).toHaveCount(1)

  // The keyboard really lands in the composer's field, and it is typable at once.
  await expect.poll(() => focusedTestId(page), { timeout: 5000 }).toBe('composer-draft')
  await page.keyboard.type('I will say it myself.')
  await expect(page.locator(DRAFT)).toHaveValue('I will say it myself.')

  // A dismissal is not a pause: nothing stopped the agent, so it wraps up on its own
  // terms — in the same card, with no second user turn.
  await expect.poll(() => parked.answers.length, { timeout: 5000 }).toBe(1)
  await expect.poll(() => parked.pauses.length, { timeout: 1000 }).toBe(0)
  await expect(card).toContainText(TAIL)
  await expect(page.locator(CONVERSATION).locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(1)
  await expect(page.locator(SEND)).toBeVisible()
})
