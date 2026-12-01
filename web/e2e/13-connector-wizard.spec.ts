/// <reference types="node" />

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  DRAFT,
  SEND,
  STAGED_STRIP,
  foldPath,
  openWorkBench,
  setRoot,
} from './support/workbench'

// The connector wizard ("Set me up!") in a real browser: the two entry buttons,
// **one** dialog, three pages, the snippet copy, and the install line landing in the
// composer as a draft.
//
// What a browser establishes that the jsdom suite cannot, and the only reason this
// file exists:
//
//   * **geometry** — jsdom lays nothing out, so "the two panels keep their rendered
//     dimensions, and the new button sits in the restart's own box, left of it, on
//     one line" is a fact only a real layout can answer;
//   * **the accessible name** — an inert button whose *name* is the refusal is a
//     browser computation over `aria-label`, not a string in a state object;
//   * **the clipboard** — copy is the one action in the feature that changes
//     anything, and it changes the system clipboard;
//   * **the composer** — the hand-over's "fills and only fills" is about a real
//     textarea, a real Send control and the real chat route;
//   * **nothing was written** — the fixture workspace's reserved folder, its bytes
//     and its mtimes, identical before and after a whole walk, including that no
//     declaration appeared where none was.
//
// Hermetic on purpose. The wizard's two posts are **routed** to fixture answers, so
// no spec here sends a completion request anywhere; the three reads are the app's own
// (a committed catalogue, a store read, a scan of a folder this spec owns). The
// suite's own model connection is what the app runs on, and the hubs stay switched
// off by the config's two disable flags, so no connector and no language server is
// started by anything in this file.
//
// The fixture workspace is created and removed with node's `fs`, in a folder the
// suite's teardown owns — the same shape as `03-workspace-switch` and
// `08-editor-lsp`. Where a scenario needs a declaration file, **this spec writes
// it** and removes it with the folder: no app path may create one for a scenario,
// and that is what the walk's own row then asserts.
//
// Every handle below is a testid or a role+name query. The old file reached the same
// surfaces through Pico classes (`.chat-hub-setup`, `.wizard-dialog`,
// `.chat-mcp-panel`); none of those exist in this tree, and no Material class takes
// their place.

// The folder this suite's teardown owns. The suite runs one worker and each file
// creates and removes it, so no two specs hold it at once.
const SCRATCH = 'e2e-wizard-next'
const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.dirname(path.dirname(path.dirname(E2E_DIR)))
// The folder as **the server canonicalises it**: the app bar's field holds the host's
// own separators, so forcing `/` here is a second spelling of one folder that never
// matches what the tab displays on Windows.
const WORKSPACE = path.join(REPO_ROOT, SCRATCH)
const RESERVED = path.join(WORKSPACE, '.nojae')

// The three strings this lot declares by contract, so they are matched exactly and
// not by a fragment: the button's name, the header line's lead, and the one
// canonical sentinel.
const SET_ME_UP = 'Set me up!'
const HEADER_LEAD = 'Wizard is running with'
const SENTINEL = '__put_your_api_key_here__'

// -- the handles ---------------------------------------------------------------

const DIALOG = '[data-testid="wizard-dialog"]'

/** One tool panel and the handles its head and body carry. `HubPanel` draws both
 * panels the same way, from the kind's prefix, so the pair is spelled once here. */
interface Panel {
  label: string
  /** The declaration file this hub reads, as the panel's own empty line names it. */
  file: string
  root: string
  title: string
  empty: string
  setup: string
  restart: string
}

const MCP: Panel = {
  label: 'MCP',
  file: 'mcp-settings.json',
  root: '[data-testid="mcp-panel"]',
  title: '[data-testid="mcp-panel-title"]',
  empty: '[data-testid="mcp-panel-empty"]',
  setup: '[data-testid="mcp-setup"]',
  restart: '[data-testid="mcp-restart"]',
}

const LSP: Panel = {
  label: 'LSP',
  file: 'lsp-settings.json',
  root: '[data-testid="lsp-panel"]',
  title: '[data-testid="lsp-panel-title"]',
  empty: '[data-testid="lsp-panel-empty"]',
  setup: '[data-testid="lsp-setup"]',
  restart: '[data-testid="lsp-restart"]',
}

const PANELS: Panel[] = [MCP, LSP]

const dialog = (page: Page): Locator => page.locator(DIALOG)
const inDialog = (page: Page, testid: string): Locator =>
  page.locator(`${DIALOG} [data-testid="${testid}"]`)

/** One panel's entry button, and the restart beside it. */
const setupButton = (page: Page, panel: Panel): Locator => page.locator(panel.setup)
const restartButton = (page: Page, panel: Panel): Locator => page.locator(panel.restart)

// ---------------------------------------------------------------------------
// The fixture workspace
// ---------------------------------------------------------------------------

// Two CSS files, so the LSP page's evidence line can be compared against names the
// folder really holds, and a manifest, so the scan has something to report. Written
// by this spec with `fs` — never by an app route.
function createFixtureWorkspace(): void {
  fs.rmSync(WORKSPACE, { recursive: true, force: true })
  fs.mkdirSync(WORKSPACE, { recursive: true })
  fs.writeFileSync(path.join(WORKSPACE, 'site.css'), 'body { color: red }\n')
  fs.writeFileSync(path.join(WORKSPACE, 'theme.css'), ':root { --x: 1px }\n')
  fs.writeFileSync(
    path.join(WORKSPACE, 'package.json'),
    JSON.stringify({ name: 'wizard-fixture', dependencies: { vue: '^3.5.0' } }, null, 2),
  )
}

// Every file under the reserved folder: name, bytes and mtime. The witness for the
// "nothing was written" rows — a route that wrote, seeded, backed up or created
// anything in here changes it.
//
// The stat is taken with `{ bigint: true }` because `mtimeNs` is a bigint-only
// member: on a plain `Stats` it is `undefined`, so the `.toString()` below is a
// TypeError the moment this runs against a folder that holds a file.
interface ReservedSnapshot {
  missing: boolean
  files: { name: string; mtime: string; bytes: string }[]
}

function reservedSnapshot(): ReservedSnapshot {
  if (!fs.existsSync(RESERVED)) return { missing: true, files: [] }
  const files: ReservedSnapshot['files'] = []
  for (const entry of fs.readdirSync(RESERVED, { recursive: true })) {
    const name = String(entry)
    const target = path.join(RESERVED, name)
    const stat = fs.statSync(target, { bigint: true })
    if (!stat.isFile()) continue
    files.push({
      name,
      mtime: stat.mtimeNs.toString(),
      bytes: fs.readFileSync(target).toString('base64'),
    })
  }
  return { missing: false, files: files.sort((a, b) => a.name.localeCompare(b.name)) }
}

// Admitting a folder is what seeds its reserved files. The pool seeds a path on its
// **first** admission and never again while its entry is live, and an entry outlives
// this spec's folder (each test removes and re-creates the folder; the pool keeps the
// path), so whether `mcp-settings.json` stands in `.nojae` is a fact about pool
// history rather than about the scenario in front of it. Running the suite one test
// at a time is enough to flip that history and with it the premise.
//
// The two specs that state an **unseeded** folder as their premise — page 3's "the
// file is not there, so the page says to create it", and the walk, which wants
// nothing in the folder to begin with — ask the panel's question here **first**, so
// the seed has certainly happened, and then remove what it left with node's `fs`,
// which is this spec's own authority over the fixture folder. With the pool's entry
// live afterwards, no read in the run seeds it again, so the state made here is the
// state every assertion below reads, in any order.
async function seedThenClearReserved(request: APIRequestContext): Promise<void> {
  const res = await request.get('/api/mcp', { params: { workspace: WORKSPACE } })
  expect(res.ok(), `could not admit the fixture workspace: ${await res.text()}`).toBe(true)
  fs.rmSync(RESERVED, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// Routing the wizard's two posts
// ---------------------------------------------------------------------------

// The fixture answers. Both are the shape the routes answer, so the dialog is driven
// by a payload a real prepare could have produced — and the members are ones the
// loader accepts, which is why `accepted`/`offered` are true.
const MEMBER = {
  type: 'local',
  enable: true,
  command: ['uvx', 'mcp-server-fetch'],
}

const PREPARED = {
  family: 'mcp',
  outcome: 'ok',
  sentence: null,
  notes: [],
  declarationPath: path.join(RESERVED, 'mcp-settings.json'),
  declarationExists: false,
  id: 'fetch',
  member: MEMBER,
  snippet:
    '"fetch": {\n  "type": "local",\n  "enable": true,\n  "command": [\n    "uvx",\n    "mcp-server-fetch"\n  ]\n}',
  accepted: true,
  verdict: 'The declaration loader accepts this member.',
  verdictNotes: [],
  readiness: 'not installed',
  program: null,
  searched: '/usr/local/bin',
  install: { any: 'pip install mcp-server-fetch' },
  requiresInstall: true,
  decisions: ['The workspace root is the folder itself.'],
  duplicate: null,
  valueForm: 'none',
  valueWarning: null,
  valueFindings: [],
  offered: true,
}

const PROPOSAL = {
  id: 'css-language-server',
  command: ['vscode-css-language-server', '--stdio'],
  extensions: ['.css'],
  workspaceRoot: '${NOJAE_PATH_LOCATION}',
  evidence: 'CSS here (2 .css files: site.css, theme.css), and no CSS language server declared',
}

const PROPOSED_OK = {
  outcome: 'ok',
  sentence: null,
  proposals: [PROPOSAL],
  notes: [],
  declarationPath: path.join(RESERVED, 'lsp-settings.json'),
}

// The wizard's propose/prepare posts are answered here and never forwarded: no spec
// in this file sends a completion request anywhere. Everything else — the catalogue
// read, the connection read, the scan, the agents list, the config — is the app's own
// answer, so the header line's three names are real.
interface RoutedPost {
  pathname: string
  body: Record<string, unknown>
}

async function routeWizardSteps(
  page: Page,
  { propose, prepare }: { propose?: unknown; prepare?: unknown } = {},
): Promise<RoutedPost[]> {
  const posts: RoutedPost[] = []
  await page.route(
    (url) => url.pathname === '/api/wizard/propose' || url.pathname === '/api/wizard/prepare',
    (route) => {
      const pathname = new URL(route.request().url()).pathname
      posts.push({ pathname, body: route.request().postDataJSON() as Record<string, unknown> })
      const body = pathname.endsWith('/propose') ? propose : prepare
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body ?? {}),
      })
    },
  )
  return posts
}

const postsFor = (posts: readonly RoutedPost[], step: string): RoutedPost[] =>
  posts.filter((post) => post.pathname.endsWith(`/${step}`))

// ---------------------------------------------------------------------------
// Getting to the surface
// ---------------------------------------------------------------------------

// Point this tab at the fixture, as a user does through the app bar's field, so the
// workspace-scoped scan and posts answer about the folder this spec owns.
async function pointTabAt(page: Page): Promise<void> {
  const field = page.getByTestId('appbar-location-field')
  if (foldPath(await field.inputValue()) === foldPath(WORKSPACE)) return
  await setRoot(page, WORKSPACE)
  await expect.poll(async () => foldPath(await field.inputValue())).toBe(foldPath(WORKSPACE))
}

// The agent the composer is showing. The store's rows are the suite's shared
// fixture, so the id is read and then **chosen** through the composer's own control:
// the wizard pins the agent it resolves its connection from at open, and a spec that
// assumed which one that is would be comparing the header line against a guess.
async function currentAgent(page: Page): Promise<{ id: string; label: string }> {
  const res = await page.request.get('/api/agents')
  expect(res.ok(), `GET /api/agents failed: ${await res.text()}`).toBe(true)
  const body = (await res.json()) as {
    agents: { id: string; label: string; modelId: number | null }[]
  }
  const agent = body.agents.find((row) => row.modelId != null) ?? body.agents[0]
  expect(agent, 'the seeded store offers an agent').toBeTruthy()
  await page.locator(AGENT_SELECT).selectOption(agent!.id)
  return { id: agent!.id, label: agent!.label }
}

// The header line's three names, as the **server** resolved them for this agent. The
// dialog prints exactly these, so the assertion compares two answers rather than
// restating a name this spec invented.
interface ConnectionNames {
  agent: string | null
  server: string | null
  model: string | null
  canRun: boolean
  refusal: string | null
}

async function connectionNames(page: Page, agentId: string): Promise<ConnectionNames> {
  const res = await page.request.get('/api/wizard/connection', {
    params: { agentMode: agentId },
  })
  expect(res.ok(), await res.text()).toBe(true)
  return (await res.json()) as ConnectionNames
}

// The clipboard as the app filled it. Windows keeps clipboard text in CF_UNICODETEXT,
// whose line endings the OS owns: Chromium hands back `\r\n` where the page wrote
// `\n`, on every surface and with nothing in the app deciding it. The feature's claim
// is that the copy is **the snippet**, so the comparison is made on the text the app
// controls and the host's own separators are normalised out of the read once, here.
async function clipboardText(page: Page): Promise<string> {
  const text = await page.evaluate(() => navigator.clipboard.readText())
  return text.replace(/\r\n/g, '\n')
}

async function openWizard(page: Page, panel: Panel): Promise<void> {
  const button = setupButton(page, panel)
  await expect(button).toBeEnabled()
  await button.click()
  await expect(dialog(page)).toBeVisible()
  // The card's name **is** the button's name — the dialog is the walk that button
  // starts, so there is no second string to drift. `getByRole('dialog')` is the
  // only element in the card carrying that role (the testid sits on MUI's
  // `role="presentation"` wrapper), so the name is asserted through it.
  await expect(page.getByRole('dialog', { name: SET_ME_UP, exact: true })).toBeVisible()
}

async function closeWizard(page: Page): Promise<void> {
  await inDialog(page, 'wizard-close').click()
  await expect(dialog(page)).toBeHidden()
}

/** Choose a candidate and take the walk to page 3, one press per step. */
async function walkToApply(page: Page): Promise<void> {
  await inDialog(page, 'wizard-candidate').first().click()
  await expect(inDialog(page, 'wizard-continue')).toBeEnabled()
  await inDialog(page, 'wizard-continue').click()
  await expect(inDialog(page, 'wizard-continue')).toBeEnabled()
  await inDialog(page, 'wizard-continue').click()
}

// The two entry points, in the layout they were promised.
test.describe('the two entry buttons, in the layout they were promised', () => {
  test.beforeEach(() => {
    createFixtureWorkspace()
  })

  test.afterEach(async ({ page }) => {
    await page.close()
    fs.rmSync(WORKSPACE, { recursive: true, force: true })
  })

  // The panels' boxes are driven by the dock's own rule, and the head row's height
  // by the two icon buttons in it. Adding a second head control was only allowed on
  // the promise that none of that moves, so the numbers are read off the rendered
  // page and compared against the restart's own box — the button that was already
  // there.
  for (const panel of PANELS) {
    test(`${panel.label}: one ${SET_ME_UP} at the left of the restart, in the same box`, async ({
      page,
    }) => {
      await openWorkBench(page)

      const setup = setupButton(page, panel)
      const restart = restartButton(page, panel)
      await expect(setup).toBeVisible()
      await expect(restart).toBeVisible()

      // Left of the restart, on the same line: x strictly smaller, and the same
      // vertical centre (rounded, since the boxes are fractional).
      const setupBox = await setup.boundingBox()
      const restartBox = await restart.boundingBox()
      expect(setupBox && restartBox).toBeTruthy()
      expect(setupBox!.x).toBeLessThan(restartBox!.x)
      expect(Math.round(setupBox!.y + setupBox!.height / 2)).toBe(
        Math.round(restartBox!.y + restartBox!.height / 2),
      )
      // The same box as the restart beside it — asserted against the restart's own
      // rendered box rather than a pixel this spec guessed, so it follows the theme
      // whatever the icon button resolves to.
      expect(Math.round(setupBox!.width)).toBe(Math.round(restartBox!.width))
      expect(Math.round(setupBox!.height)).toBe(Math.round(restartBox!.height))

      // The honest form of "the head layout is unchanged" is not "the row is as tall
      // as a button" — it is that the head is still **one line**: the caption and the
      // two buttons share one band. A second row, or a taller control, breaks one of
      // these.
      const title = page.locator(panel.title)
      await expect(title).toHaveCount(1)
      const titleBox = await title.boundingBox()
      expect(Math.round(titleBox!.y + titleBox!.height / 2)).toBe(
        Math.round(setupBox!.y + setupBox!.height / 2),
      )

      // The tooltip and the accessible name are the one string.
      await expect(setup).toHaveAttribute('title', SET_ME_UP)
      await expect(setup).toHaveAccessibleName(SET_ME_UP)
      // The glyph is decoration: it carries no name of its own.
      await expect(setup.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    })
  }

  // The panels and the dock keep the dimensions they had before the feature: both
  // panels are the same width as each other (the dock's rule), and neither is sized
  // by its contents — a third head control cannot have stretched any of them.
  test('both panels and the dock keep their rendered dimensions', async ({ page }) => {
    await openWorkBench(page)

    const mcp = await page.locator(MCP.root).boundingBox()
    const lsp = await page.locator(LSP.root).boundingBox()
    const dock = await page.getByTestId('workbench-tools-dock').boundingBox()
    expect(mcp && lsp && dock).toBeTruthy()

    expect(Math.abs(mcp!.width - lsp!.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(mcp!.height - lsp!.height)).toBeLessThanOrEqual(1)
    expect(mcp!.x).toBeGreaterThanOrEqual(dock!.x)
    expect(lsp!.x + lsp!.width).toBeLessThanOrEqual(dock!.x + dock!.width + 1)

    // The two panels' entry buttons are the same box in both panels, so neither
    // panel grew to fit its own head.
    const mcpSetup = await setupButton(page, MCP).boundingBox()
    const lspSetup = await setupButton(page, LSP).boundingBox()
    expect(Math.round(mcpSetup!.height)).toBe(Math.round(lspSetup!.height))
    expect(Math.round(mcpSetup!.width)).toBe(Math.round(lspSetup!.width))
  })

  // Each empty state invites the click instead of only naming the file. The panels
  // are empty when the hub route answers no entries — a workspace with nothing
  // declared — so that is the state routed here. (The buttons stay live in it: no
  // rule gates preparation on an empty hub.)
  test('each empty state names its file and invites the click', async ({ page }) => {
    await page.route(
      (url) => url.pathname === '/api/mcp' || url.pathname === '/api/lsp',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            route.request().url().includes('/api/mcp')
              ? { connectors: [], externalsError: null, installed: false, built: false }
              : { servers: [], serversError: null, installed: false, built: false },
          ),
        }),
    )
    await openWorkBench(page)

    for (const panel of PANELS) {
      const line = page.locator(panel.empty)
      await expect(line).toBeVisible()
      const text = ((await line.textContent()) ?? '').replace(/\s+/g, ' ')
      expect(text, panel.file).toContain(panel.file)
      expect(text, panel.file).toContain(SET_ME_UP)
      await expect(setupButton(page, panel)).toBeEnabled()
    }
  })
})

// One dialog, two families, three pages.
test.describe('one dialog, two families, three pages', () => {
  test.beforeEach(() => {
    createFixtureWorkspace()
  })

  test.afterEach(async ({ page }) => {
    await page.close()
    fs.rmSync(WORKSPACE, { recursive: true, force: true })
  })

  // MCP opens on the committed catalogue with **no model run**; LSP opens on the
  // servers proposed for this folder. The family is never asked.
  test('MCP opens on the catalogue and runs no model; LSP opens on a proposal', async ({
    page,
  }) => {
    // The catalogue is the app's own read, so the list is compared against the
    // route's answer rather than against a count this spec remembered.
    const catalogue = (await (await page.request.get('/api/wizard/catalogue')).json()) as {
      entries: { id: string; identity: { name: string } }[]
    }
    expect(catalogue.entries.length, 'the committed catalogue holds entries').toBeGreaterThan(1)

    const posts = await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    await openWorkBench(page)
    await pointTabAt(page)

    await openWizard(page, MCP)
    await expect(inDialog(page, 'wizard-candidate')).toHaveCount(catalogue.entries.length)
    // The committed catalogue's names, in the catalogue's order, and no post was
    // issued for them.
    await expect(inDialog(page, 'wizard-candidate-name')).toHaveText(
      catalogue.entries.map((entry) => entry.identity.name),
    )
    expect(postsFor(posts, 'propose')).toEqual([])
    expect(postsFor(posts, 'prepare')).toEqual([])
    // The family is never a question: no control in the card names one.
    await expect(dialog(page).locator('select')).toHaveCount(0)
    expect(((await dialog(page).textContent()) ?? '').toLowerCase()).not.toContain(
      'choose a family',
    )
    await closeWizard(page)

    await openWizard(page, LSP)
    await expect(inDialog(page, 'wizard-candidate')).toHaveCount(1)
    expect(postsFor(posts, 'propose')).toHaveLength(1)
    await closeWizard(page)
  })

  // The rendered half of the LSP page: the evidence line names the files the fixture
  // folder really holds. (The ranking itself is the model step's, and belongs to the
  // Python suite — a browser cannot rank a model's answer.)
  test('the LSP list shows the proposal with the evidence line naming this folder', async ({
    page,
  }) => {
    await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    await openWorkBench(page)
    await pointTabAt(page)

    await openWizard(page, LSP)
    const row = inDialog(page, 'wizard-candidate').first()
    await expect(row.locator('[data-testid="wizard-candidate-name"]')).toHaveText(
      'css-language-server',
    )
    const evidence = (
      (await row.locator('[data-testid="wizard-candidate-line"]').textContent()) ?? ''
    ).replace(/\s+/g, ' ')
    expect(evidence).toContain('.css')
    // The names it quotes are files the folder holds — read from disk, not from the
    // fixture this spec wrote.
    for (const name of ['site.css', 'theme.css']) {
      expect(fs.existsSync(path.join(WORKSPACE, name)), name).toBe(true)
      expect(evidence).toContain(name)
    }
    await closeWizard(page)
  })

  // Choose → prepare → apply, with the posts routed.
  test('the whole walk, page by page', async ({ page, context, request }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const posts = await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    // Page 3 asserts the declaration file is absent, so the folder is put into that
    // state here rather than inherited from which test ran before it.
    await seedThenClearReserved(request)
    await openWorkBench(page)
    await pointTabAt(page)

    await openWizard(page, MCP)
    await inDialog(page, 'wizard-candidate').first().click()
    await expect(inDialog(page, 'wizard-continue')).toBeEnabled()
    await inDialog(page, 'wizard-continue').click()

    // Page 2 — the complete member, the readiness pair and the install line.
    await expect(inDialog(page, 'wizard-member')).toBeVisible()
    const memberText = (await inDialog(page, 'wizard-member').textContent()) ?? ''
    expect(memberText).toContain('mcp-server-fetch')
    await expect(inDialog(page, 'wizard-readiness')).toHaveText('not installed')
    await expect(inDialog(page, 'wizard-install-line')).toHaveText('pip install mcp-server-fetch')
    // The not-installed candidate is present and flagged, never dropped.
    await expect(inDialog(page, 'wizard-continue')).toBeEnabled()
    await inDialog(page, 'wizard-continue').click()

    // Page 3 — the member verbatim, the copy action, the path, the restart line.
    const snippetText = (await inDialog(page, 'wizard-snippet').textContent()) ?? ''
    expect(snippetText).toBe(PREPARED.snippet)
    // A member, never a whole file: it is one key, and it parses inside an object.
    expect(snippetText.trim().startsWith('"fetch": {')).toBe(true)
    expect(() => JSON.parse(`{${snippetText}}`)).not.toThrow()

    // The absolute path of the file it belongs in, and the restart sentence.
    await expect(inDialog(page, 'wizard-path')).toContainText(
      path.join(RESERVED, 'mcp-settings.json'),
    )
    const restart = (await inDialog(page, 'wizard-restart').textContent()) ?? ''
    expect(restart).toContain('restart')
    // The file does not exist, so the page says to create it.
    expect(fs.existsSync(path.join(RESERVED, 'mcp-settings.json'))).toBe(false)
    await expect(inDialog(page, 'wizard-missing')).toBeVisible()
    // The wizard has no restart control of its own: the restart is a sentence
    // pointing at the panel's own button.
    await expect(dialog(page).getByRole('button', { name: /restart/i })).toHaveCount(0)

    // One click copies, and the copy says so.
    await inDialog(page, 'wizard-copy').click()
    await expect(inDialog(page, 'wizard-copy')).toHaveText('Copied')
    await expect.poll(() => clipboardText(page)).toBe(PREPARED.snippet)

    // Page 3 issued no request: everything it printed came with the prepare.
    expect(postsFor(posts, 'prepare')).toHaveLength(1)
    await closeWizard(page)
  })

  // The header line is on screen the moment the dialog opens, on every page, and no
  // token or cost figure ever appears in the card.
  test('every page names agent, server and model, and shows no figure', async ({ page }) => {
    await openWorkBench(page)
    const agent = await currentAgent(page)
    const names = await connectionNames(page, agent.id)
    expect(names.canRun, 'the suite agent can run').toBe(true)
    // The three names the header line is built from, read from the server rather
    // than spelled here. A null would be a fixture problem, and the row below would
    // then compare against `null` and pass on an empty line.
    expect(names.agent, 'the suite agent is named').toBeTruthy()
    expect(names.server, 'the suite server is named').toBeTruthy()
    expect(names.model, 'the suite model is named').toBeTruthy()

    await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    await openWizard(page, MCP)

    const header = inDialog(page, 'wizard-header')
    await expect(header).toBeVisible()
    const line = ((await header.textContent()) ?? '').replace(/\s+/g, ' ')
    expect(line).toContain(HEADER_LEAD)
    expect(line).toContain(names.agent!)
    expect(line).toContain(names.server!)
    expect(line).toContain(names.model!)

    // Page 1, then 2, then 3: the same line, and no figure anywhere in the card.
    for (const step of ['page1', 'page2', 'page3']) {
      const text = ((await dialog(page).textContent()) ?? '').replace(/\s+/g, ' ')
      expect(text, step).toContain(HEADER_LEAD)
      expect(text, step).toContain(names.model!)
      // No token/cost figure: the words the app would use, and no number beside
      // them. (The catalogue's own names may hold a digit — `context7` — so the claim
      // is about the meters' vocabulary, not about digits in prose.)
      for (const marker of [' t/s', ' tokens', 'token/s', ' ctx', '$', 'cost']) {
        expect(text, `${step}: ${marker}`).not.toContain(marker)
      }
      if (step === 'page1') {
        await inDialog(page, 'wizard-candidate').first().click()
        await inDialog(page, 'wizard-continue').click()
      } else if (step === 'page2') {
        await inDialog(page, 'wizard-continue').click()
      }
    }
    await closeWizard(page)
  })

  // An unreachable model is a named sentence on the page, and an empty candidate
  // answer is a different one — two renderings, never one.
  test('a refused model and an empty answer are two different sentences', async ({ page }) => {
    await openWorkBench(page)
    await pointTabAt(page)

    await routeWizardSteps(page, {
      propose: {
        outcome: 'failed',
        sentence: 'Could not reach the model endpoint: refused',
        proposals: [],
      },
    })
    await openWizard(page, LSP)
    const failure = inDialog(page, 'wizard-message')
    await expect(failure).toContainText('Could not reach the model endpoint')
    // A way to press again, and the stop's sentence is nowhere on the page.
    await expect(inDialog(page, 'wizard-retry')).toBeVisible()
    expect((await dialog(page).textContent()) ?? '').not.toContain('Nothing offered fits')
    await closeWizard(page)

    await routeWizardSteps(page, {
      propose: {
        outcome: 'empty',
        sentence: 'No language server found for this folder.',
        proposals: [],
        // The route always answers the path, so the fixture does too: the stop
        // sentence is required to name the file it would have belonged in.
        declarationPath: path.join(RESERVED, 'lsp-settings.json'),
      },
    })
    await openWizard(page, LSP)
    // The stop names the declaration file and ends the road — no way on.
    const stop = inDialog(page, 'wizard-message')
    await expect(stop).toContainText('Nothing offered fits')
    await expect(stop).toContainText('lsp-settings.json')
    await expect(inDialog(page, 'wizard-continue')).toHaveCount(0)
    await expect(inDialog(page, 'wizard-retry')).toHaveCount(0)
    // And no free-text field: the wizard never becomes the editor it replaces.
    await expect(dialog(page).locator('input[type="text"]')).toHaveCount(0)
    await expect(dialog(page).locator('textarea')).toHaveCount(0)
    await closeWizard(page)
  })

  // A key-bearing entry's snippet carries the one canonical sentinel in the value
  // slot, and page 3 says it will not authenticate until it is replaced. The payload
  // is the route's own shape for the catalogue's context7 entry.
  test('a key-bearing entry shows the sentinel and the warning beside it', async ({ page }) => {
    const keyPrepared = {
      ...PREPARED,
      id: 'context7',
      member: {
        type: 'remote',
        enable: true,
        url: 'https://mcp.context7.com/mcp',
        headers: { CONTEXT7_API_KEY: SENTINEL },
      },
      snippet:
        '"context7": {\n  "type": "remote",\n  "enable": true,\n  ' +
        '"url": "https://mcp.context7.com/mcp",\n  "headers": {\n    ' +
        `"CONTEXT7_API_KEY": "${SENTINEL}"\n  }\n}`,
      valueForm: 'sentinel',
      valueWarning:
        `This entry carries ${SENTINEL} in the value slot: it will not ` +
        'authenticate until that slot is replaced with your key.',
    }
    await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: keyPrepared })
    await openWorkBench(page)
    await pointTabAt(page)

    await openWizard(page, MCP)
    // The catalogue's own key-bearing entry, chosen by its listed name.
    await inDialog(page, 'wizard-candidate').filter({ hasText: 'Context7' }).click()
    await inDialog(page, 'wizard-continue').click()
    await inDialog(page, 'wizard-continue').click()

    // The sentinel is in the text the user copies, in its one canonical spelling.
    const snippetText = (await inDialog(page, 'wizard-snippet').textContent()) ?? ''
    expect(snippetText).toContain(SENTINEL)
    // And the page says what the slot means, in the snippet module's words.
    await expect(inDialog(page, 'wizard-warning')).toContainText('will not authenticate until')
    await closeWizard(page)
  })

  // Over a whole walk of both families: the reserved folder is byte- and
  // mtime-identical afterwards, and nothing appeared in it.
  test('a whole walk leaves the reserved folder exactly as it found it', async ({
    page,
    context,
    request,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    // Start from nothing in here, whatever the pool had admitted earlier.
    await seedThenClearReserved(request)
    await openWorkBench(page)
    await pointTabAt(page)

    // The wizard's routes never admit a hub set (discovery acquires none), and the
    // pool will not seed this path again while its entry is live, so this folder has
    // no reserved folder at all — the strongest form of the row: a walk that ends
    // with a declaration file appearing where there was no folder is exactly the
    // write the feature promises never to do.
    const before = reservedSnapshot()

    for (const panel of PANELS) {
      await openWizard(page, panel)
      await walkToApply(page)
      await inDialog(page, 'wizard-copy').click()
      await closeWizard(page)
    }

    // Bytes and mtimes identical — or, as here, still absent.
    expect(reservedSnapshot()).toEqual(before)
    expect(fs.existsSync(RESERVED), 'no request created the reserved folder').toBe(
      before.missing === false,
    )
    // And neither family's declaration file exists.
    for (const name of ['mcp-settings.json', 'lsp-settings.json']) {
      expect(
        fs.existsSync(path.join(RESERVED, name)),
        `${name} was created by a wizard request`,
      ).toBe(false)
    }
  })

  // The hand-over fills the composer and nothing else.
  test('the install hand-over fills the composer, sends nothing and arms nothing', async ({
    page,
  }) => {
    const chatRequests: string[] = []
    page.on('request', (request) => {
      const pathname = new URL(request.url()).pathname
      if (pathname === '/api/chat' || pathname === '/api/chat/pause') {
        chatRequests.push(pathname)
      }
    })
    await routeWizardSteps(page, { propose: PROPOSED_OK, prepare: PREPARED })
    await openWorkBench(page)
    await pointTabAt(page)

    await openWizard(page, MCP)
    await inDialog(page, 'wizard-candidate').first().click()
    await inDialog(page, 'wizard-continue').click()

    const handOver = inDialog(page, 'wizard-hand-over')
    await expect(handOver).toBeVisible()
    await handOver.click()

    // The draft holds the install line, verbatim.
    await expect(page.locator(DRAFT)).toHaveValue('pip install mcp-server-fetch')
    // Nothing was sent, nothing was staged, and focus is not on a send control.
    expect(chatRequests).toEqual([])
    await expect(page.locator(STAGED_STRIP)).toHaveCount(0)
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    expect(focused, 'the hand-over does not arm the send').not.toBe('composer-send')
    await expect(page.locator(SEND)).toBeEnabled()
    await closeWizard(page)
  })
})

// The only gate is the model.
test.describe('the only gate is the model', () => {
  test.beforeEach(() => {
    createFixtureWorkspace()
  })

  test.afterEach(async ({ page }) => {
    await page.close()
    fs.rmSync(WORKSPACE, { recursive: true, force: true })
  })

  // An agent with no model: both buttons inert, and each inert button's accessible
  // name is the refusal — matched by a fragment of its **reason**, so it is never
  // matched by its live name (the way `04-agent-modes` queries a slot).
  test('with no resolvable model both buttons are inert and say why', async ({ page }) => {
    // Every agent loses its model, so no button can resolve one.
    await page.route(
      (url) => url.pathname === '/api/agents',
      async (route) => {
        const body = (await (await route.fetch()).json()) as { agents?: Record<string, unknown>[] }
        body.agents = (body.agents ?? []).map((agent) => ({
          ...agent,
          modelId: null,
          modelName: null,
        }))
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body),
        })
      },
    )
    await openWorkBench(page)

    // The composer's **existing** no-model warning is on screen in this state, so it
    // is the witness for "the app's existing words": the wizard's inert reason is
    // compared against the refusal the app already had, never against a copy of a
    // sentence this spec wrote.
    const warning = page.getByTestId('composer-agent-warning')
    await expect(warning).toBeVisible()
    const existing = await warning.getAttribute('aria-label')
    expect(existing).toContain('no model')

    for (const panel of PANELS) {
      const button = setupButton(page, panel)
      await expect(button).toBeDisabled()
      // The reason, not the live name — and the same string is the tooltip.
      const name = await button.getAttribute('aria-label')
      expect(name).not.toBe(SET_ME_UP)
      expect(name).toContain('no model')
      expect(name).toContain('assign a model')
      await expect(button).toHaveAttribute('title', name!)
      // The two surfaces speak the app's one refusal, not two wordings of it: the
      // composer's icon and this button share the phrase, and the wizard's only
      // addition is the agent's own name, which the row is about.
      expect(existing).toContain('has no model to run with')
      expect(name).toContain('has no model to run with')
    }
    // And the live name matches nothing inert: the two states are distinguishable.
    await expect(page.getByRole('button', { name: SET_ME_UP, exact: true })).toHaveCount(0)
  })
})
