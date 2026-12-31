import { expect, test, type Page } from '@playwright/test'

import {
  COMPOSER_ERROR,
  CONVERSATION,
  DRAFT,
  REPLY_CARD,
  SEND,
  USER_CARD,
  openWorkBench,
} from './support/workbench'

// The composer's recall chord, in a real browser.
//
// The unit layer already pins the two halves that need no browser:
// `composerRecallWalk.test.ts` the transition table — which entry a chord lands on,
// where the edit position stands, what a boundary answers — and
// `composerRecall.test.tsx` the chord itself, which key with which modifier is it
// and what an IME does to it. What neither can answer is the half that *is* the
// feature: that a chord in a real textarea replaces what is on screen, that the
// caret is where the next keystroke needs it (jsdom does not move a caret), and that
// a message the user actually sent comes back out of the app's own store.
//
// **The turn is a real one, and that is not an oversight.** The buffer is written by
// the app at the moment it accepts a turn, so a `/api/chat` answered in the browser
// would leave the store empty and every case below would be walking nothing. The
// turn therefore reaches the real route — and the model behind it is the harness's
// own stub server, started by the Playwright config, so no case here waits on a
// model. Everything else is the app's too: the read route, the store, the schema.
//
// A **sent** turn only is counted, for the reason `10-composer-enter-toggle.spec.ts`
// states in its header: the composer's preview and a staged row render the same
// text, so an unscoped count is answered by the draft nobody sent. The conversation
// panel is the scope, and a user card is a card with no reply chip in it.
//
// **One folder, and the reason is the app's own bound.** The buffer is keyed on the
// folder, so a case would naturally stand on a folder of its own — but the hub pool
// admits at most six workspaces (`MAX_LIVE_WORKSPACES`) and the rest of this suite
// holds all six by the time this file runs, so a folder of its own is refused at the
// ceiling before a single chord is pressed. The cases therefore stand where a new tab
// already lands, which is also the folder an earlier spec of this suite sends a real
// turn on. So no case here assumes that buffer is empty: each walks only over the
// messages **it** sent, which are the newest however much the suite left in front of
// them, and the far end it asserts is the one that does not depend on the prefix.

/** The buffer reads this page makes, so a case can wait for its own send's read. */
function bufferReads(page: Page): string[] {
  const seen: string[] = []
  page.on('response', (res) => {
    if (new URL(res.url()).pathname === '/api/sent-messages') seen.push(res.url())
  })
  return seen
}

/**
 * One turn, sent the way the user sends it, and the app idle again.
 *
 * The wait on the buffer read is what makes the next chord deterministic: the tab
 * re-reads the buffer after **its own** accepted send, and a chord arriving before
 * that read has landed would walk a buffer that does not hold the turn yet.
 */
async function send(page: Page, text: string, turns: number, reads: string[]): Promise<void> {
  const before = reads.length
  await page.locator(DRAFT).fill(text)
  await page.keyboard.press('Enter')
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(turns)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(turns)
  // Send is the composer's own statement that no reply streams any more.
  await expect(page.locator(SEND)).toBeVisible()
  await expect.poll(() => reads.length).toBeGreaterThan(before)
}

// The walk, end to end: three messages sent, walked back over all three, and walked
// down to the text the field held before the walk began. The second half is the
// store's half — those messages were sent before this walk and come back out of the
// app's own buffer, not out of anything the page still holds. Three rather than two
// is what makes the walk a walk over **several** entries without depending on what
// the buffer already held in front of them.
test('the walk goes back over what was sent and returns to the draft', async ({ page }) => {
  const reads = bufferReads(page)
  await openWorkBench(page)

  await send(page, 'first message', 1, reads)
  await send(page, 'second message', 2, reads)
  await send(page, 'third message', 3, reads)

  // What the field holds when the walk begins, and what it must come back to.
  const draft = page.locator(DRAFT)
  await draft.fill('a fourth thought, still unwritten')

  await page.keyboard.press('Control+ArrowUp')
  await expect(draft).toHaveValue('third message')
  await page.keyboard.press('Control+ArrowUp')
  await expect(draft).toHaveValue('second message')
  await page.keyboard.press('Control+ArrowUp')
  await expect(draft).toHaveValue('first message')

  // A walk says nothing wherever it goes: no error line, no dialog.
  await expect(page.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeHidden()

  await page.keyboard.press('Control+ArrowDown')
  await expect(draft).toHaveValue('second message')
  await page.keyboard.press('Control+ArrowDown')
  await expect(draft).toHaveValue('third message')
  await page.keyboard.press('Control+ArrowDown')
  await expect(draft).toHaveValue('a fourth thought, still unwritten')
})

// The caret, which no unit case can make: jsdom does not move one. A recall that
// left the caret at the start would put the typed character in front of the recalled
// text instead of after it.
test('a recalled entry is recalled at its end, where the next keystroke lands', async ({
  page,
}) => {
  const reads = bufferReads(page)
  await openWorkBench(page)
  await send(page, 'the message to recall', 1, reads)

  const draft = page.locator(DRAFT)
  await draft.focus()
  await page.keyboard.press('Control+ArrowUp')
  await expect(draft).toHaveValue('the message to recall')
  await page.keyboard.type('!')
  await expect(draft).toHaveValue('the message to recall!')
})

// The other end of the walk: back to the draft the walk began on, which is a text
// and not a no-op, and then past the newest — where the chord says nothing at all,
// and the composer owes no message for it.
test('a boundary past the newest says nothing', async ({ page }) => {
  const reads = bufferReads(page)
  await openWorkBench(page)
  await send(page, 'the newest message', 1, reads)

  const draft = page.locator(DRAFT)
  const held = 'what the field held before the walk began'
  await draft.fill(held)
  await draft.focus()

  await page.keyboard.press('Control+ArrowUp')
  await expect(draft).toHaveValue('the newest message')

  await page.keyboard.press('Control+ArrowDown')
  await expect(draft).toHaveValue(held)
  await page.keyboard.press('Control+ArrowDown')
  await expect(draft).toHaveValue(held)
  await expect(page.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeHidden()
})
