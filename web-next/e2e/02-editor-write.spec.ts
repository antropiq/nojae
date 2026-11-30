import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

import {
  CLOSE_DIALOG,
  CLOSE_DISCARD,
  CLOSE_SAVE,
  CODE_SURFACE,
  NOTICE_ERROR,
  NOTICE_WARN,
  PREVIEW_NOTE,
  PREVIEW_SURFACE,
  SAVE_BUTTON,
  TAB,
  TAB_CLOSE,
  TAB_DIRTY,
  TAB_LABEL,
  TAB_NAME,
  TAB_STALE,
  TAB_STRIP,
  TREE_MODE_BADGE,
  TREE_MOVE_CONFIRM,
  TREE_MOVE_DESTINATION,
  TREE_MOVE_DIALOG,
  TREE_MOVE_ERROR,
  TREE_MOVE_HINT,
  TREE_MOVE_LIST,
  TREE_MOVE_TITLE,
  TREE_NAME_INPUT,
  TREE_NAME_INPUT_ERROR,
  TREE_DELETE_CONFIRM,
  TREE_DELETE_DIALOG,
  TREE_DELETE_TITLE,
  TRASH_BATCH,
  WORKSPACE,
  basename,
  create,
  diskExists,
  diskText,
  existsOnDisk,
  focusPane,
  goToLine,
  installationRoot,
  menuLabels,
  noticeFor,
  openEditor,
  openFile,
  openFolders,
  pointTabAt,
  resetScratch,
  row,
  rowLine,
  seed,
  seedOnDisk,
  tabFor,
  teardownScratch,
  terminalPid,
  typeAtEnd,
  useMenuItem,
  viewport,
  waitForShellsGone,
} from './support/editor'

// The Editor's write loop as a human performs it: create, type, save, reload, rename,
// delete, move — and the refusals a user meets on the way.
//
// This is the cheapest end-to-end proof in the repo: every step is the app's own Editor
// surface and **no LLM call is needed**. The server is the witness for the result (the
// file is read back through the API, never inferred from what the DOM drew), and the
// server's *wording* is part of the assertion for the refusals: a rule a human cannot
// read or change is a rule that gets worked around, so each refusal here is asserted by
// the sentence that names the level and the pattern.
//
// **The scratch is the tab's workspace.** Every workspace-scoped request names it in the
// `workspace` field, and the page is pointed at it through the app bar's field exactly as
// a user points a tab. The tree's paths are therefore relative to the scratch folder, not
// to the repository: `inner/note.txt` is the file the app addresses, while the disk
// witness is that path under the scratch. Each test starts by removing and recreating the
// scratch with node's `fs`; a workspace is seeded by the pool when its tools are first
// asked for, so the `.nojae` folder that admission leaves is reserved and must be removed
// from outside the app.
//
// The specs of this gate (02, 06, 07, 08, 14) share **one** scratch folder: the pool
// bounds how many workspaces may be live at once, and a distinct name per spec would spend
// the bound on test scaffolding. Workers stay at one, so the specs never see each other's
// files; each resets the folder before its own test.
//
// ---------------------------------------------------------------------------
// What each case carries of the Phase 3 exit criteria:
//
//   * "Editor writes are refused while a reply streams" — the badge case below drives the
//     gate itself (the pane's writability verdict, its wording, and the save button that
//     follows it); the streaming half of that verdict is carried by the unit suite
//     (`editorWriteMatrix`, `editorMode`), because no spec in this file may depend on a
//     model answering. The write routes' own server-side gate is asserted in
//     `tests/test_editorfs_write.py`.
//   * "Monaco and xterm load only inside the lazy subtree" — the preview case is the one
//     that proves a *rendered* tab costs no Monaco surface, and the chunk graph itself is
//     read from the build (see the commit body: the plan says this check is observed, not
//     asserted).
//   * "Both tabs mounted at once" — the round-trip case at the end of this file, and the
//     three Editor cases of `03-workspace-switch` that the WorkBench gate said this gate
//     would re-add (a move closing the tabs of the root it leaves, the notice for a tab
//     closed dirty, a delete trashing under the moved workspace) are the three after it.

const NESTED = 'nested'
const OTHER = 'other'

/** The three same-parent files a batch is made of, plus the destination that exists. */
async function seedScratchTree(request: import('@playwright/test').APIRequestContext) {
  for (const dir of [NESTED, OTHER]) {
    expect((await create(request, dir, true)).ok(), `could not create ${dir}`).toBe(true)
  }
  for (const name of ['a.any', 'b.any', 'c.any']) {
    await seed(request, `${NESTED}/${name}`, `contents of ${name}`)
  }
}

test.beforeEach(async ({ request }) => {
  // The previous test's shell can still be dying when this hook runs.
  await waitForShellsGone(request)
  resetScratch()
})

test.afterEach(async ({ context, request }) => {
  // Fixtures outlive `afterEach`, so the tab that holds the shell is still open when this
  // hook runs: close it first, wait for its teardown, delete.
  await teardownScratch(context, request)
})

test('create, type, save, reload — the bytes are on disk, not just on screen', async ({
  page,
  request,
}) => {
  await openEditor(page)

  // A folder and a file inside it, both from the tree's own menu.
  await useMenuItem(page, '', 'new-folder')
  await page.locator(TREE_NAME_INPUT).fill('inner')
  await page.keyboard.press('Enter')
  // The row arrived, it is a folder row, and the create **opened** it: the flow expands
  // the branch it just made, so the next New file… can be typed straight into it — which
  // is what the two lines below depend on.
  await expect(row(page, 'inner')).toHaveAttribute('data-dir', 'true')
  await expect(row(page, 'inner')).toHaveAttribute('aria-expanded', 'true')

  await useMenuItem(page, 'inner', 'new-file')
  await page.locator(TREE_NAME_INPUT).fill('note.txt')
  await page.keyboard.press('Enter')

  // …and the folder that now holds it is still an open branch.
  await expect(row(page, 'inner')).toHaveAttribute('aria-expanded', 'true')

  // A created file arrives as a *clean* buffer: it is on disk, and the pane agrees with
  // it. The row and the disk both say so.
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_LABEL)).toHaveText('note.txt')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  expect(await diskExists(request, 'inner/note.txt')).toBe(true)

  // Typing makes it dirty — the dot, the strip's title, the enabled Save.
  await typeAtEnd(page, 'written from e2e')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
  await expect(page.locator(TAB_STRIP)).toHaveAttribute('title', '1 unsaved')
  await expect(page.locator(SAVE_BUTTON)).toBeEnabled()

  // Ctrl+S: the dot going away is what says the write landed.
  await page.keyboard.press('Control+s')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(page.locator(SAVE_BUTTON)).toBeDisabled()
  await expect(page.locator(NOTICE_ERROR)).toHaveCount(0)
  expect(await diskText(request, 'inner/note.txt')).toBe('written from e2e')

  // A reload re-reads the same text, so the buffer was never the only copy.
  await page.reload()
  await openEditor(page)
  await openFolders(page, 'inner')
  await openFile(page, 'inner/note.txt')
  await expect(page.locator(TAB_LABEL)).toHaveText('note.txt')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  expect(await diskText(request, 'inner/note.txt')).toBe('written from e2e')
})

// The other half of the chevron rule, on a branch the user never opened: a folder row is
// only worth an arrow when its listing says there is something below it, and that answer
// is the server's (`children` on the row). A folder with nothing to expand carries **no
// `aria-expanded` at all** rather than `false` — the old tree stamped the attribute on
// every folder row whatever it held, which is how a tree ends up promising an empty
// branch.
test('a closed folder with nothing below it offers no branch', async ({ page, request }) => {
  // Seeded through the API, so neither branch was ever opened and the create flow never
  // expanded one.
  expect((await create(request, 'barren', true)).ok()).toBe(true)
  expect((await create(request, 'fruitful', true)).ok()).toBe(true)
  expect((await create(request, 'fruitful/one.txt')).ok()).toBe(true)

  await openEditor(page)

  await expect(row(page, 'barren')).toHaveAttribute('data-dir', 'true')
  await expect(row(page, 'barren')).not.toHaveAttribute('aria-expanded')
  // The sibling that does hold something is a branch: the attribute is there, and says
  // closed.
  await expect(row(page, 'fruitful')).toHaveAttribute('aria-expanded', 'false')
})

test('rename from the menu — the row moves, the chip follows, the buffer saves to the new path', async ({
  page,
  request,
}) => {
  await seed(request, 'renamed-me.txt', 'keep me')

  await openEditor(page)
  await openFile(page, 'renamed-me.txt')

  // Dirty it *first*: the proof is that a dirty buffer stays dirty across the move, and
  // its save token is still valid at the new path.
  await typeAtEnd(page, ' and edited here')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  await useMenuItem(page, 'renamed-me.txt', 'rename')
  const input = page.locator(TREE_NAME_INPUT)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('renamed-me.txt')
  await input.fill('moved-name.txt')
  await page.keyboard.press('Enter')

  await expect(row(page, 'moved-name.txt')).toBeVisible()
  await expect(row(page, 'renamed-me.txt')).toHaveCount(0)
  expect(await diskExists(request, 'renamed-me.txt')).toBe(false)
  expect(await diskExists(request, 'moved-name.txt')).toBe(true)

  // Same tab, new label, still dirty, still the only tab.
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_LABEL)).toHaveText('moved-name.txt')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  await page.keyboard.press('Control+s')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(page.locator(NOTICE_ERROR)).toHaveCount(0)
  expect(await diskText(request, 'moved-name.txt')).toBe('keep me and edited here')
})

test('delete — the row is gone, and the notice names the trash folder the route used', async ({
  page,
  request,
}) => {
  await create(request, 'keep-me-anyway.txt')

  await openEditor(page)

  await useMenuItem(page, 'keep-me-anyway.txt', 'delete')
  const dialog = page.locator(TREE_DELETE_DIALOG)
  await expect(dialog).toBeVisible()
  await expect(page.locator(TREE_DELETE_TITLE)).toHaveText('Delete keep-me-anyway.txt')
  // Cancel is the default answer of a confirm, so Esc keeps the file.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(await diskExists(request, 'keep-me-anyway.txt')).toBe(true)

  await useMenuItem(page, 'keep-me-anyway.txt', 'delete')
  await expect(dialog).toBeVisible()
  // The notice quotes the route's answer, so the assertion compares the two instead of
  // pattern-matching a folder name the server invents per delete.
  const responsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/fs/file') && res.request().method() === 'DELETE',
  )
  await page.locator(TREE_DELETE_CONFIRM).click()
  const body = await (await responsePromise).json()
  expect(body.dir).toBe(false)

  await expect(row(page, 'keep-me-anyway.txt')).toHaveCount(0)
  // The confirmation is the dialog's promise kept: the path, and the batch the route
  // actually moved it into.
  const notice = noticeFor(page, 'ok', 'keep-me-anyway.txt')
  await expect(notice).toContainText('keep-me-anyway.txt')
  await expect(notice).toContainText(body.trashedTo)

  // The batch is named **working-location**-relative so a human can cd to it, it is real,
  // and it holds the *path* that was deleted — the layout that makes a restore a plain
  // mv. (The timestamp inside the name is deliberately not asserted on.) The trash now
  // sits in the workspace's reserved folder, which is hidden from the tree, the read and
  // the write routes in *every* workspace — so `existsOnDisk`, which joins the folder the
  // server itself reports, is the only witness left, and asserting on it is the point.
  expect(body.trashedTo).toContain(`${TRASH_BATCH}/`)
  expect(existsOnDisk(body.trashedTo)).toBe(true)
  expect(existsOnDisk(`${body.trashedTo}/keep-me-anyway.txt`)).toBe(true)
  expect(await diskExists(request, 'keep-me-anyway.txt')).toBe(false)

  // And the reserved folder that holds it is not a side door: the pane cannot list or
  // read it, whatever the batch inside.
  const trashedCopy = `${body.trashedTo}/keep-me-anyway.txt`
  expect(
    (
      await request.get('/api/fs/tree', { params: { workspace: WORKSPACE, path: '.nojae' } })
    ).status(),
  ).toBe(404)
  expect(
    (
      await request.get('/api/fs/file', { params: { workspace: WORKSPACE, path: trashedCopy } })
    ).status(),
  ).toBe(404)
})

test('each row offers exactly what it can honour', async ({ page, request }) => {
  await openEditor(page)
  expect((await create(request, 'menu.txt')).ok()).toBe(true)
  // A markdown sibling, so the one difference between the two rows is the *name* the row
  // carries — `isMarkdown` is derived from it, before any read happens.
  expect((await create(request, 'menu.md')).ok()).toBe(true)
  // A folder row has its own verb set (it adds Rename/Delete); one is seeded so the
  // difference is asserted on a row that exists, not on the root.
  expect((await create(request, 'menu-folder', true)).ok()).toBe(true)
  await useMenuItem(page, '', 'refresh')

  // The root lists its own actions but is never renamable or deletable; an untracked file
  // with no buffer offers neither View diff… nor Close.
  expect(await menuLabels(page, '')).toEqual([
    'Search…',
    'New file…',
    'New folder…',
    'Refresh',
    'Copy relative path',
  ])
  expect(await menuLabels(page, 'menu-folder')).toEqual([
    'Search…',
    'New file…',
    'New folder…',
    'Rename…',
    'Delete',
    'Refresh',
    'Copy relative path',
  ])
  expect(await menuLabels(page, 'menu.txt')).toEqual([
    'Open',
    'Search…',
    'Rename…',
    'Move to…',
    'Delete',
    'Copy relative path',
  ])
  // The `.md` row is the only difference, and it adds exactly Preview.
  expect(await menuLabels(page, 'menu.md')).toEqual([
    'Open',
    'Search…',
    'Preview',
    'Rename…',
    'Move to…',
    'Delete',
    'Copy relative path',
  ])
})

// The batch move — marked rows, one destination folder, one request. This is the only
// layer that can show what jsdom cannot: a `Ctrl`+click that marks two rows, marks that
// are *visible* (the row's own marker, `aria-selected` and the navigator's count line), a
// dialog that survives a refusal with the typed value still in it, the exact text of a
// prefill, and two files that land on disk.
//
// Nothing here needs a model: every step is the Editor surface plus the write route.
// Success is asserted on the **server** (`/api/fs/stat`), the refusal on the **server's
// own sentence**; the DOM is only the evidence that the user was shown the row move.

// `Ctrl`+click *is* the marking gesture, so it is performed as the user performs it
// rather than by reaching into a store.
//
// **`ControlOrMeta`, never a bare `Control`.** On the macOS hosts this app runs on, a
// left click held with Ctrl *is* the right-click gesture: Chromium answers it with
// `contextmenu` and no `click` at all, so the row is never marked and the tree's context
// menu opens over it — and then intercepts the pointer for the next `markRow`, which is
// the timeout this spelling avoids. `ControlOrMeta` resolves to Ctrl on Windows and Linux
// and to Cmd on macOS, and the tree's own gesture handler accepts both (`select` reads
// `ctrlKey || metaKey`), so this is the same marking gesture on either platform with no
// menu in the way. Keyboard chords are the opposite case and stay `Control+…`: a keydown
// carries Ctrl honestly on macOS, and the chord rule accepts either modifier.
async function markRow(page: import('@playwright/test').Page, target: string): Promise<void> {
  await rowLine(page, target).click({ modifiers: ['ControlOrMeta'] })
}

// "Before any request goes out" needs a counter, not a hope: the only honest form of the
// claim that a client-side refusal costs no round trip.
function countMoveRequests(page: import('@playwright/test').Page): () => number {
  let count = 0
  page.on('request', (request) => {
    if (request.url().includes('/api/fs/move-batch')) count += 1
  })
  return () => count
}

test('a marked batch moves to another folder — rows, disk and a dirty buffer all follow', async ({
  page,
  request,
}) => {
  const a = `${NESTED}/a.any`
  const b = `${NESTED}/b.any`
  const c = `${NESTED}/c.any`
  await seedScratchTree(request)

  await openEditor(page)
  await openFolders(page, NESTED, OTHER)

  // The marks, and their being *visible*: two rows in, one row out, each answer read
  // three ways — the row's own marker attribute, `aria-selected` (a multi-selectable tree
  // reports its selected set) and the navigator's count line.
  await markRow(page, a)
  await markRow(page, b)
  for (const target of [a, b]) {
    const branch = row(page, target)
    await expect(branch).toHaveAttribute('data-marked', '')
    await expect(branch).toHaveAttribute('aria-selected', 'true')
  }
  const unmarked = row(page, c)
  await expect(unmarked).not.toHaveAttribute('data-marked')
  await expect(unmarked).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByTestId('tree-mark-count')).toHaveText('2 selected')

  // A marked row of a same-parent set: the subject is the whole set.
  await useMenuItem(page, a, 'move-batch')
  await expect(page.locator(TREE_MOVE_DIALOG)).toBeVisible()
  await expect(page.locator(TREE_MOVE_TITLE)).toHaveText('Move 2 files')
  await expect(page.locator(TREE_MOVE_LIST).locator('p')).toHaveText([a, b])
  await expect(page.locator(TREE_MOVE_DESTINATION)).toHaveValue(NESTED)

  await page.locator(TREE_MOVE_DESTINATION).fill(OTHER)
  await page.locator(TREE_MOVE_CONFIRM).click()

  // The tree shows them there, and the server says they are there — the second is the
  // witness, the first is only what the user was shown.
  await expect(row(page, `${OTHER}/a.any`)).toBeVisible()
  await expect(row(page, `${OTHER}/b.any`)).toBeVisible()
  await expect(row(page, `${OTHER}/c.any`)).toHaveCount(0)
  await expect(row(page, a)).toHaveCount(0)
  expect(await diskExists(request, a)).toBe(false)
  expect(await diskExists(request, b)).toBe(false)
  expect(await diskExists(request, `${OTHER}/a.any`)).toBe(true)
  expect(await diskExists(request, `${OTHER}/b.any`)).toBe(true)
  expect(await diskExists(request, c)).toBe(true)
  await expect(page.locator(NOTICE_ERROR)).toHaveCount(0)
  // **One** notice for the whole batch, naming the count and the destination.
  const notice = noticeFor(page, 'ok', OTHER)
  await expect(notice).toContainText('Moved 2 files')
  await expect(notice).toContainText(OTHER)

  // The rename test's proof at batch scale. Both rows are `Ctrl`+clicked, which marks
  // them *and* selects them, so the marks and the buffers arrive in one gesture: both
  // files are open in the strip, and the last row clicked is the active one — that is
  // what is typed into. The pair then moves back with the edit still unwritten.
  await markRow(page, `${OTHER}/a.any`)
  await markRow(page, `${OTHER}/b.any`)
  await typeAtEnd(page, ' edited here')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  await useMenuItem(page, `${OTHER}/a.any`, 'move-batch')
  // Prefilled with the batch's own parent, spelled the way the tree spells it.
  await expect(page.locator(TREE_MOVE_DESTINATION)).toHaveValue(OTHER)
  await page.locator(TREE_MOVE_DESTINATION).fill(NESTED)
  await page.locator(TREE_MOVE_CONFIRM).click()

  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
  // **Both** chips name the new paths: the re-point runs for every entry of the batch,
  // before any re-list. Waiting for this is waiting for the batch's own reconciliation
  // rather than for a pause — a Ctrl+S sent while the modal's round trip is still running
  // would post the pre-move path and come back refused, which is the race the ordering of
  // the flow exists to close.
  await expect(tabFor(page, `${NESTED}/a.any`)).toHaveCount(1)
  await expect(tabFor(page, b)).toHaveCount(1)
  // The buffer was re-pointed, not orphaned: the records move before any re-list, so the
  // freshness probe never sees a path that merely *left*.
  await expect(page.locator(TAB_STALE)).toHaveCount(0)
  await expect(row(page, b)).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(page.locator(NOTICE_ERROR)).toHaveCount(0)
  expect(await diskText(request, `${OTHER}/b.any`)).toBe(null)
  expect(await diskText(request, b)).toBe('contents of b.any edited here')
})

test('a single right-click with no marks is the N=1 case, prefilled with the file’s own folder', async ({
  page,
  request,
}) => {
  const a = `${NESTED}/a.any`
  await seedScratchTree(request)

  await openEditor(page)
  await openFolders(page, NESTED, OTHER)
  // A buffer first, so the same tab can be checked at the other end: the batch
  // re-points the records that name a moved path.
  await openFile(page, a)
  await expect(page.locator(TAB)).toHaveCount(1)

  await useMenuItem(page, a, 'move-batch')
  const prefill = await page.locator(TREE_MOVE_DESTINATION).inputValue()
  // Exactly the tree's own spelling: not the bare `nested`, and not the absolute working
  // location (every path this app holds is relative).
  expect(prefill).toBe(NESTED)
  expect(prefill).not.toContain(WORKSPACE)

  // The prefill is also the no-op case, and it explains itself: the sentence is showing
  // and the button is disabled, so the edit *is* the enable.
  await expect(page.locator(TREE_MOVE_ERROR)).toHaveText('That is where they already are')
  await expect(page.locator(TREE_MOVE_CONFIRM)).toBeDisabled()

  await page.locator(TREE_MOVE_DESTINATION).fill(OTHER)
  await expect(page.locator(TREE_MOVE_CONFIRM)).toBeEnabled()
  await expect(page.locator(TREE_MOVE_TITLE)).toHaveText('Move 1 file')
  await page.locator(TREE_MOVE_CONFIRM).click()

  await expect(row(page, `${OTHER}/a.any`)).toBeVisible()
  await expect(row(page, a)).toHaveCount(0)
  expect(await diskExists(request, a)).toBe(false)
  expect(await diskExists(request, `${OTHER}/a.any`)).toBe(true)
  // The tab is the same tab, re-pointed: a chip's `title` is the record's path.
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_LABEL)).toHaveText('a.any')
  await expect(tabFor(page, `${OTHER}/a.any`)).toHaveCount(1)
})

test('a refusal leaves the dialog open with what was typed, in the server’s words, and nothing moved', async ({
  page,
  request,
}) => {
  const a = `${NESTED}/a.any`
  const b = `${NESTED}/b.any`
  await seedScratchTree(request)

  await openEditor(page)
  await openFolders(page, NESTED, OTHER)
  await markRow(page, a)
  await markRow(page, b)
  await useMenuItem(page, a, 'move-batch')
  await expect(page.locator(TREE_MOVE_DIALOG)).toBeVisible()

  await page.locator(TREE_MOVE_DESTINATION).fill('nope')
  await page.locator(TREE_MOVE_CONFIRM).click()

  // Still open, still holding the typed value: the fix is an edit, not a restart.
  await expect(page.locator(TREE_MOVE_DIALOG)).toBeVisible()
  await expect(page.locator(TREE_MOVE_DESTINATION)).toHaveValue('nope')
  // The server's own sentence, naming the folder it looked for — the promise the hint
  // under the field made before anything was sent.
  await expect(page.locator(TREE_MOVE_ERROR)).toContainText('Parent folder does not exist')
  await expect(page.locator(TREE_MOVE_ERROR)).toContainText('nope')
  await expect(page.locator(TREE_MOVE_HINT)).toContainText('The folder must already exist')

  // Every source is still at home, on disk: one request, nothing applied.
  expect(await diskExists(request, a)).toBe(true)
  expect(await diskExists(request, b)).toBe(true)
  expect(await diskExists(request, `${OTHER}/a.any`)).toBe(false)
  await expect(page.locator(NOTICE_ERROR).first()).toContainText('Could not move 2 files → nope')
  // The marks survive the refusal too — the batch is still a batch, so the fix is a new
  // destination and not a fresh selection.
  await expect(row(page, a)).toHaveAttribute('data-marked', '')
  await page.keyboard.press('Escape')
  await expect(page.locator(TREE_MOVE_DIALOG)).toBeHidden()
})

test('a destination the client can reject costs no request; a bare name reaches the server', async ({
  page,
  request,
}) => {
  const a = `${NESTED}/a.any`
  const b = `${NESTED}/b.any`
  await seedScratchTree(request)
  const moveRequests = countMoveRequests(page)

  await openEditor(page)
  await openFolders(page, NESTED, OTHER)
  await markRow(page, a)
  await markRow(page, b)
  await useMenuItem(page, a, 'move-batch')

  // A leading slash is refused by the field's own shape check, in the client's words —
  // and the counter is what says *no request left the browser*.
  await page.locator(TREE_MOVE_DESTINATION).fill('/tmp/outside')
  await expect(page.locator(TREE_MOVE_ERROR)).toContainText('relative to the working location')
  await expect(page.locator(TREE_MOVE_CONFIRM)).toBeDisabled()
  // Enter is the submit gesture too, so it has to be refused by the same check: the field
  // answers, the dialog stays, and the counter has still seen nothing.
  await page.locator(TREE_MOVE_DESTINATION).press('Enter')
  await expect(page.locator(TREE_MOVE_DIALOG)).toBeVisible()
  expect(moveRequests()).toBe(0)

  // A bare segment does not mean "relative to the sources' parent": it resolves from the
  // workspace root like every other path here, so a name that is not the sources' own
  // parent reaches the server and comes back naming the folder that was looked for.
  // (`nested` would be the parent itself here — the no-op the field refuses before any
  // request — so the bare name is something else.)
  await page.locator(TREE_MOVE_DESTINATION).fill('somewhere-else')
  await expect(page.locator(TREE_MOVE_CONFIRM)).toBeEnabled()
  await page.locator(TREE_MOVE_CONFIRM).click()
  await expect(page.locator(TREE_MOVE_ERROR)).toContainText('Parent folder does not exist')
  await expect(page.locator(TREE_MOVE_ERROR)).toContainText('somewhere-else')
  expect(moveRequests()).toBe(1)

  await expect(page.locator(TREE_MOVE_DIALOG)).toBeVisible()
  expect(await diskExists(request, a)).toBe(true)
  expect(await diskExists(request, b)).toBe(true)
})

test('marks across parents narrow to the clicked row — in the dialog, before anything is sent', async ({
  page,
  request,
}) => {
  const markedFile = `${NESTED}/c.any`
  const otherFile = `${OTHER}/land.any`
  await seedScratchTree(request)
  await seed(request, otherFile, 'stays where it is')

  await openEditor(page)
  await openFolders(page, NESTED, OTHER)

  // Marks across parents are legal, and the tree marks both rows.
  await markRow(page, markedFile)
  await markRow(page, otherFile)
  await expect(page.getByTestId('tree-mark-count')).toHaveText('2 selected')

  // The batch is one file, and the dialog says so twice — the title and the list. That
  // visible narrowing is what makes the gesture honest: the marks stay highlighted, the
  // list is the truth.
  await useMenuItem(page, markedFile, 'move-batch')
  await expect(page.locator(TREE_MOVE_TITLE)).toHaveText('Move 1 file')
  await expect(page.locator(TREE_MOVE_LIST).locator('p')).toHaveText([markedFile])
  await expect(page.locator(TREE_MOVE_DESTINATION)).toHaveValue(NESTED)

  await page.locator(TREE_MOVE_DESTINATION).fill(OTHER)
  await page.locator(TREE_MOVE_CONFIRM).click()

  await expect(row(page, `${OTHER}/c.any`)).toBeVisible()
  expect(await diskExists(request, markedFile)).toBe(false)
  expect(await diskExists(request, `${OTHER}/c.any`)).toBe(true)
  // The other mark did **not** move: it was never in the batch.
  expect(await diskExists(request, otherFile)).toBe(true)
  expect(await diskText(request, otherFile)).toBe('stays where it is')
  expect(await diskExists(request, `${NESTED}/a.any`)).toBe(true)
})

// The markdown preview as the Editor performs it: the tree's Preview item opens a
// *rendered* panel in the same strip — no Monaco surface — and a plain Open of the same
// row afterwards gives a second chip that has one. Both are the pane's own surfaces; no
// LLM call is involved.
test('Preview renders a .md row in its own tab, beside the buffer', async ({ page, request }) => {
  // The file sits in a folder of its own so the reveal below can collapse that folder: the
  // root row is the workspace itself, and a tab pointing at a file directly under it could
  // not make the row disappear.
  const folder = 'preview-dir'
  expect((await create(request, folder, true)).ok()).toBe(true)
  const file = `${folder}/preview.md`
  await seed(
    request,
    file,
    [
      '# Rendered heading',
      '',
      '| column | note |',
      '| --- | --- |',
      '| a | b |',
      '',
      '```python',
      'def greet(name):',
      '    return f"hi {name}"',
      '```',
      '',
    ].join('\n'),
  )

  await openEditor(page)
  await openFolders(page, folder)
  await useMenuItem(page, file, 'preview')

  // One chip, named for what it is, and the panel renders through the app's markdown
  // path: an h1 and a real table.
  await expect(page.locator(TAB_LABEL)).toHaveText('preview.md (preview)')
  const panel = page.locator(PREVIEW_SURFACE)
  await expect(panel).toHaveCount(1)
  await expect(panel.locator('h1')).toContainText('Rendered heading')
  await expect(panel.locator('table')).toHaveCount(1)
  await expect(panel.locator('pre code .hljs-keyword').first()).toBeVisible()
  // The honesty line about the snapshot the pane is showing.
  await expect(page.locator(PREVIEW_NOTE)).toContainText(
    'rendered from the copy read when this tab opened',
  )
  // No Monaco surface at all for a preview — the pane's own surface, not a class.
  await expect(page.locator(CODE_SURFACE)).toHaveCount(0)

  // Opening the same row normally gives a second chip with the buffer, and the preview's
  // own panel gives way to Monaco — exactly one pane on screen.
  await rowLine(page, file).click()
  await expect(page.locator(TAB_LABEL)).toHaveText(['preview.md (preview)', 'preview.md'])
  await expect(page.locator(`${CODE_SURFACE} .view-lines`).first()).toBeVisible()
  await expect(page.locator(PREVIEW_SURFACE)).toHaveCount(0)

  // The preview chip is a tab like any other, so selecting it reveals its row — a preview
  // record carries a real `path`, which is all the reveal needs.
  await rowLine(page, folder).click()
  await expect(row(page, file)).toHaveCount(0)
  await page.getByRole('tab', { name: 'preview.md (preview)' }).click()
  await expect(row(page, file)).toBeVisible()
  // Revealing went through the tree as a *tab* echo, so it did not open a buffer on top
  // of the render: still exactly two chips.
  await expect(page.locator(TAB)).toHaveCount(2)
  // The buffer is editable; the preview chip is a view, so switching back to it makes the
  // pane read-only rather than inviting an edit of a rendered document.
  await page.getByRole('tab', { name: 'preview.md', exact: true }).click()
  await expect(page.locator(TREE_MODE_BADGE)).toHaveText('read-write')
  await page.getByRole('tab', { name: 'preview.md (preview)' }).click()
  await expect(page.locator(TREE_MODE_BADGE)).toHaveText('read-only')
  await expect(page.locator(TREE_MODE_BADGE)).toHaveAttribute(
    'title',
    /this tab shows the rendered Markdown of the file/,
  )
  await expect(page.locator(`${PREVIEW_SURFACE} h1`)).toBeVisible()

  // Dirty the *buffer*, then close the preview from its own chip: a view has nothing to
  // lose, so the gesture closes it with no prompt even while the buffer of the same path
  // holds unwritten work. (The dialog is always mounted, so "no prompt" is `toBeHidden`,
  // not "no count".)
  await page.getByRole('tab', { name: 'preview.md', exact: true }).click()
  await typeAtEnd(page, ' written nowhere')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
  await page.getByRole('tab', { name: 'preview.md (preview)' }).click()
  await page.locator(TAB_CLOSE).first().click()
  await expect(page.locator(CLOSE_DIALOG)).toBeHidden()
  await expect(page.locator(TAB_LABEL)).toHaveText('preview.md')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
})

test('a refusal reaches the DOM in the server’s own words', async ({ page, request }) => {
  await openEditor(page)

  // Creating `.git` — hidden by the **workspace policy** this scratch folder was seeded
  // with. The refusal names the level and the pattern, because a rule the user can edit
  // is a different answer from one the app wrote and only the first one can be changed
  // away. (The app's own level-A rules apply only while the workspace is the installation
  // folder, which this scratch is not.)
  await useMenuItem(page, '', 'new-file')
  await page.locator(TREE_NAME_INPUT).fill('.git')
  await page.keyboard.press('Enter')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('workspace policy')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('".git"')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('hidden')
  await expect(page.locator(NOTICE_ERROR).first()).toContainText('Could not create .git')
  expect(existsOnDisk('.git')).toBe(false)

  // A move into a read-only folder: an innocent source, a locked target. The input stays
  // open holding the typed value, so the fix is to type again, and nothing moved. The
  // seeded policy marks every `node_modules` read-only — the destination does not even
  // exist yet, and the policy answers before the "parent is missing" 409 could.
  expect((await create(request, 'innocent.txt')).ok()).toBe(true)
  // Dismiss the create input (it stays open on a refusal, by design) and let the tree
  // learn about the row the API just made — the same Refresh the menu offers an
  // already-open branch, so the row below can be right-clicked.
  await page.keyboard.press('Escape')
  await useMenuItem(page, '', 'refresh')
  await expect(row(page, 'innocent.txt')).toBeVisible()
  await useMenuItem(page, 'innocent.txt', 'rename')
  const input = page.locator(TREE_NAME_INPUT)
  // A typed `/` makes it a move, resolved against the working location.
  await input.fill('web/node_modules/hand-edited.js')
  await page.keyboard.press('Enter')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('workspace policy')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('"**/node_modules"')
  await expect(page.locator(TREE_NAME_INPUT_ERROR)).toContainText('read-only')
  await expect(input).toBeVisible()
  await expect(input).toHaveValue('web/node_modules/hand-edited.js')
  expect(await diskExists(request, 'innocent.txt')).toBe(true)
  expect(existsOnDisk('web/node_modules/hand-edited.js')).toBe(false)
  await page.keyboard.press('Escape')
})

test('a folder renamed with F2 keeps its branch open under the new name', async ({
  page,
  request,
}) => {
  // Seeded through the API, so the spec does not depend on the previous test having left
  // anything behind.
  expect((await create(request, 'inner', true)).ok()).toBe(true)
  expect((await create(request, 'inner/keep-me.txt')).ok()).toBe(true)

  await openEditor(page)
  await openFolders(page, 'inner')
  await row(page, 'inner').focus()
  await page.keyboard.press('F2')
  await page.locator(TREE_NAME_INPUT).fill('renamed-inner')
  await page.keyboard.press('Enter')

  // The branch the user was looking at is still open, under the new name, and its
  // children came with it.
  await expect(row(page, 'renamed-inner')).toHaveAttribute('aria-expanded', 'true')
  await expect(row(page, 'renamed-inner/keep-me.txt')).toBeVisible()
  expect(await diskExists(request, 'inner/keep-me.txt')).toBe(false)
  expect(await diskExists(request, 'renamed-inner/keep-me.txt')).toBe(true)
})

test('a dirty buffer is never closed by one gesture — the three answers all mean what they say', async ({
  page,
  request,
}) => {
  await create(request, 'closing.txt')

  await openEditor(page)
  await openFile(page, 'closing.txt')
  await typeAtEnd(page, 'work that exists nowhere else')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  // The close gesture asks, naming the file. Escape is Cancel, not Discard.
  await page.keyboard.press('Control+w')
  const dialog = page.locator(CLOSE_DIALOG)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading')).toContainText('Close closing.txt?')
  await expect(dialog.locator('[data-testid="editor-close-cancel"]')).toHaveText('Cancel')
  await expect(page.locator(CLOSE_DISCARD)).toHaveText('Discard — the changes are lost')
  await expect(page.locator(CLOSE_SAVE)).toHaveText('Save and close')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
  expect(await diskText(request, 'closing.txt')).toBe('')

  // The destructive answer is the second one, and it says so.
  await page.locator(TAB_CLOSE).click()
  await page.locator(CLOSE_DISCARD).click()
  await expect(page.locator(TAB)).toHaveCount(0)
  expect(await diskText(request, 'closing.txt')).toBe('')

  // Asked again with a disk that accepts it, save-and-close writes first.
  await openFile(page, 'closing.txt')
  await typeAtEnd(page, 'this one lands')
  await page.locator(TAB_CLOSE).click()
  await page.locator(CLOSE_SAVE).click()
  await expect(page.locator(TAB)).toHaveCount(0)
  expect(await diskText(request, 'closing.txt')).toBe('this one lands')
})

// The badge is the pane's writability verdict, and it is the same answer the save path
// enforces — one rule, two renderings. Only the *idle* half is driven here: making the
// badge read "read-only" needs a live streaming reply, and no spec in this file may
// depend on a model answering. The server's own chat-stream gate on every write route is
// asserted in `tests/test_editorfs_write.py`, and the streaming half of the verdict is
// pinned by the unit suite (`editorWriteMatrix.test.tsx`, `editorMode.test.ts`).
test('the badge says what the pane will do, including what is unsaved', async ({
  page,
  request,
}) => {
  expect((await create(request, 'badge.txt')).ok()).toBe(true)

  await openEditor(page)
  await openFile(page, 'badge.txt')
  await expect(page.locator(TAB)).toHaveCount(1)

  const badge = page.locator(TREE_MODE_BADGE)
  await expect(badge).toHaveText('read-write')
  await expect(badge).toHaveAttribute('title', /WorkBench is idle/)
  await expect(badge).toHaveAttribute('title', /not written to disk yet/)

  await typeAtEnd(page, 'a change')
  await expect(badge).toHaveAttribute('title', /Ctrl\+S writes them/)

  await page.keyboard.press('Control+s')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(badge).not.toHaveAttribute('title', /Ctrl\+S writes them/)
})

// The find widget's buttons are icons of Monaco's own font, `codicon`, which the face's
// own rule asks for — but the widget styles its buttons with a longer selector, and an
// inherited `font` shorthand resets the family. A button left in a font with no glyph for
// its private-use code point is not blank: the browser stamps the code point into a box,
// so it keeps looking like a button and stops saying what it does. Only a browser can see
// which family a mark actually drew with, which is why the whole check lives at this
// layer.
test('the find widget buttons show Monaco’s own icons', async ({ page, request }) => {
  expect((await create(request, 'find.txt')).ok()).toBe(true)

  await openEditor(page)
  await openFile(page, 'find.txt')
  await expect(page.locator(`${CODE_SURFACE} .view-lines`).first()).toBeVisible()

  // Ctrl+F while the pane has focus — the gesture the report describes, not a call into
  // the editor's API.
  await focusPane(page)
  await page.keyboard.press('Control+f')
  const widget = page.locator(`${CODE_SURFACE} .find-widget`)
  await expect(widget).toBeVisible()

  const marks = widget.locator('.button.codicon')
  await expect(marks.first(), 'the widget is icon-driven').toBeVisible()

  // The mark's *resolved* family — the only question that matters and the only one a
  // stylesheet cannot answer: several rules claim these buttons and the browser's own
  // cascade decides, so the answer is read off the element.
  const families = await marks.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).fontFamily),
  )
  expect(families.length, 'the widget has several marks').toBeGreaterThan(3)
  for (const [index, family] of families.entries()) {
    expect(family, `mark ${index} asks for the codicon face`).toContain('codicon')
  }
  // And the family is backed by a face that really loaded: a name with no font behind it
  // draws the same box. Any private-use code point of the face answers for it, so this
  // one is named rather than read off a mark.
  await expect
    .poll(
      () => page.evaluate(() => document.fonts.check('16px codicon', '\uea50')),
      'the codicon face is loaded',
    )
    .toBe(true)
})

// A tab switch is the pane's own model swap, and Monaco's scroll offset and caret live on
// the *editor's* view model — which `setModel` replaces. So the position a user was
// reading used to be lost the moment they looked at another tab and came back, landing
// them at line 1 with no caret in sight.
//
// Only a browser can drive this: the facts under test are Monaco's own (its virtualised
// scroller, its line-number gutter, its caret element), and neither the swap nor the
// scroll has a DOM shape jsdom could reproduce. The mechanism the app uses is Monaco's
// `saveViewState`/`restoreViewState`, and the unit suite pins the *decisions* around it
// (`use-monaco-view-state`); what this spec adds is that the position really survives in a
// real editor, twice, in both directions.
//
// The two files are long enough that a deep line is off screen at the top: at this pane's
// ~20 px line height, a viewport shows around 25 lines, so line 400 is unambiguously
// "not the top".
const LONG_LINES = 600
const DEEP_LINE = 400

/** The line a file's body is built from, and the whole text: every line carries its own
 * number, so a gutter read says which line is on screen without guessing. */
function numberedLines(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index + 1} of the buffer`).join('\n')
}

test('a tab switch keeps each buffer at the position it was read at', async ({ page, request }) => {
  await seed(request, 'long-a.txt', numberedLines(LONG_LINES))
  await seed(request, 'long-b.txt', numberedLines(LONG_LINES))

  await openEditor(page)
  // Two buffers, both opened from the tree while it is unfolded at the root.
  await openFile(page, 'long-a.txt')
  await expect(tabFor(page, 'long-a.txt').locator(TAB_NAME)).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await openFile(page, 'long-b.txt')
  await expect(tabFor(page, 'long-b.txt').locator(TAB_NAME)).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.locator(TAB)).toHaveCount(2)

  // Tab A, deep in the file. The active tab is B, so this is one switch first.
  await tabFor(page, 'long-a.txt').locator(TAB_NAME).click()
  await expect(tabFor(page, 'long-a.txt').locator(TAB_NAME)).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await goToLine(page, DEEP_LINE)
  const aDeep = await viewport(page)
  expect(aDeep.firstVisibleLine).toBeLessThan(DEEP_LINE)
  expect(aDeep.caretLine).toBe(DEEP_LINE)

  // Tab B: it starts at its own top — the state is per buffer, not a pane-wide scroll
  // offset carried over from the file that was on screen.
  await tabFor(page, 'long-b.txt').locator(TAB_NAME).click()
  await expect(tabFor(page, 'long-b.txt').locator(TAB_NAME)).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect.poll(async () => (await viewport(page)).firstVisibleLine).toBe(1)
  expect((await viewport(page)).caretLine, 'B starts with its caret at line 1').toBe(1)

  // …and B's own deep position is remembered in turn.
  await goToLine(page, DEEP_LINE)
  const bDeep = await viewport(page)

  // Back to A: the last visited position, with the caret in it.
  await tabFor(page, 'long-a.txt').locator(TAB_NAME).click()
  await expect.poll(async () => (await viewport(page)).caretLine).toBe(aDeep.caretLine)
  // The caret is on screen, not merely known: its line is inside the range the gutter
  // shows, which is what "the last position is the one that is shown" means to a reader
  // looking at the pane.
  const aBack = await viewport(page)
  expect(aBack.firstVisibleLine).toBeLessThanOrEqual(aBack.caretLine ?? 0)
  expect(aBack.caretLine).toBeLessThan((aBack.firstVisibleLine ?? 0) + 40)

  // And B kept its own, so this is two remembered positions rather than one.
  await tabFor(page, 'long-b.txt').locator(TAB_NAME).click()
  await expect.poll(async () => (await viewport(page)).caretLine).toBe(bDeep.caretLine)
})

// The strip's vertical shape, measured rather than asserted on a stylesheet: the
// *centring* is what the browser's flexbox and line-box arithmetic decide. The unit suite
// pins the rules that produce this (`editorTabStripShape.test.tsx`); this checks the
// result a user sees, and the old Pico rule that broke it no longer exists in this tree.
test('the tab chip centres its name and its ×', async ({ page, request }) => {
  await seed(request, 'centred.txt', 'a line\n')

  await openEditor(page)
  await openFile(page, 'centred.txt')
  const chip = page.locator(TAB).first()
  await expect(chip.locator(TAB_LABEL)).toHaveText('centred.txt')

  const boxes = await page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`no element for ${selector}`)
      const box = el.getBoundingClientRect()
      return { top: box.top, bottom: box.bottom, height: box.height }
    }
    return {
      chipBox: rect('[data-testid="editor-tab"]'),
      nameBox: rect('[data-testid="editor-tab-name"]'),
      closeBox: rect('[data-testid="editor-tab-close"]'),
    }
  })

  // The two buttons fill the cell rather than sitting at its top. A tolerance of one
  // pixel absorbs sub-pixel rounding without letting a third of a rem through.
  expect(Math.abs(boxes.nameBox.top - boxes.chipBox.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.closeBox.top - boxes.chipBox.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.nameBox.bottom - boxes.chipBox.bottom)).toBeLessThanOrEqual(1)
  expect(Math.abs(boxes.closeBox.bottom - boxes.chipBox.bottom)).toBeLessThanOrEqual(1)

  // And the strip is a little shorter than the 2.1rem the old one was — a bound, not an
  // exact height, so a later nudge is still free.
  expect(boxes.chipBox.height).toBeLessThan(2.1 * 16)
})

// The three Editor cases the WorkBench gate left out because the surfaces did not exist
// yet. They are re-added here against the Editor's own testids, exactly as that file's
// header promised.

// The Phase 3 exit criterion this file can only prove in a browser: the Editor is a
// lazy subtree that is **hidden, never unmounted**, so a glance at the WorkBench costs it
// nothing. Three things are checked on the same round trip, because the one that matters
// is the third: the open buffer, the opened branch of the tree, and the **running shell**
// — asserted as the same process, not merely as "a shell is there". A conditional render
// would unmount the pane, close the socket and leave a new shell with a new pid, which is
// exactly the failure ARCHITECTURE §8 names as the easiest way to break the app.
test('a WorkBench round-trip keeps the buffers, the tree state and the running shell', async ({
  page,
  request,
}) => {
  await seed(request, 'survivor.txt', 'one line\ntwo lines\n')
  // A folder to open a branch on, so the tree state that has to survive is a real one.
  expect((await create(request, NESTED, true)).ok(), `could not create ${NESTED}`).toBe(true)

  await openEditor(page)
  await openFolders(page, NESTED)
  await openFile(page, 'survivor.txt')
  await typeAtEnd(page, ' and unwritten')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  // The shell the pane started for itself, and the pid it names.
  await expect(page.getByTestId('editor-terminal-status')).toHaveText('running')
  const pidBefore = await terminalPid(page)
  expect(pidBefore, 'the terminal header names no pid').not.toBeNull()

  await page.getByTestId('tab-workbench').click()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  // The Editor is present and hidden, not gone.
  await expect(page.getByTestId('editor-view')).toBeAttached()
  await expect(page.getByTestId('editor-view')).not.toBeVisible()

  await page.getByTestId('tab-editor').click()
  await expect(page.getByTestId('editor-view')).toBeVisible()

  // The buffer came back dirty, at the same path, and the branch the user had opened is
  // still open.
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_LABEL)).toHaveText('survivor.txt')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)
  await expect(row(page, NESTED)).toHaveAttribute('aria-expanded', 'true')

  // The **same process**: the pid the header names after the round trip is the one it
  // named before it. A remount would have opened a second shell and a different number.
  await expect(page.getByTestId('editor-terminal-status')).toHaveText('running')
  expect(await terminalPid(page)).toBe(pidBefore)

  // And the unwritten work is still unwritten — the round trip saved nothing and lost
  // nothing.
  expect(await diskText(request, 'survivor.txt')).toBe('one line\ntwo lines\n')
})

test('a move closes the tabs of the root it leaves', async ({ page, request }) => {
  const install = await installationRoot(request)
  // The same relative name on both sides of the move, so a surviving tab cannot be
  // mistaken for a correctly re-opened one.
  seedOnDisk('README.md', '# scratch\n')

  await openEditor(page)

  // The tree re-rooted: the root row names the new folder and lists its own README.md,
  // and nothing of the previous root's listing is on screen.
  await openFile(page, 'README.md')
  await expect(page.locator(TAB)).toHaveCount(1)
  await expect(page.locator(TAB_LABEL)).toHaveText('README.md')

  await pointTabAt(page, install)

  // The bug this spec exists for: the tab used to survive this, still showing the file of
  // the root that was just left.
  await expect(page.locator(TAB)).toHaveCount(0)
  await expect(page.getByTestId('editor-empty-title')).toContainText('Open a file')
  // The old root is re-rooted too, and listed for real — the forget is not a blank tree.
  // The name only, so the match cannot depend on how the host spells a path.
  await expect(row(page, '')).toHaveAttribute('title', new RegExp(basename(install)))
  // What the root can *not* list is `.nojae` — reserved, and holding this workspace's
  // policy and its trash — and `logs`, which nojae's own rules hide as the app's backups.
  await expect(row(page, 'logs')).toHaveCount(0)
  await expect(row(page, '.nojae')).toHaveCount(0)
})

test('unsaved edits are reported when the move closes their tab', async ({ page, request }) => {
  const install = await installationRoot(request)

  await create(request, 'note.txt')
  await openEditor(page)
  await openFile(page, 'note.txt')
  await expect(page.locator(TAB)).toHaveCount(1)

  await typeAtEnd(page, ' written here only')
  await expect(page.locator(TAB_DIRTY)).toHaveCount(1)

  await pointTabAt(page, install)

  // Closing a dirty tab is the move's doing, not the user's gesture, so the loss gets a
  // line rather than the confirm whose Save answer no longer has a path to write to.
  await expect(page.locator(TAB)).toHaveCount(0)
  await expect(page.locator(NOTICE_WARN).first()).toContainText('1 tab closed with unsaved changes')
})

test('a delete in a moved workspace trashes under that workspace', async ({ page, request }) => {
  const install = await installationRoot(request)

  await create(request, 'gone.txt')
  await openEditor(page)

  const res = await request.delete('/api/fs/file', {
    params: { workspace: WORKSPACE, path: 'gone.txt' },
  })
  expect(res.ok(), await res.text()).toBe(true)
  const body = await res.json()
  // Working-location-relative, the digest-and-stamp batch name the delete invents — and
  // this time the location it is relative to is the new root. `/`-joined on every host: a
  // payload field never carries `\`.
  expect(body.trashedTo).toMatch(/^\.nojae\/trash\/[0-9a-f]{12}_/)
  // The batch lives under the *moved-in* root, layout and all, and the installation
  // directory gained nothing.
  expect(existsOnDisk(body.trashedTo)).toBe(true)
  expect(existsOnDisk(`${body.trashedTo}/gone.txt`)).toBe(true)
  expect(fs.existsSync(path.join(install, body.trashedTo))).toBe(false)
})
