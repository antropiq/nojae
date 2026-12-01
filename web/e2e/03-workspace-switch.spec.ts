import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  LOCATION_FIELD,
  foldPath,
  installationRoot,
  openWorkBench,
  setRoot,
} from './support/workbench'

// The working location is what every workspace-relative path in the app is measured
// from, so moving **a tab's** folder invalidates all of them at once.
//
// **The move is a tab's, not the process's.** The gesture is the app bar's field and
// its Set button; the tab adopts the server's canonical answer and every
// workspace-scoped request of that tab carries it. There is no process-wide location
// to restore, so the teardown only removes the scratch folder: a reload keeps the
// tab's folder, and a new tab enters on the installation folder because this one
// never wrote a browser-wide value.
//
// The other half of the same rule, and the point of the app-level store: a move
// changes **nothing** about the model connection, the agents or the prompt helpers.
// Those are rows of the installation's `nojae.db`, so what a user built once is
// there in every workspace with no setup step — and a fresh workspace's `.nojae/`
// holds only what is genuinely workspace-declared.
//
// No LLM call is needed except in the one streaming check at the end. The new root
// is a scratch folder under the repo, created and removed by this spec with node's
// `fs` — not through `/api/fs/file`: admitting it seeds a `.nojae/` there, and that
// folder is reserved, so the Editor will not delete the subtree that holds it.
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
async function admit(request: import('@playwright/test').APIRequestContext): Promise<void> {
  const res = await request.get('/api/mcp', { params: WS })
  expect(res.ok(), `could not admit the scratch workspace: ${await res.text()}`).toBe(true)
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
// Everything the tests created beside it is cleared; the folder itself is removed by
// the suite's teardown, once the pool no longer needs it.
function clearVisibleEntries(): void {
  fs.mkdirSync(WORKSPACE, { recursive: true })
  for (const entry of fs.readdirSync(WORKSPACE)) {
    if (entry === '.nojae') continue
    fs.rmSync(path.join(WORKSPACE, entry), { recursive: true, force: true })
  }
}

test.beforeAll(() => {
  fs.rmSync(WORKSPACE, { recursive: true, force: true })
})

test.beforeEach(() => {
  clearVisibleEntries()
})

test.afterEach(async ({ request }) => {
  await removeSentinelHelper(request)
  clearVisibleEntries()
})

// The move, on the real disk and through the app bar. The panels read this tab's
// folder like every other surface: the move fires both hub reads, and their answers
// are about the folder just adopted. Armed before the gesture, so the responses
// cannot be missed. The read is also what admits the folder — the moment the pool
// seeds it.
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

  // The field holds the folder the **server** answered, not the text that was typed.
  await expect(page.locator(LOCATION_FIELD)).toHaveValue(WORKSPACE)

  // The acceptance for the reserved folder's seeding. A brand-new workspace ends up
  // with exactly the files that are genuinely workspace-declared: the policy, the
  // MCP declaration (from the committed template), and the LSP *template* only (the
  // declaration itself is hand-written, so it must not appear here). The model
  // connection, the agents and the prompt helpers are rows of the install's store,
  // so there is no settings, modes or helpers file to seed.
  expect(fs.readdirSync(path.join(WORKSPACE, '.nojae')).sort()).toEqual([
    'lsp-settings.template.json',
    'mcp-settings.json',
    'read-write-policy.json',
  ])

  // Moving back is the same gesture, and the tab follows it.
  await setRoot(page, original)
  await expect(page.locator(LOCATION_FIELD)).toHaveValue(original)
})

// The no-URL rule, which is the whole reason a per-tab folder is possible: two tabs
// on one address can be on two folders, because the address says nothing about the
// folder. The field is the only place a folder is written, and the tab's own
// `sessionStorage` is the only thing that remembers it.
test('a move never touches the URL bar, and a reload keeps the tab’s folder', async ({
  page,
  request,
}) => {
  const original = await installationRoot(request)

  await openWorkBench(page)
  const openedOn = page.url()
  await expect(page.locator(LOCATION_FIELD)).toHaveValue(original)

  await setRoot(page, WORKSPACE)

  const address = new URL(page.url())
  expect(page.url(), 'a move changed the address bar').toBe(openedOn)
  expect(address.search, 'the folder reached the query string').toBe('')
  expect(address.hash, 'the folder reached the hash').toBe('')

  // A reload is the same tab: it comes back on the folder it moved to, from the
  // tab's own memory, and the address is still the one it opened on.
  await page.reload()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  await expect(page.locator(LOCATION_FIELD)).toHaveValue(WORKSPACE)
  expect(page.url()).toBe(openedOn)

  // A new tab inherits nothing: it lands on the installation folder, on the same
  // address.
  const other = await page.context().newPage()
  await other.goto('/')
  await expect(other.locator(LOCATION_FIELD)).toHaveValue(original)
  expect(other.url()).toBe(page.url())
  await other.close()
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
  await admit(request)

  // AC-1: every row the store answers with is unchanged, and the composer's own
  // dropdown did not move either — a move reloads neither.
  expect(await (await request.get('/api/servers')).json()).toEqual(serversBefore)
  expect(await (await request.get('/api/agents')).json()).toEqual(agentsBefore)
  expect(await (await request.get('/api/prompt-helpers')).json()).toMatchObject({
    slots: helpersBefore.slots,
  })
  await expect(select.locator('option')).toHaveText(optionLabels)

  // AC-2: a fresh workspace carries only the workspace-declared files — no model
  // connection, agent or helper store file at all — and nothing in the app looks for
  // them: the workspace payload carries the folder, the default, the policy and the
  // two hub declarations, and no per-workspace store block.
  expect(fs.readdirSync(path.join(WORKSPACE, '.nojae')).sort()).toEqual([
    'lsp-settings.template.json',
    'mcp-settings.json',
    'read-write-policy.json',
  ])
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
