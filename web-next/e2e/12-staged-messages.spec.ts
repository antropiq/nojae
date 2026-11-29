import { expect, test } from '@playwright/test'
import fs from 'node:fs'

import {
  BLANK_MESSAGE,
  COMPOSER,
  CONVERSATION,
  DRAFT,
  ENTER_TOGGLE,
  IMAGE_INPUT,
  MESSAGE_EDIT,
  MESSAGE_THUMB,
  PAUSE,
  PENDING_IMAGE,
  PNG,
  REPLY_CARD,
  RESTART,
  SEND,
  SESSION_INPUT,
  STAGE,
  STAGED_ROW,
  STAGED_STRIP,
  STAGED_THUMB,
  STOP,
  USER_CARD,
  attach,
  enableVision,
  expectNoRequest,
  imageParts,
  openWorkBench,
  postedMessages,
  refuseAgents,
  replyFrames,
  sseBlock,
  stageDraft,
  stubChat,
  stubPause,
} from './support/workbench'

// Staged user messages, in a real browser: the composer can hold several user
// messages before any of them reaches the model, and the sending key flushes the
// whole set as **one** turn.
//
// Every case here reads two things the stores own — the body the app posted
// (intercepted, so it can be read without a model) and an element or a state the page
// renders — never a sleep and never the wording of an answer.
//
// Hermetic on purpose. `/api/chat` is answered here, never forwarded: either a
// complete reply, or a turn held open until the case releases it (that is how a busy
// conversation and a Stop/Pause are reached without a timer). `/api/config` is
// re-served with vision on, because the attach button is live only for a model
// declared vision-capable and the suite's own model need not be. Nothing else is
// routed, and nothing is written on the server, so there is nothing to sweep
// afterwards.
//
// One thing a browser cannot show, and it is worth saying rather than faking: a
// **non-empty strip while a reply streams**. Sending flushes the strip, staging is
// refused in that window and so are the strip's own two verbs, so the state is
// unreachable from the UI — the read-only strip is exercised by the unit suite. What
// this file can assert is the refusal side: work typed into the composer during a
// reply is neither staged nor sent, and is still exactly where it was when the turn
// ends.

const REPLY_TEXT = 'e2e stub reply'
// A reply the server cuts short because the user paused it: the terminal frame the
// composer reopens on, keeping the (here empty) partial turn's place in the
// conversation.
const PAUSE_ACK = sseBlock(0, { event: 'pause_ack', partial: true })

// A chat-template control-token run, spelled by the helper so this file never
// carries a complete one: the server strips such a run from incoming text, so a
// message made of nothing else looks non-empty in the strip and arrives empty — the
// blank user turn a whole request is refused over.
const BLANK = BLANK_MESSAGE

async function openComposer(page: import('@playwright/test').Page): Promise<void> {
  await openWorkBench(page)
  await expect(page.locator(DRAFT)).toBeVisible()
}

test('the staging chord stages, and the sending key flushes the strip in one request', async ({
  page,
}) => {
  const chat = await stubChat(page)
  await openComposer(page)

  // The chord: the draft moves to the strip and nothing is posted.
  await stageDraft(page, 'first staged thought')
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)
  await expectNoRequest(chat)

  // The Stage button is the same verb, made visible.
  await page.locator(DRAFT).fill('second staged thought')
  await page.locator(STAGE).click()
  await expect(page.locator(STAGED_ROW)).toHaveCount(2)
  await expectNoRequest(chat)

  // Cmd is the same chord, so the gesture is not macOS-hostile.
  await page.locator(DRAFT).fill('third staged thought')
  await page.keyboard.press('Meta+Enter')
  await expect(page.locator(DRAFT)).toHaveValue('')
  await expect(page.locator(STAGED_ROW)).toHaveCount(3)
  await expectNoRequest(chat)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)

  // The sending key flushes all three in exactly one request — one turn, one
  // connection — and the strip is spent: its rows are in the conversation now, not
  // waiting above it.
  await page.locator(SEND).click()
  await expect.poll(() => chat.bodies.length).toBe(1)
  await expect(page.locator(STAGED_STRIP)).toHaveCount(0)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(3)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
})

// Staging is a keyboard habit of its own: the Enter toggle is about newlines, so the
// chord must mean the same thing under both of its settings — and the newline it must
// not write is only measurable in a browser.
for (const enterSends of [true, false]) {
  const setting = enterSends ? 'Enter sends' : 'Shift+Enter sends'

  test(`Ctrl+Enter stages without sending or writing a newline (${setting})`, async ({ page }) => {
    const chat = await stubChat(page)
    await openComposer(page)
    if (!enterSends) {
      await page.locator(ENTER_TOGGLE).click()
    }
    await expect(page.locator(ENTER_TOGGLE)).toHaveAttribute(
      'aria-pressed',
      enterSends ? 'false' : 'true',
    )

    await page.locator(DRAFT).fill('a line that must not gain a newline')
    await page.keyboard.press('Control+Enter')

    // The same three answers under both settings: the text is in the strip, the box
    // it left is exactly empty (the chord prevented its own default, so no newline
    // landed in it), and nothing was sent.
    await expect(page.locator(STAGED_ROW)).toHaveCount(1)
    await expect(page.locator(STAGED_ROW)).toContainText('a line that must not gain a newline')
    await expect(page.locator(DRAFT)).toHaveValue('')
    await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)
    await expectNoRequest(chat)
  })
}

// A strip of two plus a non-empty draft is three user turns and one reply.
test('a strip of two plus a draft opens one turn of three user messages', async ({ page }) => {
  const chat = await stubChat(page)
  await openComposer(page)

  await stageDraft(page, 'first staged')
  await stageDraft(page, 'second staged')
  await page.locator(DRAFT).fill('the draft')

  // The sending key: the draft is one more turn on the end of the strip, not a
  // precondition for it.
  await page.keyboard.press('Enter')
  await expect.poll(() => chat.bodies.length).toBe(1)

  // The thread the user sees is the thread the model got — three user turns in flush
  // order, and one reply that was opened for all of them.
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(3)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
  expect(chat.bodies[0]?.messages).toEqual([
    { role: 'user', content: 'first staged' },
    { role: 'user', content: 'second staged' },
    { role: 'user', content: 'the draft' },
  ])
})

// A refused send leaves the draft and the strip untouched.
test('a send refused by an unrunnable agent leaves the draft and the strip untouched', async ({
  page,
}) => {
  const chat = await stubChat(page)
  await refuseAgents(page)
  await openComposer(page)

  await stageDraft(page, 'staged one')
  await stageDraft(page, 'staged two')
  await page.locator(DRAFT).fill('the draft')

  await page.keyboard.press('Enter')

  // Nothing moved: the gate is the same one that disables Send and shows the
  // warning, so no request was made, the draft is still in the box and both rows are
  // still staged.
  await expect(page.getByTestId('composer-agent-warning')).toBeVisible()
  await expect(page.locator(SEND)).toBeDisabled()
  await expect(page.locator(DRAFT)).toHaveValue('the draft')
  await expect(page.locator(STAGED_ROW)).toHaveCount(2)
  await expectNoRequest(chat)
})

test('a reply in flight refuses both staging and sending, and moves nothing', async ({ page }) => {
  const chat = await stubChat(page, { mode: 'hold' })
  await openComposer(page)

  await page.locator(DRAFT).fill('the opening')
  await page.keyboard.press('Enter')
  await expect.poll(() => chat.bodies.length).toBe(1)
  // Stop is on screen, which is the app's own statement that a turn is in flight —
  // no timer decides this.
  await expect(page.locator(STOP)).toBeVisible()

  // A strip cannot be non-empty while a reply streams — a send flushes it and
  // staging is refused — so the busy window's observable rule is that the work typed
  // now is neither staged nor sent, and stays exactly where it was.
  await page.locator(DRAFT).fill('typed while the reply streams')
  await expect(page.locator(STAGE)).toBeDisabled()
  await page.keyboard.press('Control+Enter')
  await expect(page.locator(STAGED_ROW)).toHaveCount(0)
  await expect(page.locator(DRAFT)).toHaveValue('typed while the reply streams')

  await page.keyboard.press('Enter')
  await expect(page.locator(DRAFT)).toHaveValue('typed while the reply streams')
  expect(chat.bodies).toHaveLength(1)

  chat.release()
  await expect(page.locator(SEND)).toBeVisible()
})

// One message that would be refused blocks the flush, is named, and leaves the
// others staged.
test('one message that would arrive empty blocks the whole flush and is named', async ({
  page,
}) => {
  const chat = await stubChat(page)
  await openComposer(page)

  await stageDraft(page, 'a good brief')
  // Looks like content in the strip; the server's stripping leaves nothing.
  await stageDraft(page, BLANK)
  await stageDraft(page, 'another good brief')
  await expect(page.locator(STAGED_ROW)).toHaveCount(3)

  await page.locator(SEND).click()

  // All-or-nothing: the flush names the row that would be refused and sends none of
  // the three, because a blank user turn is refused as a whole request.
  await expect(page.getByTestId('composer-error')).toContainText('Nothing was sent')
  await expect(page.getByTestId('composer-error')).toContainText('message 2')
  await expect(page.locator(STAGED_ROW)).toHaveCount(3)
  // The refused row is marked by more than colour: it carries the verdict out loud,
  // as an alert, and the other two do not.
  await expect(page.locator(STAGED_ROW).nth(1).getByRole('alert')).toHaveCount(1)
  await expect(page.locator(STAGED_ROW).nth(0).getByRole('alert')).toHaveCount(0)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)
  await expectNoRequest(chat)
})

// The lifecycle, one gesture per case: Restart wipes the strip, and neither Stop nor
// Pause takes anything the user has staged or typed.
test('Restart clears the strip with the conversation', async ({ page }) => {
  await stubChat(page)
  await openComposer(page)

  await page.locator(DRAFT).fill('a turn already answered')
  await page.keyboard.press('Enter')
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
  await stageDraft(page, 'staged before the restart')
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)

  // The one gesture that wipes everything takes the strip too: a queue that outlived
  // it would be the only survivor of a thread nobody can see.
  await page.locator(RESTART).click()
  await expect(page.locator(STAGED_ROW)).toHaveCount(0)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(0)
})

// Stop ends the turn in flight and takes nothing the user has written. A strip
// cannot be non-empty while a reply streams — a send flushes it and staging is
// refused then — so the browser's observable half of that rule is the work typed
// during the reply: it is exactly where it was when the turn ends, and it stages
// afterwards onto the thread the ended turn left behind.
test('Stop ends the turn and keeps the work written during it', async ({ page }) => {
  const chat = await stubChat(page, { mode: 'hold' })
  await openComposer(page)

  await page.locator(DRAFT).fill('the opening')
  await page.keyboard.press('Enter')
  await expect(page.locator(STOP)).toBeVisible()

  await page.locator(DRAFT).fill('a comment written during the reply')
  await page.locator(STOP).click()
  await expect(page.locator(SEND)).toBeVisible()

  // Nothing the user wrote was part of the turn, so nothing went with it.
  await expect(page.locator(DRAFT)).toHaveValue('a comment written during the reply')
  // …and it is still stageable, onto the thread Stop left behind. Focus is put back
  // on the composer: the click that stopped the reply took it to a button.
  await page.locator(DRAFT).focus()
  await page.keyboard.press('Control+Enter')
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)
  await expect(page.locator(STAGED_ROW)).toContainText('a comment written during the reply')
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(1)
  chat.release()
})

test('Pause ends the reply and keeps the work written during it', async ({ page }) => {
  await stubPause(page)
  const chat = await stubChat(page, { mode: 'hold', body: PAUSE_ACK })
  await openComposer(page)

  await page.locator(DRAFT).fill('the opening')
  await page.keyboard.press('Enter')
  await expect(page.locator(STOP)).toBeVisible()

  await page.locator(DRAFT).fill('a comment written during the reply')
  await page.locator(PAUSE).click()
  // Armed: the button is inert until the stream's own ack lands.
  await expect(page.locator(PAUSE)).toBeDisabled()
  chat.release()
  await expect(page.locator(SEND)).toBeVisible()

  // The paused reply kept its place in the conversation, and the composer keeps what
  // was typed while it ran: neither the abort nor its ack touched it.
  await expect(page.locator(DRAFT)).toHaveValue('a comment written during the reply')
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(1)
})

// A staged image survives edit → re-stage → flush, on its own message.
test('a staged image travels through edit and a second flush onto its own message', async ({
  page,
}) => {
  await enableVision(page)
  const chat = await stubChat(page)
  await openComposer(page)

  await attach(page, 'mockup.png')
  await page.locator(DRAFT).fill('the message that carries the mockup')
  await page.keyboard.press('Control+Enter')
  await stageDraft(page, 'the message that carries nothing')
  await expect(page.locator(STAGED_ROW)).toHaveCount(2)
  await expect(page.locator(STAGED_THUMB)).toHaveCount(1)

  await page.locator(SEND).click()
  await expect.poll(() => chat.bodies.length).toBe(1)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(2)
  // The image rode on its own message: one multimodal turn, one plain one.
  const posted = postedMessages(chat.bodies[0])
  expect(imageParts(posted[0])).toHaveLength(1)
  expect(posted[1]).toEqual({
    role: 'user',
    content: 'the message that carries nothing',
  })

  // Edit-last returns the whole group, and the image with the message it belongs to
  // rather than with the composer.
  await page.locator(MESSAGE_EDIT).click()
  await expect(page.locator(STAGED_ROW)).toHaveCount(2)
  await expect(page.locator(STAGED_THUMB)).toHaveCount(1)
  await expect(page.locator(STAGED_ROW).first().locator('img[alt]')).toHaveCount(1)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)

  // Re-flushed from the strip alone: the image lands on its own message again.
  await page.locator(SEND).click()
  await expect.poll(() => chat.bodies.length).toBe(2)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(2)
  expect(imageParts(postedMessages(chat.bodies[1])[0])).toHaveLength(1)
  expect(imageParts(postedMessages(chat.bodies[1])[1])).toHaveLength(0)
  await expect(
    page.locator(CONVERSATION).locator(USER_CARD).first().locator(MESSAGE_THUMB),
  ).toHaveCount(1)
  await expect(
    page.locator(CONVERSATION).locator(USER_CARD).nth(1).locator(MESSAGE_THUMB),
  ).toHaveCount(0)
})

// Three images on one message are three image parts, and edit-last returns all three.
test('a message with three images sends three image parts and gets all three back', async ({
  page,
}) => {
  await enableVision(page)
  const chat = await stubChat(page)
  await openComposer(page)

  await attach(page, 'one.png')
  await attach(page, 'two.png')
  await attach(page, 'three.png')
  await page.locator(DRAFT).fill('three mockups in one message')
  await page.keyboard.press('Control+Enter')
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)
  await expect(page.locator(STAGED_THUMB)).toHaveCount(3)

  await page.locator(SEND).click()
  await expect.poll(() => chat.bodies.length).toBe(1)
  expect(imageParts(postedMessages(chat.bodies[0])[0])).toHaveLength(3)
  await expect(
    page.locator(CONVERSATION).locator(USER_CARD).first().locator(MESSAGE_THUMB),
  ).toHaveCount(3)

  // The regression this most easily introduces: taking one image back where the
  // gesture used to mean one.
  await page.locator(MESSAGE_EDIT).click()
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)
  await expect(page.locator(STAGED_THUMB)).toHaveCount(3)
})

// A seventh image in a flush is refused where it is added, naming the budget.
test('a seventh image in one flush is refused as it is added, naming the budget', async ({
  page,
}) => {
  await enableVision(page)
  await openComposer(page)

  for (const name of ['1.png', '2.png', '3.png', '4.png', '5.png', '6.png']) {
    await attach(page, name)
  }
  await expect(page.locator(PENDING_IMAGE)).toHaveCount(6)

  // The bound is on the request a flush would make, so it is checked at the moment of
  // attaching and says what the budget is — never discovered at send.
  await page
    .locator(IMAGE_INPUT)
    .setInputFiles({ name: '7.png', mimeType: 'image/png', buffer: PNG })
  await expect(page.getByTestId('composer-error')).toContainText('This image would make 7 images')
  await expect(page.getByTestId('composer-error')).toContainText('at most 6 fit in one turn')
  await expect(page.locator(PENDING_IMAGE)).toHaveCount(6)
})

// The group gesture returns every unanswered user turn, in order, out of the thread,
// and its affordance sits where the group begins.
test('edit-last takes a three-message group, from its first message', async ({ page }) => {
  const chat = await stubChat(page)
  await openComposer(page)

  await stageDraft(page, 'one')
  await stageDraft(page, 'two')
  await page.locator(DRAFT).fill('three')
  await page.keyboard.press('Enter')
  await expect.poll(() => chat.bodies.length).toBe(1)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(3)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)

  // The affordance sits where the group begins — on its first message, and nowhere
  // else — so the gesture is discoverable at the start of the run.
  const edit = page.locator(MESSAGE_EDIT)
  await expect(edit).toHaveCount(1)
  await expect(
    page.locator(CONVERSATION).locator(USER_CARD).first().locator(MESSAGE_EDIT),
  ).toHaveCount(1)

  await edit.click()

  // All three back into the strip, in flush order, and all three out of the thread:
  // the group is what was unanswered, not one message of it.
  await expect(page.locator(STAGED_ROW)).toHaveCount(3)
  await expect(page.locator(STAGED_ROW).nth(0)).toContainText('one')
  await expect(page.locator(STAGED_ROW).nth(1)).toContainText('two')
  await expect(page.locator(STAGED_ROW).nth(2)).toContainText('three')
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(0)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(0)
})

// The session round trip: the file holds the multi-message turn, the strip never
// enters it, and loading brings the same turns back.
test('a saved session of a multi-message turn reloads as the same turns', async ({ page }) => {
  const chat = await stubChat(page)
  await openComposer(page)

  await stageDraft(page, 'first of the set')
  await stageDraft(page, 'second of the set')
  await page.locator(DRAFT).fill('third of the set')
  await page.keyboard.press('Enter')
  await expect.poll(() => chat.bodies.length).toBe(1)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(3)

  // A message staged now is the control: the file holds the thread alone, so a
  // staged row travels in neither direction.
  await stageDraft(page, 'staged and never sent')

  const started = page.waitForEvent('download')
  await page.getByTestId('composer-save-session').click()
  const path = await (await started).path()
  const file = JSON.parse(fs.readFileSync(path, 'utf8'))
  expect(file.messages.map((message: { role: string }) => message.role)).toEqual([
    'user',
    'user',
    'user',
    'assistant',
  ])
  expect(file.messages.slice(0, 3).map((message: { content: string }) => message.content)).toEqual([
    'first of the set',
    'second of the set',
    'third of the set',
  ])
  expect(JSON.stringify(file)).not.toContain('staged and never sent')

  // The round trip through the loader: the same turns come back, and the strip
  // belongs to the conversation this file replaced.
  page.once('dialog', (dialog) => void dialog.accept())
  await page.locator(SESSION_INPUT).setInputFiles(path)
  await expect(page.locator(CONVERSATION).locator(USER_CARD)).toHaveCount(3)
  await expect(page.locator(CONVERSATION).locator(USER_CARD).first()).toContainText(
    'first of the set',
  )
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
  await expect(page.locator(STAGED_ROW)).toHaveCount(0)
})

// Batch mode builds its own request and never reads the strip, so a non-empty strip
// leaves the dialog's own rules — and its dismissal — untouched.
test('a non-empty strip neither joins nor blocks a batch launch', async ({ page }) => {
  await stubChat(page)
  await openComposer(page)

  await stageDraft(page, 'staged before the lot')

  // The dialog opens on its own rules, which never read the strip, and dismissing it
  // leaves the strip exactly as it was. No lot is started.
  await page.getByTestId('composer-batch').click()
  const dialog = page.getByTestId('batch-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator(STAGED_ROW)).toHaveCount(1)
  await expect(page.locator(STAGED_ROW)).toContainText('staged before the lot')
  // The strip is composer input: it never reaches the conversation panel.
  await expect(page.locator(CONVERSATION).locator(STAGED_STRIP)).toHaveCount(0)
  await expect(page.locator(COMPOSER).locator(STAGED_STRIP)).toHaveCount(1)
})

// One reply, one connection: the flush of a three-message strip is a single
// `/api/chat`, and the stub's whole answer arrives on that one response.
test('a three-message flush opens one connection and closes it once', async ({ page }) => {
  const chat = await stubChat(page, { body: replyFrames(REPLY_TEXT) })
  await openComposer(page)

  await stageDraft(page, 'alpha')
  await stageDraft(page, 'beta')
  await page.locator(DRAFT).fill('gamma')
  await page.locator(SEND).click()

  await expect.poll(() => chat.bodies.length).toBe(1)
  expect(chat.bodies[0]?.messages).toEqual([
    { role: 'user', content: 'alpha' },
    { role: 'user', content: 'beta' },
    { role: 'user', content: 'gamma' },
  ])
  // The turn ended on the stream's own terminal frame: the composer is back to Send,
  // and the answer is the stub's, whole.
  await expect(page.locator(SEND)).toBeVisible()
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toHaveCount(1)
  await expect(page.locator(CONVERSATION).locator(REPLY_CARD)).toContainText(REPLY_TEXT)
  await expect(page.getByTestId('composer-error')).toHaveCount(0)
})
