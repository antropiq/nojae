/// <reference types="node" />

import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The handles every Editor spec reaches the same way, and the fixture every one of
// them seeds.
//
// A testid is a contract with the specs, so the names are spelled once here: a rename
// in `src/` then fails the specs that use it in the same change instead of turning an
// assertion into a no-op. Nothing below is a Material class, a generated `Mui-` id or
// a `theme.css` class — the hooks the old specs reached through do not exist in this
// tree.
//
// The one exception is the two third-party surfaces: Monaco's own DOM and xterm's.
// They are the vendor's contract, not Material's, and they are the only way to read a
// caret line or a rendered grid. They are scoped to the app-owned host
// (`editor-code-surface`, `terminal-host`), which *is* a testid.

// The three folders this file is built from, walked up from *its own* location: the
// specs live in `web-next/e2e`, the helper one level deeper, so the depth is spelled once
// here rather than in every spec.
const SUPPORT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const WEB_NEXT_ROOT = path.dirname(SUPPORT_DIR)
export const SCRATCH = 'e2e-editor-next'
export const REPO_ROOT = path.dirname(WEB_NEXT_ROOT)
// The folder as **the server canonicalises it**: `resolve()` answers `realpath`, so the
// app bar's field holds the host's own separators. Forcing `/` here would be a second
// spelling of one folder — the tab accepts either, but only the canonical one is ever
// displayed.
export const WORKSPACE = path.join(REPO_ROOT, SCRATCH)
export const WS = { workspace: WORKSPACE }
export const TRASH_BATCH = '.nojae/trash'

// The two workspace rules the refusal cases name. They are written from outside the
// app, the way a user's policy file is: the spec owns the fixture, so the refusal is
// about a rule the spec can point at rather than about whatever the pool happened to
// seed in an earlier run.
export const BASELINE_POLICY = {
  version: 1,
  readme: ['e2e fixture: the two rules this file asserts'],
  policies: [
    { path: '.git', mode: 'hidden' },
    { path: '**/node_modules', mode: 'ro' },
  ],
}

// -- the handles ---------------------------------------------------------------

export const LOCATION_FIELD = '[data-testid="appbar-location-field"]'
export const LOCATION_SET = '[data-testid="appbar-location-set"]'

export const EDITOR_VIEW = '[data-testid="editor-view"]'
export const TREE_NAVIGATOR = '[data-testid="tree-navigator"]'
export const TREE_MODE_BADGE = '[data-testid="tree-mode-badge"]'
export const TREE_SEARCH_BUTTON = '[data-testid="tree-search"]'
export const TREE_MARK_COUNT = '[data-testid="tree-mark-count"]'
export const TREE_NAME_INPUT = '[data-testid="tree-name-input"]'
export const TREE_NAME_INPUT_ERROR = '[data-testid="tree-name-input-error"]'
export const TREE_DELETE_DIALOG = '[data-testid="tree-delete-dialog"]'
export const TREE_DELETE_TITLE = '[data-testid="tree-delete-title"]'
export const TREE_DELETE_CONFIRM = '[data-testid="tree-delete-confirm"]'
export const TREE_MOVE_DIALOG = '[data-testid="tree-move-dialog"]'
export const TREE_MOVE_TITLE = '[data-testid="tree-move-title"]'
export const TREE_MOVE_LIST = '[data-testid="tree-move-list"]'
export const TREE_MOVE_DESTINATION = '[data-testid="tree-move-destination"]'
export const TREE_MOVE_HINT = '[data-testid="tree-move-hint"]'
export const TREE_MOVE_ERROR = '[data-testid="tree-move-error"]'
export const TREE_MOVE_CONFIRM = '[data-testid="tree-move-confirm"]'

export const TAB_STRIP = '[data-testid="editor-tab-strip"]'
export const TAB = '[data-testid="editor-tab"]'
export const TAB_NAME = '[data-testid="editor-tab-name"]'
export const TAB_LABEL = '[data-testid="editor-tab-label"]'
export const TAB_DIRTY = '[data-testid="editor-tab-dirty"]'
export const TAB_STALE = '[data-testid="editor-tab-stale"]'
export const TAB_CLOSE = '[data-testid="editor-tab-close"]'
export const SAVE_BUTTON = '[data-testid="editor-save"]'
export const CLOSE_DIALOG = '[data-testid="editor-close-dialog"]'
export const CLOSE_DISCARD = '[data-testid="editor-close-discard"]'
export const CLOSE_SAVE = '[data-testid="editor-close-save"]'

export const CODE_SURFACE = '[data-testid="editor-code-surface"]'
export const PREVIEW_SURFACE = '[data-testid="editor-preview-surface"]'
export const PREVIEW_NOTE = '[data-testid="editor-preview-note"]'
export const EMPTY_PANE = '[data-testid="editor-empty-pane"]'

export const NOTICE_STACK = '[data-testid="notice-stack"]'
export const NOTICE_ERROR = '[data-testid="notice-error"]'
export const NOTICE_OK = '[data-testid="notice-ok"]'
export const NOTICE_WARN = '[data-testid="notice-warn"]'

export const SEARCH_DIALOG = '[data-testid="search-dialog"]'
export const SEARCH_SCOPE_PATH = '[data-testid="search-scope-path"]'
export const SEARCH_SCOPE_KIND = '[data-testid="search-scope-kind"]'
export const SEARCH_QUERY = '[data-testid="search-query"]'
export const SEARCH_SWITCH_REGEX = '[data-testid="search-switch-regex"]'
export const SEARCH_ERROR = '[data-testid="search-error"]'
export const SEARCH_BUSY = '[data-testid="search-busy"]'
export const SEARCH_ROW = '[data-testid="search-row"]'
export const SEARCH_HIT = '[data-testid="search-hit"]'
export const SEARCH_LINE = '[data-testid="search-line"]'
export const SEARCH_SNIPPET = '[data-testid="search-snippet"]'
export const SEARCH_MARK = '[data-testid="search-mark"]'
export const SEARCH_EMPTY = '[data-testid="search-empty"]'

export const QUICK_OPEN = '[data-testid="quick-open"]'
export const QUICK_OPEN_QUERY = '[data-testid="quick-open-query"]'
export const QUICK_OPEN_BUSY = '[data-testid="quick-open-busy"]'
export const QUICK_OPEN_ROW = '[data-testid="quick-open-row"]'

export const STATUS_BAR = '[data-testid="editor-status-bar"]'
export const STATUS_SERVER = '[data-testid="editor-status-server"]'
export const STATUS_PROBLEMS = '[data-testid="editor-status-problems"]'
export const STATUS_STATE = '[data-testid="editor-status-state"]'
export const STATUS_RECHECK = '[data-testid="editor-status-recheck"]'
export const STATUS_FACTS = '[data-testid="editor-status-facts"]'

export const TERMINAL_PANE = '[data-testid="editor-terminal"]'
export const TERMINAL_TITLE = '[data-testid="editor-terminal-title"]'
export const TERMINAL_META = '[data-testid="editor-terminal-meta"]'
export const TERMINAL_STATUS = '[data-testid="editor-terminal-status"]'
export const TERMINAL_HOST = '[data-testid="terminal-host"]'

export const DRAFT = '[data-testid="composer-draft"]'
export const SEND = '[data-testid="composer-send"]'
export const STOP = '[data-testid="composer-stop"]'

// -- the paths of things -------------------------------------------------------

/** A tree row, addressed by the path the app holds for it. The root row's path is the
 * empty string, which the component spells `root` in its id.
 *
 * This element is the `role="treeitem"`, and it **contains** the rows of an open
 * branch — so it is what carries `aria-expanded`, `aria-selected`, `data-dir` and
 * `data-marked`, and it is what a keyboard gesture focuses. It is *not* what a pointer
 * gesture aims at: that is `rowLine`, because the box of an open row is its whole
 * subtree and a click at its centre lands on one of its children. */
export function row(page: Page, path: string): Locator {
  return page.getByTestId(path === '' ? 'tree-row-root' : `tree-row-${path}`)
}

/** The row's own line — the part of it a user points at. Every click, right-click and
 * `Ctrl`+click of these specs goes through this, and every attribute they read goes
 * through `row`. */
export function rowLine(page: Page, path: string): Locator {
  return page.getByTestId(path === '' ? 'tree-row-line-root' : `tree-row-line-${path}`)
}

/** A tab chip about one path. The chip's `title` *is* the record's path, which is how
 * a preview tab and the buffer of the same file are told apart. */
export function tabFor(page: Page, target: string): Locator {
  return page.locator(`${TAB}[title="${target}"]`)
}

/** A notice about one path. `data-notice-path` is the notice's own attribute: the tree
 * rows and the code surface answer to `data-path`, and a spec that reaches a row must
 * not start matching a toast. */
export function noticeFor(page: Page, tone: 'error' | 'ok' | 'warn', path: string): Locator {
  return page.locator(`[data-testid="notice-${tone}"][data-notice-path="${path}"]`)
}

/** A clicked search hit, addressed by the path and the line the payload named — the
 * assertion that the *line* reached the affordance the user clicks, not only the table. */
export function hitButton(page: Page, path: string, line: number): Locator {
  return page.locator(`${SEARCH_HIT}[title="Open ${path} at line ${line}"]`)
}

/** A search row's path cell: the row is the `tr`, and the path is the button inside it. */
export function hitPath(page: Page, path: string): Locator {
  return page.locator(SEARCH_ROW).filter({ has: page.locator(SEARCH_HIT, { hasText: path }) })
}

/** The needle every search case seeds. */
export const NEEDLE = 'needle'

/** Type a query in the dialog and wait for *that* search to answer. The busy marker going
 * away is the app's own statement that its request landed, so what is asserted next is the
 * payload of the search that is over, never a guess about when it finished. */
export async function searchFor(page: Page, query: string): Promise<void> {
  const answered = page.waitForResponse(
    (res) => res.url().includes('/api/fs/search') && res.request().method() === 'GET',
  )
  await page.locator(SEARCH_QUERY).fill(query)
  await page.locator(SEARCH_QUERY).press('Enter')
  await answered
  await expect(page.locator(SEARCH_BUSY)).toBeHidden()
}

/** The last segment of a folder path, whichever separator the host spells it with — the
 * same fold the app's own root label makes. */
export function basename(folder: string): string {
  const trimmed = folder.replace(/[/\\]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}

/** The folder a new tab lands on: the boot read names none, so it answers the installation. */
export async function installationRoot(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/workspace')
  expect(res.ok(), `GET /api/workspace failed: ${await res.text()}`).toBe(true)
  return String((await res.json()).workspace)
}

/** One item of a row's context menu, chosen by the testid the menu carries. The menu is
 * the feature under test, so the specs reach every operation through it rather than
 * through the keyboard chords (whose own coverage is the Vitest suite's). */
export async function useMenuItem(page: Page, path: string, id: string): Promise<void> {
  await rowLine(page, path).click({ button: 'right' })
  await page.getByTestId(`tree-menu-${id}`).click()
}

/** The labels a row's menu offers, in order — then the menu is dismissed. */
export async function menuLabels(page: Page, path: string): Promise<string[]> {
  await rowLine(page, path).click({ button: 'right' })
  const items = page.locator('[role="menuitem"]')
  await expect(items.first()).toBeVisible()
  const labels = await items.allTextContents()
  await page.keyboard.press('Escape')
  await expect(page.locator('[role="menuitem"]')).toHaveCount(0)
  return labels.map((label) => label.trim())
}

// -- the fixture workspace -----------------------------------------------------

/** The folder as the server spells it, joined with a workspace-relative path. */
export function onDisk(relative: string): string {
  return path.join(WORKSPACE, relative)
}

export function writePolicy(document: unknown): void {
  const reserved = path.join(WORKSPACE, '.nojae')
  fs.mkdirSync(reserved, { recursive: true })
  fs.writeFileSync(
    path.join(reserved, 'read-write-policy.json'),
    `${JSON.stringify(document, null, 2)}\n`,
    'utf8',
  )
}

/** A fresh scratch holding only its reserved folder and the baseline policy. The policy
 * is written **before** admission so the seed that admission performs finds it and
 * leaves it alone (its create is exclusive) — `.nojae` is reserved and the app never
 * writes this file through an Editor route, so the spec does it from outside with `fs`. */
export function resetScratch(): void {
  fs.rmSync(WORKSPACE, { recursive: true, force: true })
  writePolicy(BASELINE_POLICY)
}

/** Bytes the spec owns, written from outside the app: a hidden or read-only folder
 * cannot be created through the pane, which is the point of the rules that hide it. */
export function seedOnDisk(relative: string, text: string): void {
  const target = onDisk(relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, text, 'utf8')
}

async function diskStat(request: APIRequestContext, target: string) {
  const res = await request.get('/api/fs/stat', { params: { ...WS, path: target } })
  return (await res.json()).paths[0]
}

/** An empty file or folder through the route the tree's own menu uses. */
export async function create(request: APIRequestContext, target: string, dir = false) {
  return request.post('/api/fs/create', { params: WS, data: { path: target, dir } })
}

/** A byte-exact seed through the write routes, with the mtime token the save guard
 * demands — the only way to put known text on disk without a model in the loop. */
export async function seed(
  request: APIRequestContext,
  target: string,
  text: string,
): Promise<void> {
  const created = await create(request, target)
  expect(created.ok(), `could not create ${target}: ${await created.text()}`).toBe(true)
  const res = await request.put('/api/fs/file', {
    params: WS,
    data: { path: target, text, ifUnmodifiedSince: (await diskStat(request, target)).mtime },
  })
  expect(res.ok(), `could not seed ${target}: ${await res.text()}`).toBe(true)
}

/** The text the **server** holds for a path, or null when the route refuses it — which
 * is how "the old name is gone" reads below: a 404 from the read route, not a missing
 * file the spec has to imagine. */
export async function diskText(request: APIRequestContext, target: string): Promise<string | null> {
  const res = await request.get('/api/fs/file', { params: { ...WS, path: target } })
  if (!res.ok()) return null
  return (await res.json()).text
}

export async function diskExists(request: APIRequestContext, target: string): Promise<boolean> {
  return (await diskStat(request, target)).exists === true
}

/** A protected name is the one path `/api/fs/stat` cannot be asked about: it answers
 * `exists: false`, indistinguishable from absence, which is what a hidden name means
 * for anything that only looks. "Nothing was created" for a refused name is therefore
 * checked on the filesystem — an independent witness with no app code in the loop. */
export function existsOnDisk(relative: string): boolean {
  return fs.existsSync(onDisk(relative))
}

// The Editor pane's terminal shell is born in the tab's workspace, and a folder a live
// process names as its cwd cannot be removed (`EPERM`) — which `rmSync` does not retry.
// The wait is on the server's own witness: `GET /api/terminal` drops a session only
// after its teardown killed the process tree and released the terminal, so once no
// session reports this cwd, the folder is removable. (A non-2xx — the scratch is
// already gone — trivially means no shell lives in it.)
export async function waitForShellsGone(request: APIRequestContext): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await request.get('/api/terminal', { params: WS })
        if (!res.ok()) return 0
        const sessions = (await res.json()).sessions ?? []
        return sessions.filter(
          (session: { cwd?: string }) =>
            (session.cwd ?? '').toLowerCase() === WORKSPACE.toLowerCase(),
        ).length
      },
      { message: 'a terminal shell still holds the scratch as its cwd', timeout: 30_000 },
    )
    .toBe(0)
}

/** The same teardown for a scratch this file owns: close the tabs that hold a shell,
 * wait for the server to drop the sessions, then delete. */
export async function teardownScratch(
  context: { pages: () => Page[] },
  request: APIRequestContext,
  scratch = WORKSPACE,
): Promise<void> {
  for (const page of context.pages()) await page.close()
  await expect
    .poll(
      async () => {
        const res = await request.get('/api/terminal', { params: { workspace: scratch } })
        if (!res.ok()) return 0
        const sessions = (await res.json()).sessions ?? []
        return sessions.filter(
          (session: { cwd?: string }) =>
            (session.cwd ?? '').toLowerCase() === scratch.toLowerCase(),
        ).length
      },
      { message: 'a terminal shell still holds the scratch as its cwd', timeout: 30_000 },
    )
    .toBe(0)
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

// -- the page, pointed at the fixture ------------------------------------------

/** The move as a user performs it: the app bar's field, then its Set button.
 *
 * The wait is for the **response**, not for the field — `fill()` has already put the
 * target there, so polling the field alone would be satisfied whether or not the server
 * answered. A reload keeps the same tab and therefore the same folder, so this is a
 * no-op when the field already holds it. */
export async function pointTabAt(page: Page, target = WORKSPACE): Promise<void> {
  const field = page.locator(LOCATION_FIELD)
  // The boot read adopts this tab's remembered folder, and until it has landed the
  // field holds the empty string of the first render frame. Reading it then would miss
  // the no-op below and the `fill` it performs would be overwritten by that adoption.
  await expect(field).toBeEnabled()
  if ((await field.inputValue()) === target) return
  await field.fill(target)
  const button = page.locator(LOCATION_SET)
  await expect(button).toBeEnabled()
  const applied = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/workspace' &&
      res.request().method() === 'GET' &&
      res.url().includes('workspace='),
  )
  await button.click()
  const res = await applied
  expect(res.ok(), `could not point the tab at ${target}: ${await res.text()}`).toBe(true)
  await expect(field).toHaveValue(target)
}

/** The Editor screen, on the fixture folder, with its tree listed. */
export async function openEditor(page: Page, target = WORKSPACE): Promise<void> {
  await page.goto('/')
  await pointTabAt(page, target)
  await page.getByTestId('tab-editor').click()
  await expect(page.getByTestId('editor-view')).toBeVisible()
  await expect(page.getByTestId('tree-navigator')).toBeVisible()
}

/** The tree is lazy and a folder row's click *toggles* it, so opening a folder means
 * "click it unless it is already open" — clicking unconditionally would collapse the
 * branch and the row below it would be gone. */
export async function openFolder(page: Page, target: string): Promise<void> {
  const branch = row(page, target)
  if ((await branch.getAttribute('aria-expanded')) !== 'true') await rowLine(page, target).click()
}

export async function openFolders(page: Page, ...paths: string[]): Promise<void> {
  for (const target of paths) await openFolder(page, target)
}

/** Open a file from its row and wait for the code surface to hold it. */
export async function openFile(page: Page, target: string): Promise<void> {
  await rowLine(page, target).click()
  await expect(page.locator(CODE_SURFACE)).toBeVisible()
  await expect(page.locator(CODE_SURFACE)).toHaveAttribute('data-path', target)
}

// -- Monaco, read through the DOM the vendor owns ------------------------------

/** Type at the end of the buffer. Monaco's caret target is zero-sized until the surface
 * is focused, so the caret is placed with a click on the text and the keyboard — there
 * is no input to fill, and this is the only way to put bytes in the pane from a browser. */
export async function typeAtEnd(page: Page, text: string): Promise<void> {
  await focusPane(page)
  await page.keyboard.press('End')
  await page.keyboard.type(text)
}

/** Whether the caret is in the code pane. Monaco moves focus to an input of its own on
 * a click — a `<textarea>` or, where the EditContext API exists, a contenteditable
 * node — so the honest question is "the active element is inside the pane", not "it is
 * this one element". */
export function paneHasFocus(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.activeElement?.closest('[data-testid="editor-code-surface"]') !== null,
  )
}

export async function focusPane(page: Page): Promise<void> {
  await page.locator(`${CODE_SURFACE} .view-lines`).first().click()
  await expect.poll(() => paneHasFocus(page), 'the pane should hold focus').toBe(true)
}

/** One rendered line of the code pane. Monaco renders one `.view-line` per visible line,
 * in line order, so the nth element is the nth line. */
export function viewLine(page: Page, index: number): Locator {
  return page.locator(`${CODE_SURFACE} .view-lines .view-line`).nth(index)
}

/** The line the caret is on, read from the rendered pane.
 *
 * **How a line number is read here without Monaco's own model.** The reveal ends with
 * `editor.setPosition(...)`, and Monaco's line-number gutter is a rendered mirror of
 * that same selection state: its overlay handles the cursor-state change, keeps its
 * active line number at the cursor's *model* line, and re-renders that one row with the
 * extra class `active-line-number`. So a row of the margin carries that class if and
 * only if the caret is on the model line the row's own text names. A scroll does not
 * move the mark (the number belongs to the line, not to the viewport), and a caret on
 * another line produces a different row.
 *
 * That is what makes it deterministic, and why nothing here compares pixels: it is one
 * DOM fact the app cannot get right by accident, and it checks a *number the gutter
 * shows* against the line the result row promised. Exactly one gutter row carries the
 * class at a time. Monaco's overlay starts with the caret on line 1, so an answer of `1`
 * would prove nothing — which is why every line a reveal assertion names is line 2 or
 * later, and the only `1` asserted anywhere is the *baseline* caret position before a
 * reveal. */
export async function expectCaretOnLine(page: Page, line: number): Promise<void> {
  // Playwright retries the whole locator, so this waits for Monaco's repaint instead of
  // sleeping for it. `allInnerTexts` is compared as an array because the gutter pads its
  // numbers with spaces to right-align them.
  const rows = page.locator(
    `${CODE_SURFACE} .margin-view-overlays .line-numbers.active-line-number`,
  )
  await expect(rows).toHaveText([String(line)])
}

/** The caret's full position: the gutter's active line, and the primary cursor node's
 * rendered offsets — two equal readings mean the caret did not move at all, not merely
 * that it stayed on the same line. */
export function caretPosition(
  page: Page,
): Promise<{ line: string | null; top: string; left: string }> {
  return page.evaluate(() => {
    const scope = document.querySelector('[data-testid="editor-code-surface"]')
    const active = scope?.querySelector('.margin-view-overlays .line-numbers.active-line-number')
    const cursor = scope?.querySelector('.cursors-layer .cursor') as HTMLElement | null
    return {
      line: active ? (active.textContent ?? '').trim() : null,
      top: cursor?.style.top ?? '',
      left: cursor?.style.left ?? '',
    }
  })
}

/** Where the pane is looking, read off Monaco's own DOM: the smallest line number in the
 * gutter is the first line the viewport shows, and the caret line is the app's own
 * report of `getPosition()` — an exact number, which is the fact the user's ask is
 * worded in. A box offset would only say "some caret is visible". */
export function viewport(
  page: Page,
): Promise<{ firstVisibleLine: number | null; caretLine: number | null }> {
  return page.evaluate(() => {
    const scope = document.querySelector('[data-testid="editor-code-surface"]')
    const numbers = [...(scope?.querySelectorAll('.line-numbers') ?? [])]
      .map((el) => Number((el.textContent ?? '').trim()))
      .filter((value) => Number.isFinite(value))
    const bar = document.querySelector('[data-testid="editor-status-bar"]')
    const caret = /Ln (\d+), Col \d+/.exec(bar?.textContent ?? '')
    return {
      firstVisibleLine: numbers.length ? Math.min(...numbers) : null,
      caretLine: caret ? Number(caret[1]) : null,
    }
  })
}

/** Put the caret on a line through Monaco's own "go to line" gesture — a real key
 * sequence rather than a call into `editor.setPosition`, so what is tested is what a
 * user does. The reveal is animated, so the wait is on the caret the app reports. */
export async function goToLine(page: Page, line: number): Promise<void> {
  await focusPane(page)
  await page.keyboard.press('Control+g')
  await page.keyboard.type(String(line))
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await viewport(page)).caretLine, `the caret should be on line ${line}`)
    .toBe(line)
}

// -- the server's own witnesses ------------------------------------------------

/** The `POST /api/lsp/query` for one action, armed before the gesture that makes it.
 * Waiting for it is waiting for the gesture to be **over**, so what follows is about a
 * finished request rather than a race — and it is the proof that the gesture reached the
 * hub at all. The status and diagnostics reads post to the same route, so the action in
 * the body is what tells them apart. */
export function lspAnswer(page: Page, action: string) {
  return page.waitForResponse((res) => {
    if (new URL(res.url()).pathname !== '/api/lsp/query') return false
    try {
      return JSON.parse(res.request().postData() ?? '{}').action === action
    } catch {
      return false
    }
  })
}

/** The same route's answer, read as the envelope the schema declares. */
export async function envelopeOf(response: Awaited<ReturnType<typeof lspAnswer>>) {
  return (await response.json()) as {
    status: string
    server: string | null
    reason: string | null
    action: string
    result: unknown
  }
}

/** The pid the terminal's header names, or null while it names none. */
export async function terminalPid(page: Page): Promise<number | null> {
  const meta = await page.getByTestId('editor-terminal-meta').textContent()
  const pid = /pid (\d+)/.exec(meta ?? '')
  return pid ? Number(pid[1]) : null
}
