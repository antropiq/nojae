import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  foldPath,
  folderText,
  installationRoot,
  openWorkBench,
  setRoot,
} from './support/workbench'
import { BROWSE_MESSAGE, browseEntry } from './support/browse-folder'

// The working location is what every workspace-relative path in the app is measured
// from, so moving **a tab's** folder invalidates all of them at once.
//
// **The move is a tab's, not the process's.** The gesture is the app bar button
// and the Browse for folder dialog it opens; the tab adopts the server's
// canonical answer and every workspace-scoped request of that tab carries it.
// There is no process-wide location to restore, so the teardown only removes the
// scratch folder: a reload keeps the tab's folder, and a new tab enters on the
// installation folder because this one never wrote a browser-wide value.
//
// The other half of the same rule, and the point of the app-level store: a move
// changes **nothing** about the model connection, the agents or the prompt helpers.
// Those are rows of the installation's `nojae.db`, so what a user built once is
// there in every workspace with no setup step — and a fresh workspace's `.nojae/`
// holds only what is genuinely workspace-declared.
//
// No LLM call is needed except in the one streaming check at the end. The new root
// is a scratch folder under the repo, created by this spec with node's `fs` and
// removed **once per run** by the suite (`./scratch-folders`) — not through
// `/api/fs/file`: admitting it seeds a `.nojae/` there, and that folder is
// reserved, so the Editor will not delete the subtree that holds it.
//
// The old spec's three Editor cases — a move closing the tabs of the root it leaves,
// the notice for a tab closed with unsaved changes, and a delete in a moved
// workspace trashing under that workspace — drive surfaces this phase does not have
// yet (the tree, the buffers, the notices). They are **not dropped**: the Editor
// gate re-adds them against the Editor's own testids, and this file's header says
// which ones moved out.

const SCRATCH = 'e2e-ws-root-next'
const REPO_ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))))
// The folder as **the server canonicalises it**: `resolve()` answers `realpath`, so
// a canonical root carries the host separator on every request the browser builds
// from it. Comparisons that must survive both spellings fold both sides (`foldPath`).
const WORKSPACE = path.join(REPO_ROOT, SCRATCH)
const WS = { workspace: WORKSPACE }

// The app-level bullet this spec adds and removes again. It is the witness that the
// prompt helpers are the installation's, not the workspace's.
const SENTINEL_HELPER = 'the install store survives a move'

// Admitting a folder is what seeds its reserved files. The hub route is the panel's
// read, named for the tab's folder; it starts no process with the suite's two
// disable flags on. A read of `GET /api/workspace` deliberately seeds nothing, so a
// spec that wants the seeded state asks the same question a panel does.
/** The panel's read of the folder, which is what admits it: the harness asks
 * it and keeps the server's own answer for the assertions that need it. */
async function admit(request: import('@playwright/test').APIRequestContext) {
  return request.get('/api/mcp', { params: WS })
}

// A failed run must not leave the install's bullet list changed for the specs after
// it. The store is app-level and shared by the whole suite, so the cleanup goes
// through the same route the user's dialog does.
async function removeSentinelHelper(request: import('@playwright/test').APIRequestContext) {
  const res = await request.get('/api/prompt-helpers')
  if (!res.ok()) return
  const { slots } = await res.json()
  for (const slot of slots ?? []) {
    if (slot.content === SENTINEL_HELPER) {
      await request.post('/api/prompt-helpers/delete', { data: { id: slot.id } })
    }
  }
}

// The reserved folder is kept **between the tests of this file**: one admission
// seeds it, and the later tests assert about moves rather than about a fresh seed.
// Everything the tests created beside it is cleared; the folder itself is removed
// once per run by the suite, never from here.
//
// **Nothing in this file may delete the folder.** A worker is started again after a
// failing test, so a file-level hook runs a second time mid-file — and the pool
// holds the folder in memory for the life of the server, so a reserved folder
// deleted under it is never seeded again. The tests that follow would then wait
// for files that cannot come back and fail on the wrong thing.
function clearVisibleEntries(): void {
  fs.mkdirSync(WORKSPACE, { recursive: true })
  for (const entry of fs.readdirSync(WORKSPACE)) {
    if (entry === '.nojae') continue
    fs.rmSync(path.join(WORKSPACE, entry), { recursive: true, force: true })
  }
}

test.beforeEach(() => {
  clearVisibleEntries()
})

test.afterEach(async ({ request }) => {
  await removeSentinelHelper(request)
  clearVisibleEntries()
})

// The move, on the real disk and through the app bar. The panels read this tab's
// folder like every other surface: the move fires both hub reads, and their answers
// are about the folder just adopted. Armed before the **move**, so the responses
// cannot be missed. The move is also what admits the folder — the moment the pool
// leaves its reserved files behind.
//
// The tab stands on the scratch before the reads are armed: the scratch is
// created outside the app, so its first workspace-scoped request of the run is
// the move's own, never an earlier test's or the boot's — and a response armed
// around that first move can only be the one it fires.
test('a move adopts the server’s answer and re-reads the tools for the new folder', async ({
  page,
  request,
}) => {
  const original = await installationRoot(request)
  fs.writeFileSync(path.join(WORKSPACE, 'README.md'), '# scratch\n', 'utf8')

  await openWorkBench(page)

  const panelMcp = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/mcp' &&
      foldPath(new URL(res.url()).searchParams.get('workspace') ?? '') === foldPath(WORKSPACE),
  )
  const panelLsp = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === '/api/lsp' &&
      foldPath(new URL(res.url()).searchParams.get('workspace') ?? '') === foldPath(WORKSPACE),
  )
  await setRoot(page, WORKSPACE)
  const [mcpAnswer, lspAnswer] = await Promise.all([panelMcp, panelLsp])
  expect(mcpAnswer.ok(), `the MCP panel read failed: ${await mcpAnswer.text()}`).toBe(true)
  expect(lspAnswer.ok(), `the LSP panel read failed: ${await lspAnswer.text()}`).toBe(true)

  // The label holds the folder the **server** answered, not the path that was walked.
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(WORKSPACE))

  // The acceptance for the reserved folder's seeding. A brand-new workspace ends up
  // with exactly the files that are genuinely seeded: the policy file and the LSP
  // *template* only (the declaration itself is hand-written, so it must not appear
  // here). The MCP declaration is **not** seeded — the app's own connectors come
  // from code, and that file is created by the first switch recorded — and the
  // model connection, the agents and the prompt helpers are rows of the install's
  // store, so there is no settings, modes or helpers file either.
  expect(fs.readdirSync(path.join(WORKSPACE, '.nojae')).sort()).toEqual([
    'lsp-settings.template.json',
    'read-write-policy.json',
  ])
  // And the app's own tools are offered here anyway, with no declaration file.
  const mcpBody = await mcpAnswer.json()
  expect(mcpBody.connectors.map((row: { id: string }) => row.id)).toEqual([
    'console',
    'fedit',
    'planner',
    'interaction',
  ])

  // Moving back is the same gesture, and the tab follows it.
  await setRoot(page, original)
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(original))
})

// The no-URL rule, which is the whole reason a per-tab folder is possible: two tabs
// on one address can be on two folders, because the address says nothing about the
// folder. The dialog's Apply is the only place a folder is written, and the tab's
// own `sessionStorage` is the only thing that remembers it.
test('a move never touches the URL bar, and a reload keeps the tab’s folder', async ({
  page,
  request,
}) => {
  const original = await installationRoot(request)

  await openWorkBench(page)
  const openedOn = page.url()
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(original))

  await setRoot(page, WORKSPACE)

  const address = new URL(page.url())
  expect(page.url(), 'a move changed the address bar').toBe(openedOn)
  expect(address.search, 'the folder reached the query string').toBe('')
  expect(address.hash, 'the folder reached the hash').toBe('')

  // A reload is the same tab: it comes back on the folder it moved to, from the
  // tab's own memory, and the address is still the one it opened on.
  await page.reload()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(WORKSPACE))
  expect(page.url()).toBe(openedOn)

  // A new tab inherits nothing: it lands on the installation folder, on the same
  // address.
  const other = await page.context().newPage()
  await other.goto('/')
  await expect.poll(async () => foldPath(await folderText(other))).toBe(foldPath(original))
  expect(other.url()).toBe(page.url())
  await other.close()
})

// The dialog's own walk, at e2e fidelity where the unit tests cannot reach: each
// level is a server read, so contract 7 is observed here end to end — every
// browse request names exactly one folder — walking one level down from the
// start folder and back up out of it. The walk itself is Dismissed: the tab
// moves only at Apply.
test('the dialog browses one level at a time, down and up', async ({ page }) => {
  // The fixture folder holds one folder of its own, and that one holds a
  // folder with a folder inside it: a row is enterable only when its level
  // holds something, so the walk's down-and-up runs over two real levels.
  fs.mkdirSync(path.join(WORKSPACE, 'inner', 'deep', 'deeper'), { recursive: true })

  await openWorkBench(page)
  await setRoot(page, WORKSPACE)

  // Armed before the first press: the walk's requests are the only browse
  // reads this page makes, and each one names a single folder.
  const browses: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/workspace/browse') {
      browses.push(url.searchParams.get('folder') ?? '')
    }
  })

  await page.getByTestId('appbar-location-set').click()
  const dialog = page.getByTestId('browse-folder-dialog')
  await expect(dialog).toBeVisible()
  // The walk opens on the tab's current folder, and its level is read.
  await expect(page.getByTestId('browse-folder-current')).toHaveText(WORKSPACE)
  const inner = browseEntry(page, 'inner')
  await expect(inner).toBeVisible()

  // Down: the first press chooses the folder, the second walks into it — the
  // walk stands on the folder, having read exactly its one level.
  await inner.click()
  await expect(inner).toHaveClass(/Mui-selected/)
  await inner.click()
  const landed = path.join(WORKSPACE, 'inner')
  await expect(page.getByTestId('browse-folder-current')).toHaveText(landed)
  await expect
    .poll(async () => browses.filter((folder) => foldPath(folder) === foldPath(landed)).length)
    .toBe(1)
  // The level below reads as one level too: its own folder, one request. A
  // row press chooses; a press on the chosen row walks into it.
  const deep = browseEntry(page, 'deep')
  await expect(deep).toBeVisible()
  await deep.click()
  await expect(deep).toHaveClass(/Mui-selected/)
  await deep.click()
  const deeper = path.join(landed, 'deep')
  await expect(page.getByTestId('browse-folder-current')).toHaveText(deeper)

  // Up: one press, one level back — and every browse the walk made named a
  // single folder it stood on, never a third and never a whole tree.
  const up = page.getByTestId('browse-folder-up')
  await expect(up).toBeEnabled()
  await up.click()
  await expect(page.getByTestId('browse-folder-current')).toHaveText(landed)
  await up.click()
  await expect(page.getByTestId('browse-folder-current')).toHaveText(WORKSPACE)
  await expect
    .poll(async () =>
      browses.every((folder) =>
        [WORKSPACE, landed, deeper].some((known) => foldPath(folder) === foldPath(known)),
      ),
    )
    .toBe(true)

  // The walk changed nothing: Dismiss leaves the tab on the folder it opened on.
  await page.getByTestId('browse-folder-dismiss').click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(WORKSPACE))
})

// Contract 4 at end-to-end fidelity: a folder the server refuses says the
// server's own sentence in the dialog, and the tab's folder never moved. The
// refused folder is a **file** named as one — the server's verdict, not a rule
// this spec invents. The walk itself cannot offer it (a listing carries folders
// only), so the harness holds the Apply's request to the refused folder while
// the dialog runs its own gestures: the sentence asserted is the real
// server's, and the refusal path — dialog open, workspace untouched — is the
// app's own.
test('a refused Apply says the server’s sentence and leaves the tab where it is', async ({
  page,
}) => {
  fs.writeFileSync(path.join(WORKSPACE, 'README.md'), '# scratch\n', 'utf8')
  fs.mkdirSync(path.join(WORKSPACE, 'inner'), { recursive: true })

  await openWorkBench(page)
  await setRoot(page, WORKSPACE)

  // The server's verdict about the refused folder, asked of the real route:
  // the same question Apply asks, so the sentence below is the one the server
  // actually answers with — not one this file restates.
  const notAFolder = path.join(WORKSPACE, 'README.md')
  const verdict = await page.request.get('/api/workspace', { params: { workspace: notAFolder } })
  expect(verdict.status(), 'the fixture file should be refused as a workspace').toBe(422)
  const sentence = String((await verdict.json()).detail)

  // The walk's own level, read before anything is intercepted: the dialog
  // stands on the folder, and Apply is inert before any choice.
  await page.getByTestId('appbar-location-set').click()
  const dialog = page.getByTestId('browse-folder-dialog')
  await expect(dialog).toBeVisible()
  await expect(page.getByTestId('browse-folder-current')).toHaveText(WORKSPACE)
  await expect(page.getByTestId('browse-folder-apply')).toBeDisabled()

  // The intercept answers only the **move**, never the folder reads: the
  // refused folder cannot be offered by the walk (a listing carries folders
  // only), so the choice the dialog hands over is held to the refused folder
  // and the answer is the server's own verdict about it.
  await page.route(
    (url) => url.pathname === '/api/workspace' && url.searchParams.get('workspace') !== null,
    (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ detail: sentence }),
      }),
  )
  // The walk's own gesture: one press chooses the folder the level lists.
  const inner = browseEntry(page, 'inner')
  await expect(inner).toBeVisible()
  await inner.click()
  await page.getByTestId('browse-folder-apply').click()

  // The refusal is stated in the dialog, in the server's words; the dialog
  // stays open and the tab is still on the folder the refusal left it on.
  await expect(page.locator(BROWSE_MESSAGE)).toHaveText(sentence)
  await expect(dialog).toBeVisible()
  await expect.poll(async () => foldPath(await folderText(page))).toBe(foldPath(WORKSPACE))
})

// AC-1 and AC-2 in one place: a move is a change of *folder*, never of the
// installation's settings. The servers and their models, the agents and the prompt
// helpers are read from `nojae.db`, so they are the same rows on both sides of the
// move — with no setup step — while the new workspace's `.nojae/` holds no store
// file at all.
//
// The reads are the app's own routes, not the database's bytes: a spec that opens
// the store is a second authority on it.
test('a move leaves the store unchanged and seeds no store files', async ({ page, request }) => {
  const original = await installationRoot(request)

  fs.mkdirSync(WORKSPACE, { recursive: true })
  const serversBefore = await (await request.get('/api/servers')).json()
  const agentsBefore = await (await request.get('/api/agents')).json()
  expect(agentsBefore.agents.length).toBeGreaterThan(0)

  // One bullet added through the app's own writer while the boot root is the active
  // workspace. It belongs to the install, so it has to be there after the move —
  // and it is the read route, never a file, that says so.
  const addedRes = await request.post('/api/prompt-helpers/add', {
    data: { color: '#2ec27e', content: SENTINEL_HELPER },
  })
  expect(addedRes.ok(), await addedRes.text()).toBe(true)
  const helpersBefore = await addedRes.json()

  await openWorkBench(page)
  const select = page.locator(AGENT_SELECT)
  await expect(select).toBeVisible()
  const optionLabels = await select.locator('option').allTextContents()

  await setRoot(page, WORKSPACE)
  // The move is a read; the hub route is the panel's read and the one that
  // admits the folder — the moment the reserved files are left behind.
  const answer = await admit(request)
  expect(answer.ok(), `could not admit the scratch workspace: ${await answer.text()}`).toBe(true)
  // The reserved folder the admission seeds, exactly as the seeding leaves it: no
  // MCP declaration (the app's own connectors come from code) and no LSP one.
  await expect
    .poll(async () => fs.existsSync(path.join(WORKSPACE, '.nojae', 'read-write-policy.json')), {
      message: 'the admission should have seeded the reserved folder',
    })
    .toBe(true)
  expect(fs.readdirSync(path.join(WORKSPACE, '.nojae')).sort()).toEqual([
    'lsp-settings.template.json',
    'read-write-policy.json',
  ])
  const admittedMcp = await answer.json()
  expect(admittedMcp.connectors.map((row: { id: string }) => row.id)).toEqual([
    'console',
    'fedit',
    'planner',
    'interaction',
  ])

  // AC-1: every row the store answers with is unchanged, and the composer's own
  // dropdown did not move either — a move reloads neither.
  expect(await (await request.get('/api/servers')).json()).toEqual(serversBefore)
  expect(await (await request.get('/api/agents')).json()).toEqual(agentsBefore)
  expect(await (await request.get('/api/prompt-helpers')).json()).toMatchObject({
    slots: helpersBefore.slots,
  })
  await expect(select.locator('option')).toHaveText(optionLabels)

  // AC-2: nothing in the app looks for a store file, and the workspace payload
  // carries the folder, the default, the policy and the two hub declarations,
  // and no per-workspace store block.
  const location = await (await request.get('/api/workspace', { params: WS })).json()
  expect(Object.keys(location).sort()).toEqual([
    'default',
    'hubs',
    'lspSettings',
    'lspSettingsTemplate',
    'mcpSettings',
    'policy',
    'workspace',
  ])
  // These two are **roots**, and a root is answered canonically — the `/`-joined
  // rule is for workspace-*relative* payload fields, never for the folder itself.
  expect(location.workspace).toBe(WORKSPACE)
  expect(location.default).toBe(original)
})

// A WorkBench reply at the installation folder, so the suite is proven *configured*
// and not merely readable: with the test switch on, a mispointed or malformed
// fixture refuses with the store's own sentence naming the file, which is a far more
// honest failure than a timeout. Nothing is asserted about the wording — the
// endpoint is a real server, so only the shape of the stream is.
test('the installation folder streams a reply from the test settings file', async ({
  page,
  request,
}) => {
  await installationRoot(request)

  await openWorkBench(page)
  await page.getByTestId('composer-draft').fill('Reply with exactly one word.')
  await page.getByTestId('composer-send').click()

  // Wait for the reply to **finish**: the composer swaps Send for Stop while one
  // streams, so Send being back is the stream's own end. Leaving it in flight would
  // make the next spec's write — or any other mutation — answer 409 for a reason
  // that has nothing to do with what it asserts.
  //
  // The bound is the test's own, not the 30 s expect default: this is the first
  // thing to ask the model after the server booted, so a cold server's first reply
  // carries its load/warm-up time. Kept under the test's own 120 s budget, which is
  // the wait that actually fails the spec.
  await expect(page.getByTestId('composer-send')).toBeVisible({ timeout: 90_000 })

  // A misconfigured fixture refuses with the store's sentence on the error line
  // rather than streaming; a real reply lands in the card. Checking the refusal
  // first means a failure says which of the two happened.
  await expect(page.getByTestId('composer-error')).toHaveCount(0)
  const reply = page.locator('[data-testid^="message-card-"]:has([data-testid="message-copy"])')
  await expect(reply).toHaveCount(1)
  await expect.poll(async () => (await reply.first().innerText()).trim().length).toBeGreaterThan(0)
  // And the reply is the model's own, not a fragment of a cut stream: a server cut
  // says so on the card itself.
  await expect(reply).not.toContainText('Cut short by the server')
})
