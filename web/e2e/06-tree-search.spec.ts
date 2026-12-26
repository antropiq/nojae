import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import {
  NEEDLE,
  SEARCH_DIALOG,
  SEARCH_EMPTY,
  SEARCH_ERROR,
  SEARCH_HIT,
  SEARCH_LINE,
  SEARCH_MARK,
  SEARCH_QUERY,
  SEARCH_ROW,
  SEARCH_SCOPE_KIND,
  SEARCH_SCOPE_PATH,
  SEARCH_SNIPPET,
  SEARCH_SWITCH_REGEX,
  WORKSPACE,
  basename,
  create,
  expectCaretOnLine,
  hitButton,
  openEditor,
  openFolders,
  resetScratch,
  row,
  searchFor,
  seed,
  teardownScratch,
  useMenuItem,
  waitForShellsGone,
  writePolicy,
} from './support/editor'

// The workspace search as a human performs it, in a real browser. This is the only layer
// that can see the two things the jsdom suite cannot: a caret that *lands on a line*
// (jsdom has no Monaco viewport, so the reveal is proved here and nowhere else) and a
// modal that survives a re-open (the old `<dialog>.showModal()` does not exist in jsdom —
// the unit suite patches it; here the Material dialog is `keepMounted`, and the same
// retention rule is what case 5 asserts).
//
// Like the write spec, this is one of the cheapest proofs in the repo: **no LLM call is
// involved**. The config comes from playwright.config.ts, no connector and no language
// server is started (`NOJAE_DISABLE_MCP/_LSP` in that file), and the whole feature is one
// blocking GET plus a table of rows.
//
// **The scratch is the tab's workspace.** The files are seeded through the API with that
// folder named on every request, the page is pointed at it through the app bar's field,
// and the search's scope is therefore relative to the scratch folder rather than to the
// repository. The fixture is created and removed by this spec with node's `fs`; admitting
// it seeds `.nojae/`, which is reserved and so cannot be removed through the Editor's
// delete route. Each test starts from a fresh folder, so a leftover from an interrupted
// run cannot turn this run's create into a 409.
//
// The exit criterion this file carries is the plan's line for spec 06 — **search answering
// for the same file set as the tree**: cases 1, 2, 3 and 6 pin the scope the gesture names,
// case 8 pins the policy half of the set (a hidden path is absent from the payload,
// unquoted and uncounted) and 8b the gitignore half.

// A token no visible file holds, spelled in pieces so that *this* file never carries it
// contiguously — the sentinel trick `tests/test_editorfs_search.py` uses for the same
// reason: a spec that searches a word it also contains is searching itself. It lets one
// case assert an honest empty answer.
const ABSENT_NEEDLE = 'scratch' + 'probe' + 'line'

// The Contract's key set, spelled out once against the live route: the caps' values, the
// route list and the column layout belong to the code, but "these are the keys the dialog
// reads" is a cross-layer contract.
const PAYLOAD_KEYS = [
  'filesScanned',
  'footerNote',
  'isFile',
  'matchCount',
  'matches',
  'scope',
  'skipped',
  'truncated',
]

const dialog = (page: import('@playwright/test').Page) => page.locator(SEARCH_DIALOG)
const scopeLabel = (page: import('@playwright/test').Page) => page.locator(SEARCH_SCOPE_PATH)
const scopeKind = (page: import('@playwright/test').Page) => page.locator(SEARCH_SCOPE_KIND)
const queryField = (page: import('@playwright/test').Page) => page.locator(SEARCH_QUERY)
const resultRows = (page: import('@playwright/test').Page) => page.locator(SEARCH_ROW)

async function mkdir(request: import('@playwright/test').APIRequestContext, target: string) {
  expect((await create(request, target, true)).ok(), `could not create ${target}`).toBe(true)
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

// 1. folder → hit → caret. The scope comes from the row the gesture was made on, and the
// click lands the caret on the line the row named.
test('a folder search names its scope, and its hit lands the caret on the matching line', async ({
  page,
  request,
}) => {
  // The scope is the *inner* folder and the decoy sits one level above it, still inside
  // the scratch tree: with the same word in both files, one row is the proof that what got
  // searched was the inner subtree.
  await mkdir(request, 'inner')
  await seed(
    request,
    'inner/notes.md',
    '# Search e2e\n\nA preamble line.\nneedle here, on line 4.\n',
  )
  await seed(request, 'decoy.txt', 'a preamble\nneedle one level above the searched folder\n')

  await openEditor(page)
  await openFolders(page, 'inner')
  await useMenuItem(page, 'inner', 'search')

  await expect(dialog(page)).toBeVisible()
  await expect(scopeLabel(page)).toHaveText('inner')
  await expect(scopeKind(page)).toHaveText('(folder)')

  await searchFor(page, NEEDLE)

  await expect(resultRows(page)).toHaveCount(1)
  await expect(hitButton(page, 'inner/notes.md', 4)).toBeVisible()

  await hitButton(page, 'inner/notes.md', 4).click()

  // The click closes the popup, and the buffer is open as a tab.
  await expect(dialog(page)).toBeHidden()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['notes.md'])
  await expect(page.getByTestId('editor-tab-dirty')).toHaveCount(0)

  // The caret is on line 4 — the line the payload's row named, not merely a view that
  // happens to be scrolled there.
  await expectCaretOnLine(page, 4)
  // And the pane really holds the seeded text, so the assertion above cannot be reading
  // the decoy file or an empty buffer.
  await expect(page.getByTestId('editor-code-surface')).toContainText('line 4')
})

// 2. File scope: the row decides the scope, and the search covers one file.
test('a search raised on a file row covers that file and nothing else', async ({
  page,
  request,
}) => {
  await seed(request, 'notes.md', 'line one\nneedle on line 2 of the scoped file\n')
  await seed(request, 'decoy.txt', 'needle in a file the scope excludes\nneedle again here\n')

  await openEditor(page)
  await useMenuItem(page, 'notes.md', 'search')

  await expect(scopeLabel(page)).toHaveText('notes.md')
  await expect(scopeKind(page)).toHaveText('(file)')

  await searchFor(page, NEEDLE)

  // Every row is that one path — the sibling with the same word twice is out.
  await expect(resultRows(page)).toHaveCount(1)
  await expect(page.locator(`${SEARCH_HIT}`)).toHaveText(['notes.md'])
  await expect(page.locator(SEARCH_LINE)).toHaveText(['2'])

  await hitButton(page, 'notes.md', 2).click()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['notes.md'])
  await expectCaretOnLine(page, 2)
})

// 3. Root scope: the root row is `""` to the route, so the label has to name the workspace
// rather than render an empty string.
test('a search raised on the root row names the workspace, and reaches a nested file', async ({
  page,
  request,
}) => {
  // `create` refuses a missing parent (409, no `mkdir -p` side effect), so the
  // intermediate folder is made by its own call — an API call, which does not expand the
  // tree: the branch stays collapsed for the search below.
  await mkdir(request, 'inner')
  await seed(request, 'inner/deep.txt', 'a preamble\nneedle two folders down\n')
  await seed(request, 'top.txt', 'needle at the top level\n')

  await openEditor(page)
  // The first listing is what teaches the app *which* workspace it is browsing: the root
  // label answers the basename off that payload, and until it lands the root row (and a
  // scope label snapshotted from it) says only `workspace`. Waiting for one of the root's
  // own child rows is the app's statement that the listing has landed — a user makes this
  // gesture on a named row, and raising it earlier would snapshot the fallback rather than
  // the name under test.
  await expect(row(page, 'top.txt')).toBeVisible()
  // The root row is the tree's own first row. Nothing below it is expanded: the scan walks
  // collapsed branches, so a nested file is found without the user ever opening its folder.
  await useMenuItem(page, '', 'search')

  const label = scopeLabel(page)
  await expect(label).toHaveText(basename(WORKSPACE))
  // The lie this case exists to catch: the root row rendering an empty label.
  await expect(label).not.toHaveText('')
  await expect(scopeKind(page)).toHaveText('(whole workspace)')

  await searchFor(page, NEEDLE)

  // Both seeded files are in the answer — one row each, at the line each was seeded with.
  // Asserted per path rather than as a row count: the scope is the whole checkout, so this
  // spec's own file (and every other visible one) is searched too, and only the *absence*
  // of a hidden path is a countable claim.
  await expect(hitButton(page, 'inner/deep.txt', 2)).toHaveCount(1)
  await expect(hitButton(page, 'top.txt', 1)).toHaveCount(1)

  await hitButton(page, 'inner/deep.txt', 2).click()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['deep.txt'])
  await expectCaretOnLine(page, 2)
})

// 4. An invalid regex is `re`'s own message, inline — and it costs no scan and destroys no
// answer.
test('an invalid pattern errors inside the dialog and keeps the previous answer', async ({
  page,
  request,
}) => {
  await seed(request, 'notes.md', 'line one\nneedle on line 2\n')

  await openEditor(page)
  await useMenuItem(page, '', 'search')
  await searchFor(page, NEEDLE)
  await expect(resultRows(page)).toHaveCount(1)

  await page.locator(SEARCH_SWITCH_REGEX).click()
  await queryField(page).fill('(')
  const refused = page.waitForResponse(
    (res) => res.url().includes('/api/fs/search') && res.status() === 400,
  )
  await queryField(page).press('Enter')
  const body = await (await refused).json()

  // The inline line under the field — carrying `re`'s message verbatim rather than a
  // generic sentence, and the same sentence the payload carries, so the dialog is echoing
  // the server rather than inventing wording.
  await expect(page.locator(SEARCH_ERROR)).toBeVisible()
  await expect(page.locator(SEARCH_ERROR)).toContainText(body.detail)
  await expect(page.locator(SEARCH_ERROR)).toContainText('unterminated subpattern')

  // The table still holds the *previous* answer, after the error.
  await expect(resultRows(page)).toHaveCount(1)
  await expect(hitButton(page, 'notes.md', 2)).toBeVisible()

  // The same needle again is answered normally: the bad pattern cost nothing but its own
  // scan, and the error line goes away with the next success.
  await queryField(page).fill(NEEDLE)
  await searchFor(page, NEEDLE)
  await expect(resultRows(page)).toHaveCount(1)
  await expect(page.locator(SEARCH_ERROR)).toHaveCount(0)

  // No notice-stack entry: this refusal lives beside the field that typed it, not in the
  // bottom-centre toast stack.
  await expect(page.getByTestId('notice-error')).toHaveCount(0)
})

// 5. The retention rule, on the network too: closing the popup is not a search, and
// re-opening asks the server nothing.
test('re-opening the dialog shows the same answer and sends no second request', async ({
  page,
  request,
}) => {
  await seed(request, 'notes.md', 'line one\nneedle on line 2\n')

  await openEditor(page)

  // The honest form of "without searching": count the requests.
  let searches = 0
  page.on('request', (request) => {
    if (request.url().includes('/api/fs/search')) searches += 1
  })

  await useMenuItem(page, 'notes.md', 'search')
  await searchFor(page, NEEDLE)
  expect(searches, 'the search itself should have gone out').toBe(1)
  await expect(resultRows(page)).toHaveCount(1)

  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()

  // Re-open from the same row, touching nothing else.
  await useMenuItem(page, 'notes.md', 'search')
  await expect(dialog(page)).toBeVisible()
  await expect(resultRows(page)).toHaveCount(1)
  await expect(queryField(page)).toHaveValue(NEEDLE)
  await expect(scopeLabel(page)).toHaveText('notes.md')
  expect(searches, 'a re-open must not ask the server again').toBe(1)
})

// 6. The lazy-tree trap: a hit inside a branch the user never expanded. The naive form
// (look the row up in the listings the tree holds) answers null for a path the tree has no
// listing of, and the click then silently opens nothing — the common case for a
// workspace-wide search.
test('a hit inside a collapsed branch still opens its file', async ({ page, request }) => {
  const deep = 'middle/deep.txt'
  // Both folders come from the API, so the tree has no listing of either: this is the case
  // where the cached row lookup answers null.
  await mkdir(request, 'middle')
  await seed(request, deep, 'a preamble\nneedle buried two folders deep\n')

  await openEditor(page)
  // Deliberately *not* opening the scratch, let alone `middle`: the only listing the tree
  // holds is the root's first level.
  await useMenuItem(page, '', 'search')
  await searchFor(page, NEEDLE)

  // The row exists even though neither folder was ever listed to the tree.
  await expect(hitButton(page, deep, 2)).toHaveCount(1)

  await hitButton(page, deep, 2).click()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['deep.txt'])
  // And the tree followed the buffer open: the reveal fetches the listings on the way
  // down, so the row the tab belongs to is on screen afterwards.
  await expect(row(page, deep)).toBeVisible()
  await expectCaretOnLine(page, 2)
})

// 7. The reveal beats a buffer swap: the pane keeps *one* Monaco surface across tab
// switches, and the `model.setValue` that swaps its content clears the cursor. A reveal
// applied before that watcher has run is erased — which is what the surface's own queue
// exists to prevent, and jsdom cannot see it.
test('the reveal survives the buffer swap that brings the hit file on screen', async ({
  page,
  request,
}) => {
  const hitFile = 'hit-target.md'
  // The hit is on line 4, and the file is the one that is *not* open when the row is
  // clicked. `first.txt` holds no needle, so the table has one row.
  await seed(request, hitFile, 'line one\nline two\nline three\nneedle on line 4\n')
  await seed(request, 'first.txt', 'the buffer that is open when the hit is clicked\n')

  await openEditor(page)
  await row(page, 'first.txt').dblclick()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['first.txt'])
  // The caret sits on line 1 before anything is searched — the baseline that makes the
  // answer below mean more than "this buffer is fresh".
  await expectCaretOnLine(page, 1)

  // The one Monaco instance is mounted the whole time (the pane keeps it across tab
  // switches), so every reveal below lands *after* a `model.setValue`.
  await expect(page.getByTestId('editor-code-surface')).toHaveCount(1)

  // First pass: the hit's file becomes a new tab while the reveal is in flight.
  await useMenuItem(page, '', 'search')
  await searchFor(page, NEEDLE)
  await expect(hitButton(page, hitFile, 4)).toHaveCount(1)
  await hitButton(page, hitFile, 4).click()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['first.txt', 'hit-target.md'])
  await expect(page.getByTestId('editor-code-surface')).toHaveCount(1)
  await expect(page.getByTestId('editor-code-surface')).toContainText('needle on line 4')
  await expectCaretOnLine(page, 4)

  // Second pass — the case the queue exists for: the hit's buffer is *already* a tab, so
  // the click switches to it through `setValue` on a mounted surface, and the reveal is
  // applied by that watcher rather than by the mount.
  await page.getByRole('tab', { name: 'first.txt' }).click()
  await expectCaretOnLine(page, 1)

  // Re-opened from the same row: the retained table is clicked again.
  await useMenuItem(page, '', 'search')
  await expect(resultRows(page)).toHaveCount(1)
  await hitButton(page, hitFile, 4).click()
  await expect(page.getByTestId('editor-tab-label')).toHaveText(['first.txt', 'hit-target.md'])
  await expect(page.getByTestId('editor-code-surface')).toContainText('needle on line 4')
  await expectCaretOnLine(page, 4)
})

// 8. The policy invariant, against the live route: a search sees exactly what the tree
// lists, and its payload says nothing about what it did not see.
//
// The hidden folder is this fixture's own, written through the same policy file a user
// edits — the workspace policy is part of the workspace, so the rule under test is one the
// spec owns rather than one the developer's checkout happens to carry. Nothing is written
// through an Editor route: a hidden name cannot be created through the pane, which is the
// point. The assertion is on the **shape**: a broad needle the visible tree answers, and a
// payload that never mentions the hidden subtree — not as a row, not as a quoted snippet,
// and not as a count.
test('a hidden path is absent from the payload, unquoted and uncounted', async ({
  page,
  request,
}) => {
  writePolicy({
    version: 1,
    readme: ['e2e fixture: one hidden folder and nothing else'],
    policies: [{ path: 'logs', mode: 'hidden' }],
  })
  fs.mkdirSync(path.join(WORKSPACE, 'logs'), { recursive: true })
  fs.writeFileSync(
    path.join(WORKSPACE, 'logs', 'backup.txt'),
    'a needle hidden behind the policy\n',
    'utf8',
  )
  await seed(request, 'visible.txt', 'a visible needle and the letter e\n')

  const search = (scope: string, q: string) =>
    request.get('/api/fs/search', { params: { workspace: WORKSPACE, path: scope, q } })
  const root = await (await search('', 'e')).json()

  // The Contract's key set, on the live route where the real policy applies.
  expect(Object.keys(root).sort()).toEqual(PAYLOAD_KEYS)
  expect(root.scope).toBe('')
  expect(root.isFile).toBe(false)

  // The scan ran, over the visible tree.
  expect(root.filesScanned).toBeGreaterThan(0)
  expect(root.matchCount).toBeGreaterThan(0)
  expect(root.matches.length).toBeGreaterThan(0)

  // Nothing from the hidden tree, in the three ways it could leak: as a row, as a quoted
  // line, or as a *generated* backup name (`<digest>_<name>_<stamp>`). The last pattern is
  // the shape of a path the app writes into the trash — a plain `logs/` substring would
  // match visible text that only *talks about* the folder, which is not a leak and would
  // make this red for the wrong reason.
  for (const hit of root.matches) {
    expect(hit.path.startsWith('logs/'), `hidden path in a row: ${hit.path}`).toBe(false)
    expect(hit.snippet, `a generated backup path is quoted: ${hit.snippet}`).not.toMatch(
      /[0-9a-f]{12}_[^/]*_\d{8}-\d{6}/,
    )
  }

  // There is no count of policy-skipped files at all — an observation of a hidden name is
  // still indistinguishable from absence.
  expect(Object.keys(root.skipped).sort()).toEqual(['binary', 'oversized'])
  expect('policy' in root.skipped).toBe(false)
  expect('skippedPolicy' in root).toBe(false)
  for (const hit of root.matches) {
    expect(Object.keys(hit).sort()).toEqual(['column', 'line', 'matchLength', 'path', 'snippet'])
    expect(hit.line).toBeGreaterThan(0)
    expect(hit.column).toBeGreaterThan(0)
  }

  // A hidden scope answers 404 — the same answer a folder that is not there gives, so
  // neither the status nor the payload can be used to probe for a hidden name.
  expect((await search('logs', 'e')).status()).toBe(404)
  expect((await search('not-a-real-folder', 'e')).status()).toBe(404)

  // And the tree agrees: the hidden folder is not a row, so the dialog could never have
  // been raised on it. What the UI does with a needle no visible file holds is the honest
  // empty answer, not an error.
  await openEditor(page)
  await expect(row(page, 'logs')).toHaveCount(0)
  await useMenuItem(page, '', 'search')
  await searchFor(page, ABSENT_NEEDLE)
  await expect(resultRows(page)).toHaveCount(0)
  await expect(page.locator(SEARCH_EMPTY)).toHaveText('no matches')
})

// 8b. The second filter: the workspace's own ignore rules.
//
// The policy says what this surface *may* see; `.gitignore` says what the project calls
// its own bytes, and a search honours both. The fixture makes the row itself, because it
// needs a folder that is simultaneously **listed by the tree**, **ignored by git** and
// **full of matching bytes** — a nested folder in a repository this spec initialises, so
// the rule under test belongs to the fixture and not to whatever the developer's checkout
// contains.
test('a gitignored folder the tree lists is searched as the empty scope it is', async ({
  page,
  request,
}) => {
  fs.writeFileSync(path.join(WORKSPACE, '.gitignore'), 'ignored/\n', 'utf8')
  fs.mkdirSync(path.join(WORKSPACE, 'ignored'), { recursive: true })
  fs.writeFileSync(
    path.join(WORKSPACE, 'ignored', 'bundle.js'),
    'function ignored() { return 1 }\n',
    'utf8',
  )
  execFileSync('git', ['init', '-q'], { cwd: WORKSPACE })

  const payload = await (
    await request.get('/api/fs/search', {
      params: { workspace: WORKSPACE, path: 'ignored', q: 'function' },
    })
  ).json()

  // The honest empty answer, not an error and not a truncation: an ignored folder is a
  // real row, and the scan read nothing under it.
  expect(payload.matches).toEqual([])
  expect(payload.matchCount).toBe(0)
  expect(payload.filesScanned).toBe(0)
  expect(payload.truncated).toBe(false)
  expect(payload.footerNote).toBe('')

  // And the same from the gesture a person makes: the row is in the tree, the dialog opens
  // on it, and the table says *no matches*.
  await openEditor(page)
  await openFolders(page, 'ignored')
  await useMenuItem(page, 'ignored', 'search')
  await expect(scopeLabel(page)).toHaveText('ignored')
  await searchFor(page, 'function')
  await expect(resultRows(page)).toHaveCount(0)
  await expect(page.locator(SEARCH_EMPTY)).toHaveText('no matches')
})

// The second entry point: the header's icon raises the same dialog on the row the tree is
// *on*, so its subject is the tree's focus — a row can be the subject without ever having
// been clicked.
test('the header icon searches the focused row', async ({ page, request }) => {
  await seed(request, 'other.txt', 'a preamble\nneedle in the file the focus is on\n')

  await openEditor(page)
  // Focus with the keyboard only: `other.txt` becomes the tree's subject, and no buffer of
  // it is open.
  await row(page, 'other.txt').focus()
  await page.getByTestId('tree-search').click()

  await expect(dialog(page)).toBeVisible()
  await expect(scopeLabel(page)).toHaveText('other.txt')
  await expect(scopeKind(page)).toHaveText('(file)')

  await searchFor(page, NEEDLE)
  await expect(resultRows(page)).toHaveCount(1)
  await expect(page.locator(SEARCH_HIT)).toHaveText(['other.txt'])

  // The highlight of the snippet is the *match*, sliced out of the string the server sent:
  // the mark is the needle, not the line.
  await expect(page.locator(SEARCH_MARK)).toHaveText([NEEDLE])
  await expect(page.locator(SEARCH_SNIPPET)).toHaveText(['needle in the file the focus is on'])
})
