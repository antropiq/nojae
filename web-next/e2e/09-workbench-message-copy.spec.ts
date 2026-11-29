import { expect, test } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CONVERSATION,
  MESSAGE_CARD,
  MESSAGE_COPY,
  SESSION_INPUT,
  USER_CARD,
  openWorkBench,
} from './support/workbench'

// The copy chip on an assistant reply — its *look* and its reach.
//
// The unit layer (`tests/workbenchMessageCopy.test.tsx`) pins what the chip copies
// and that every reply card carries one; jsdom loads no stylesheet and lays out
// nothing, so the half it cannot answer is the one this spec owns: the chip is
// half-visible at rest, comes up when the pointer enters the card, and sits on the
// card's top-right corner. That is CSS plus geometry, so it is decided here.
//
// What the old spec asserted about the corner has one deliberate difference in this
// tree, and it is a look, not a behaviour: the old chip was punched into the card's
// edge, half outside it, and the card's padding was the band that kept it off the
// first line of the answer. The Material card carries the chip **inside** its
// top-right corner, so what is asserted is the corner it marks and that it belongs
// to that card — not how much of it hangs outside.
//
// Hermetic on purpose: the conversation arrives through the composer's own
// "Load session (JSON)" input rather than a streamed reply, so no case here depends
// on a model answering — the session file is the fixture, and the texts in it are
// exactly the ones the clipboard is compared against.

// Two replies, so "copies only this one" is a comparison and not an assumption: the
// conversation's other texts must stay out of what lands on the clipboard.
const FIRST_REPLY = 'The console connector runs one command per call.'
const SECOND_REPLY = 'Fedit writes only through a backup.'
const USER_TURN = 'What are the two connectors?'

async function sessionFile(): Promise<string> {
  const body = {
    format: 'nojae-chat-session',
    version: 4,
    messages: [
      { role: 'user', content: USER_TURN },
      { role: 'assistant', content: FIRST_REPLY },
      { role: 'user', content: 'And the editor one?' },
      { role: 'assistant', content: SECOND_REPLY },
    ],
  }
  const dir = await mkdtemp(join(tmpdir(), 'nojae-copy-next-'))
  const path = join(dir, 'session.json')
  await writeFile(path, JSON.stringify(body), 'utf8')
  return path
}

// The loaded conversation. Cards are addressed by their ordinal testid, so a spec
// never counts the composer's draft preview or a strip row by mistake: those carry
// their own ids and live outside the conversation panel.
async function openConversation(page: import('@playwright/test').Page) {
  await openWorkBench(page)
  await page.locator(SESSION_INPUT).setInputFiles(await sessionFile())
  await expect(page.locator(MESSAGE_CARD)).toHaveCount(4)
  return page.locator(CONVERSATION)
}

test('every reply card carries one copy chip on its top-right corner', async ({ page }) => {
  const panel = await openConversation(page)

  // Cards 2 and 4 are the replies; 1 and 3 are the user turns.
  for (const ordinal of [2, 4]) {
    const card = panel.locator(`[data-testid="message-card-${ordinal}"]`)
    const chip = card.locator(MESSAGE_COPY)
    await expect(chip).toHaveCount(1)

    const box = await card.boundingBox()
    const mark = await chip.boundingBox()
    // The corner it marks: the top-right of the card that owns it, inside the card's
    // own box, and in its top half.
    expect(mark!.x, 'the chip is inside its card').toBeGreaterThanOrEqual(box!.x)
    expect(mark!.x + mark!.width).toBeLessThanOrEqual(box!.x + box!.width + 1)
    expect(mark!.y).toBeGreaterThanOrEqual(box!.y)
    expect(mark!.x + mark!.width / 2, 'the chip marks the right half').toBeGreaterThan(
      box!.x + box!.width / 2,
    )
    expect(mark!.y + mark!.height / 2, 'the chip marks the top half').toBeLessThan(
      box!.y + box!.height / 2,
    )
  }

  // A user turn keeps its own content but never a copy one, and the composer's
  // whole-conversation button is a different control with a different name.
  await expect(panel.locator(USER_CARD)).toHaveCount(2)
  await expect(panel.locator(USER_CARD).locator(MESSAGE_COPY)).toHaveCount(0)
  await expect(page.getByTestId('composer-copy')).toBeVisible()
})

test('the chip is half-visible at rest and comes up under the pointer', async ({ page }) => {
  const panel = await openConversation(page)
  const card = panel.locator('[data-testid="message-card-2"]')
  const chip = card.locator(MESSAGE_COPY)

  // At rest: present and readable, but recessed — neither invisible nor full.
  await expect(chip).toBeAttached()
  const rest = Number(await chip.evaluate((el) => getComputedStyle(el).opacity))
  expect(rest, 'the chip is quiet at rest but not hidden').toBeGreaterThan(0)
  expect(rest, 'the chip is recessed at rest').toBeLessThan(1)

  // The pointer anywhere on the card raises it: the affordance must not ask the user
  // to land on a small circle to find it.
  await card.hover()
  await expect.poll(() => chip.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')

  // And the keyboard reaches it the same way: focus inside the card raises it too,
  // so the affordance is not pointer-only.
  await page.mouse.move(0, 0)
  await expect.poll(() => chip.evaluate((el) => getComputedStyle(el).opacity)).not.toBe('1')
  await chip.focus()
  await expect.poll(() => chip.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
})

test('clicking the chip copies that reply alone', async ({ page, context }) => {
  // Reading the clipboard back is the only way to tell "this reply" from "the whole
  // conversation", which is the distinction the feature is.
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const panel = await openConversation(page)

  const chip = panel.locator('[data-testid="message-card-4"]').locator(MESSAGE_COPY)
  await chip.click()

  // The feedback the composer's own copy button uses, on this chip: it says it
  // landed, then goes quiet. Asserted first because it is the time-bound half (the
  // chip reverts after a moment), while the clipboard keeps its content.
  await expect(chip).toHaveAttribute('aria-label', 'Reply copied')
  await expect(chip).toHaveAttribute('title', 'Copied')

  // Only this reply, never the conversation around it.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(SECOND_REPLY)

  // And the other reply's chip is untouched: one click, one chip's feedback.
  await expect(
    panel.locator('[data-testid="message-card-2"]').locator(MESSAGE_COPY),
  ).toHaveAttribute('aria-label', 'Copy this reply to the clipboard')
})
