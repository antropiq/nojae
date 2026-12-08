import { expect, test } from '@playwright/test'

import {
  NOTICE_ERROR,
  TREE_NAME_INPUT,
  TREE_NAME_INPUT_ERROR,
  existsOnDisk,
  openEditor,
  resetScratch,
  teardownScratch,
  useMenuItem,
  waitForShellsGone,
} from './support/editor'

// The backend refusals in the interface's language (i18nb): a refusal the real
// FastAPI app raises is rendered through the backend's catalogue in the
// language the app asked for, and the switch is live — no restart anywhere.
//
// The refusal is the Editor's own policy gate: the scratch workspace's seeded
// policy hides `.git`, so creating it through the tree is refused by the real
// server with the sentence that names the rule — the same refusal `02` asserts
// in its own words. The language is moved through the app's own Settings
// dialog (the bar's button, the Language section's radio — the user's gesture,
// not a store poke), and the **same** create is performed again in each
// language: one gesture, two sentences, the difference is the language the app
// carries on its requests.

const HIDDEN_NAME = '.git'

test.beforeEach(async ({ request }) => {
  // The previous test's shell can still be dying when this hook runs.
  await waitForShellsGone(request)
  resetScratch()
})

test.afterEach(async ({ context, request }) => {
  await teardownScratch(context, request)
})

/** The Language section's radio as a user clicks it, and the app redrawn. */
async function chooseLanguage(page: import('@playwright/test').Page, code: string): Promise<void> {
  await page.getByTestId('appbar-settings').click()
  const dialog = page.getByTestId('settings-dialog')
  await expect(dialog).toBeVisible()
  await page.getByTestId('settings-section-language').click()
  await page.getByTestId(`language-option-${code}`).click()
  await page.getByTestId('settings-close').click()
  await expect(dialog).toBeHidden()
}

/** One refused create through the tree, and the server's sentence it draws. */
async function refusedCreate(page: import('@playwright/test').Page): Promise<string> {
  await useMenuItem(page, '', 'new-file')
  await page.locator(TREE_NAME_INPUT).fill(HIDDEN_NAME)
  await page.keyboard.press('Enter')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toBeVisible()
  const sentence = await page.locator(TREE_NAME_INPUT_ERROR).innerText()
  await page.keyboard.press('Escape')
  return sentence
}

test('a backend refusal follows the interface language, live', async ({ page }) => {
  await openEditor(page)

  // The tab starts in English (a fresh profile, no stored preference): the
  // refused create draws the English refusal.
  await chooseLanguage(page, 'en')
  expect(await refusedCreate(page)).toContain('Refused by the workspace policy')
  expect(existsOnDisk(HIDDEN_NAME)).toBe(false)

  // The live switch — the Settings dialog's own radio — to French, and the
  // same create again: the refusal comes back in French, with no restart.
  await chooseLanguage(page, 'fr')
  expect(await refusedCreate(page)).toContain('Refusé par la règle de l\'espace de travail')
  expect(existsOnDisk(HIDDEN_NAME)).toBe(false)

  // And back to English: the same gesture, the English sentence again.
  await chooseLanguage(page, 'en')
  expect(await refusedCreate(page)).toContain('Refused by the workspace policy')
  expect(existsOnDisk(HIDDEN_NAME)).toBe(false)

  // The refusal reached the tree's notice too, on the last pass: nothing was
  // created, and the notice carries the same sentence the input showed.
  await expect(page.locator(NOTICE_ERROR).first()).toContainText(HIDDEN_NAME)
})