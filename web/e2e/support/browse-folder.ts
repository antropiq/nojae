/// <reference types="node" />

import { expect, type Locator, type Page } from '@playwright/test'

// The Browse for folder dialog's handles: the app's only way to change a tab's
// folder. A testid is a contract with the specs, so the names are spelled once
// here — a rename in `src/` then fails the specs that use them in the same
// change instead of turning an assertion into a no-op.

export const BROWSE_DIALOG = '[data-testid="browse-folder-dialog"]'
/** The folder the walk is standing in. */
export const BROWSE_CURRENT = '[data-testid="browse-folder-current"]'
export const BROWSE_UP = '[data-testid="browse-folder-up"]'
/** The chosen folder, as a full path — what Apply will ask about. */
export const BROWSE_CHOSEN = '[data-testid="browse-folder-chosen"]'
/** The dialog's refusal line: the server's sentence, verbatim. */
export const BROWSE_MESSAGE = '[data-testid="browse-folder-message"]'
export const BROWSE_APPLY = '[data-testid="browse-folder-apply"]'
export const BROWSE_DISMISS = '[data-testid="browse-folder-dismiss"]'
/** The verbs-band button that adds the ready-to-modify creation row. */
export const BROWSE_CREATE = '[data-testid="browse-folder-create"]'
/** The creation row, and the name field it holds. */
export const BROWSE_NEW_ENTRY = '[data-testid="browse-folder-new-entry"]'
export const BROWSE_NEW_NAME = '[data-testid="browse-folder-new-name"]'
/** A chosen row: the dialog's own statement that a press chose it. Material
 * owns the class, so it is read through a class match, never an attribute. */
const CHOSEN = /Mui-selected/

/** One folder row, addressed by the name its level shows. The walk and the
 * specs both reach a row through this, so a rename fails them together. */
export function browseEntry(page: Page, name: string): Locator {
  return page.getByTestId(`browse-folder-entry-${name}`)
}

/** The fold both spellings of a path are compared under: the host's own
 * separators never enter a match. */
export const fold = (value: string): string => value.replaceAll('\\', '/')

/** The segment lists of two folded paths, deepest name last. A rooted path's
 * leading empty segment is part of both lists, so the two share their shape
 * and a plain tail cut compares depths fairly. */
const segments = (value: string): string[] => fold(value).split('/')

/** The name of one folder: its last segment — the name its own level shows it
 * under, whatever the host spelled the path with. */
export function nameOf(folder: string): string {
  const parts = segments(folder)
  return parts[parts.length - 1] ?? ''
}

/** The names still to walk, outermost first: the target's segments below the
 * folder the walk stands on. Empty when the walk is on the target, above it,
 * or outside its branch — those are chosen where they are reached, never
 * walked into. */
export function segmentsBelow(current: string, target: string): string[] {
  const stand = segments(current)
  const wanted = segments(target)
  if (wanted.length <= stand.length) return []
  const sameBranch = stand.every((segment, index) => segment === wanted[index])
  return sameBranch ? wanted.slice(stand.length) : []
}

/**
 * The move as a user performs it, shared by every suite: the app bar button,
 * the dialog's walk, then Apply.
 *
 * The dialog browses by absolute folder, so the walk climbs **up** — one
 * press per level, to the drive top when the target is outside the walk's
 * own branch — until the target's level is in view, then descends by the
 * target's own names, a row chosen by its first press and walked into by its
 * second. A move the dialog declines (the tab is already on the folder) never
 * reaches Apply — the bar's label already holds it.
 *
 * The wait is for the **response**, not for the label, so a failure reports the
 * server's own sentence; the label then adopts the **resolved** folder.
 */
export async function setRoot(page: Page, target: string): Promise<void> {
  const label = page.getByTestId('appbar-location-field')
  // The boot read adopts this tab's remembered folder, and until it has landed
  // the label is empty. Waiting it out is what keeps a "no-op" reading from
  // starting a walk that the adoption then overwrites.
  await expect(label).not.toHaveText('')
  if (fold(await label.innerText()) === fold(target)) return

  const button = page.getByTestId('appbar-location-set')
  await expect(button).toBeEnabled()
  await button.click()
  const dialog = page.getByTestId('browse-folder-dialog')
  await expect(dialog).toBeVisible()

  const currentLine = page.getByTestId('browse-folder-current')
  const up = page.getByTestId('browse-folder-up')
  let current = fold(await currentLine.innerText())
  // The level that shows the target: standing on it, or holding it as a row.
  // A target outside the walk's own branch is only ever shown from above, so
  // the climb runs to the drive top before the descent starts.
  while (segmentsBelow(current, target).length === 0 && current !== '/') {
    await expect(up).toBeEnabled()
    await up.click()
    await expect.poll(async () => fold(await currentLine.innerText())).not.toBe(current)
    current = fold(await currentLine.innerText())
  }

  const names = segmentsBelow(current, target)
  if (names.length === 0) {
    // The target is the folder the level stands on or shows: it is chosen
    // where it is, by the name its own level gives it.
    const row = browseEntry(page, nameOf(target))
    await row.click()
    await expect(row).toHaveClass(CHOSEN)
  } else {
    for (const [index, name] of names.entries()) {
      const row = browseEntry(page, name)
      await row.click()
      await expect(row).toHaveClass(CHOSEN)
      if (index < names.length - 1) {
        // The same row press walks into the folder it chose: the level
        // answers with the folder itself, and the walk descends by name.
        await row.click()
        await expect
          .poll(async () => fold(await currentLine.innerText()))
          .toBe(`${fold(current)}/${name}`)
        current = fold(await currentLine.innerText())
      }
    }
  }

  await expect(page.getByTestId('browse-folder-chosen')).toHaveText(target)
  const applied = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/workspace' &&
      res.request().method() === 'GET' &&
      res.url().includes('workspace='),
  )
  await page.getByTestId('browse-folder-apply').click()
  const res = await applied
  expect(res.ok(), `the workspace move failed: ${await res.text()}`).toBe(true)
  await expect(dialog).toBeHidden()
  // The label adopts the folder the **server** answered, so it is compared
  // against the response, never against the walked text.
  const resolved = String((await res.json()).workspace)
  await expect
    .poll(async () => fold(await label.innerText()))
    .toBe(fold(resolved))
}

/**
 * The **Create folder** gesture as a user performs it: the verbs-band button,
 * the typed name, Enter. The new folder becomes the chosen one, so the caller
 * then walks to Apply like any other choice.
 */
export async function createFolderIn(page: Page, name: string): Promise<void> {
  await page.getByTestId('browse-folder-create').click()
  const field = page.getByTestId('browse-folder-new-name')
  await expect(field).toBeVisible()
  await field.fill(name)
  await field.press('Enter')
  await expect(page.getByTestId('browse-folder-new-entry')).toBeHidden()
}
