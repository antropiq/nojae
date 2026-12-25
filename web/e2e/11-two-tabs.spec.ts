import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  COMPOSER_ERROR,
  DRAFT,
  LOCATION_FIELD,
  LOCATION_SET,
  MESSAGE_CARD,
  PAUSE,
  REPLY_CARD,
  RESTART,
  SEND,
  STOP,
  USER_CARD,
  foldPath,
  folderText,
  installationRoot,
  selectedAgent,
  setRoot,
} from './support/workbench'
import {
  NOTICE_ERROR,
  SAVE_BUTTON,
  TAB_DIRTY,
  openEditor,
  openFile,
  teardownScratch,
  typeAtEnd,
} from './support/editor'

// The two-tab run: the acceptance items that need a browser and two independent
// tabs on one address.
//
// **What this spec proves, and what it leaves to the human checklist.**
//
// Automated here:
//   * two tabs on the same URL, each on its own folder, each asking about its own
//     folder, and the address bar identical in both;
//   * each tab answers as its own agent, and moving one moves nothing in the other;
//   * a reload returns each tab to its own folder and its own agent;
//   * a new tab lands on the installation folder — not on A's or B's;
//   * a third tab pointed at A sees A's folder, with its own agent;
//   * closing a tab mid-reply stops that tab's turn and the other tab's reply
//     completes.
//   * **two tabs on one folder** each hold their own reply: both stream at the same
//     time and each finishes whole, each keeping its own messages; a Pause reaches
//     the reply of the tab that asks and no sibling's; a save from either tab lands
//     while the folder streams; a lot in one tab runs while the sibling converses,
//     and a second lot launch on that folder is refused naming the folder; a restart
//     or a reload in one tab reaches no other.
//
// **Human-only, carried into the final smoke checklist** — both need a real model
// whose answers can be read and compared, which is exactly what a real-server spec
// may not assert on (the suite's endpoint samples):
//   1. Two replies answering at once, each on its own tab's agent and therefore its
//      own model/endpoint, where the answers can be compared and each tool answer
//      names the folder of the tab that asked. The proof is the tool payloads, not
//      the prose, and a real model is required to produce them.
//   2. Which reply a pause reached, read off the answers themselves — the automated
//      case below proves it by each tab's own controls and stream, never by the
//      wording a model chose.
//
// The old spec proved "each folder lists its own files" through the Editor's tree.
// The tree is the Editor's own surface, so that half belongs to the Editor gate;
// what proves the same fact on this side is the **request each tab makes**: every
// workspace-scoped read names the folder that tab is on, and no tab ever asks about
// the other's. That is the per-tab rule, read where it is decided.
//
// No cross-tab invalidation is assumed: a file created in one folder is invisible to
// a tab that has not refreshed, which is why the assertions read the folder each tab
// was pointed at and nothing else.

const REPO_ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))))
// Both as **the server canonicalises them**: `resolve()` answers `realpath`, so the
// app bar's field holds the host's own separators. Forcing `/` here is a second
// spelling of one folder that never matches what the tab displays on Windows.
const ROOT_A = path.join(REPO_ROOT, 'e2e-two-tabs-a-next')
const ROOT_B = path.join(REPO_ROOT, 'e2e-two-tabs-b-next')

function resetFolders(): void {
  for (const root of [ROOT_A, ROOT_B]) {
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(root, { recursive: true })
  }
}

/** The workspace-scoped requests one tab made, as `<pathname>?workspace=<root>`. */
function workspaceReads(page: import('@playwright/test').Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) return
    const root = url.searchParams.get('workspace')
    if (root !== null) seen.push(`${url.pathname} ${foldPath(root)}`)
  })
  return seen
}

async function openWorkBenchTab(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/')
  await page.getByTestId('tab-workbench').click()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  await expect(page.locator(LOCATION_FIELD)).toBeVisible()
  await expect(page.locator(DRAFT)).toBeVisible()
}

async function readAgents(request: import('@playwright/test').APIRequestContext) {
  const res = await request.get('/api/agents')
  expect(res.ok(), `GET /api/agents failed: ${await res.text()}`).toBe(true)
  return res.json()
}

/** Long enough that the stub is still talking while the next step happens. */
const PROMPT = 'Write roughly three hundred words about river deltas.'

/** A tab's session id, as its own chat POST names it. */
interface TabSession {
  id: string | null
}

/**
 * Follow one tab's chat POSTs for the session id it addresses its reply with.
 *
 * The id lives in the tab's memory only, so its own requests are the only place a
 * spec can read it — which is also how a request made from here can address
 * exactly the reply of that tab.
 */
function tabSession(page: import('@playwright/test').Page): TabSession {
  const seen: TabSession = { id: null }
  page.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/api/chat') return
    const value = request.headers()['nojae-session-id']
    if (value) seen.id = value
  })
  return seen
}

async function requireSession(tab: TabSession): Promise<string> {
  await expect
    .poll(() => tab.id, { message: "the tab's chat POST carried no session header" })
    .not.toBeNull()
  const id = tab.id
  if (id === null) throw new Error("the tab's chat POST carried no session header")
  return id
}

/**
 * What the pause route answers for one tab's reply: 409 means that pair holds
 * none, so the folder having a sibling reply in it says nothing here.
 */
async function pauseStatus(
  request: import('@playwright/test').APIRequestContext,
  root: string,
  session: string,
): Promise<number> {
  const res = await request.post('/api/chat/pause', {
    params: { workspace: root },
    headers: { 'nojae-session-id': session },
  })
  return res.status()
}

/**
 * Wait until **this tab** has no reply streaming any more.
 *
 * The Send control coming back says this tab's stream ended; the tab's slot is
 * retired by the server's own cleanup, a hair later. Asking the pause route is
 * asking that same slot, and a 409 is that pair saying it holds no reply — so the
 * tab's next post cannot race a slot nobody has released yet.
 */
async function expectNoReplyFor(
  request: import('@playwright/test').APIRequestContext,
  root: string,
  session: string,
): Promise<void> {
  await expect
    .poll(() => pauseStatus(request, root, session), {
      message: `the tab's reply on ${root} should be over`,
    })
    .toBe(409)
}

/**
 * Two tabs on the one folder, each answering as a different agent.
 *
 * Both tabs hold the same canonical folder, so nothing here is about *which* folder
 * a request names — that half is the two-folder case above. What the same-folder
 * cases assert is that each tab holds its own reply on that one folder: two streams
 * at once, a Pause that reaches one of them, and everything a tab shows staying its
 * own. `prepare` is for a caller that has to serve a read the launch gate wants.
 */
async function twoTabsOnOneFolder(
  context: import('@playwright/test').BrowserContext,
  request: import('@playwright/test').APIRequestContext,
  prepare?: (page: import('@playwright/test').Page) => Promise<void>,
): Promise<{
  pageA: import('@playwright/test').Page
  pageB: import('@playwright/test').Page
  agentA: string
  agentB: string
}> {
  const agents = await readAgents(request)
  expect(agents.agents.length, 'the suite offers at least two agents').toBeGreaterThanOrEqual(2)
  const pageA = await context.newPage()
  const pageB = await context.newPage()
  if (prepare) {
    await prepare(pageA)
    await prepare(pageB)
  }
  await openWorkBenchTab(pageA)
  await openWorkBenchTab(pageB)
  await setRoot(pageA, ROOT_A)
  await setRoot(pageB, ROOT_A)
  await pageA.locator(AGENT_SELECT).selectOption(agents.agents[1].id)
  await pageB.locator(AGENT_SELECT).selectOption(agents.agents[0].id)
  return { pageA, pageB, agentA: agents.agents[1].id, agentB: agents.agents[0].id }
}

test.beforeEach(() => {
  resetFolders()
})

test.afterEach(async ({ context, request }) => {
  // These tabs come from the **context**, whose pages outlive `afterEach`: close
  // them first, then delete the folders. A tab that opened the Editor owns a shell
  // born in its folder, and a folder a live process names as its cwd cannot be
  // removed — the helper waits for the server to drop the session before deleting.
  for (const root of [ROOT_A, ROOT_B]) {
    await teardownScratch(context, request, root)
  }
})

test('two tabs on one address work on two folders, each with its own agent', async ({
  context,
  request,
}) => {
  const install = await installationRoot(request)
  const agents = await readAgents(request)
  expect(agents.agents.length, 'the suite offers at least two agents').toBeGreaterThanOrEqual(2)
  const agentA = agents.agents[1]
  const agentB = agents.agents[0]
  // A's agent runs on the suite's configured model: the catalogue every tab reads
  // holds one model, and the agent's row points at it.
  const config = await (await request.get('/api/config')).json()
  expect(config.models.map((model: { id: number }) => model.id)).toContain(agentA.modelId)

  const pageA = await context.newPage()
  const pageB = await context.newPage()
  const readsA = workspaceReads(pageA)
  const readsB = workspaceReads(pageB)
  await openWorkBenchTab(pageA)
  await openWorkBenchTab(pageB)

  // The entry point: a fresh tab is on the installation folder, not on another
  // tab's. Both are on the same address, and neither URL carries a folder.
  await expect.poll(async () => foldPath(await folderText(pageA))).toBe(foldPath(install))
  await expect.poll(async () => foldPath(await folderText(pageB))).toBe(foldPath(install))
  expect(pageA.url()).toBe(pageB.url())

  await setRoot(pageA, ROOT_A)
  await setRoot(pageB, ROOT_B)

  // A's folder is A's and B's is B's: each tab's own workspace-scoped reads name
  // the folder it was pointed at, and never the other's.
  await expect.poll(async () => foldPath(await folderText(pageA))).toBe(foldPath(ROOT_A))
  await expect.poll(async () => foldPath(await folderText(pageB))).toBe(foldPath(ROOT_B))
  await expect.poll(() => readsA.some((entry) => entry.endsWith(foldPath(ROOT_A)))).toBe(true)
  await expect.poll(() => readsB.some((entry) => entry.endsWith(foldPath(ROOT_B)))).toBe(true)
  expect(
    readsA.filter((entry) => entry.endsWith(foldPath(ROOT_B))),
    "A asked about B's folder",
  ).toHaveLength(0)
  expect(
    readsB.filter((entry) => entry.endsWith(foldPath(ROOT_A))),
    "B asked about A's folder",
  ).toHaveLength(0)

  // The address bar is the same in both, whatever the folders are.
  expect(pageA.url()).toBe(pageB.url())

  // Each tab answers as its own agent; moving one moves nothing in the other.
  await pageA.locator(AGENT_SELECT).selectOption(agentA.id)
  await pageB.locator(AGENT_SELECT).selectOption(agentB.id)
  expect(await selectedAgent(pageA)).toBe(agentA.id)
  expect(await selectedAgent(pageB)).toBe(agentB.id)
  // Re-read A after B moved: B's choice reached nothing in A.
  expect(await selectedAgent(pageA)).toBe(agentA.id)

  // A reload is the same tab: it returns to its own folder and its own agent, both
  // from the tab's own storage.
  await pageA.reload()
  await pageB.reload()
  await expect.poll(async () => foldPath(await folderText(pageA))).toBe(foldPath(ROOT_A))
  await expect.poll(async () => foldPath(await folderText(pageB))).toBe(foldPath(ROOT_B))
  await expect(pageA.locator(AGENT_SELECT)).toBeVisible()
  await expect(pageB.locator(AGENT_SELECT)).toBeVisible()
  expect(await selectedAgent(pageA)).toBe(agentA.id)
  expect(await selectedAgent(pageB)).toBe(agentB.id)

  // The catalogue is the installation's: both tabs read the same list, and move
  // none of it by selecting a different agent.
  expect(await readAgents(pageA.request)).toEqual(await readAgents(pageB.request))
})

test('a new tab lands on the installation folder, and a third tab can join A', async ({
  context,
}) => {
  const pageA = await context.newPage()
  await openWorkBenchTab(pageA)
  await setRoot(pageA, ROOT_A)

  const pageC = await context.newPage()
  await openWorkBenchTab(pageC)
  // Not A's folder and not B's: the installation, because a new tab inherits nothing
  // and remembers nothing.
  const installValue = await folderText(pageC)
  expect(foldPath(installValue) === foldPath(ROOT_A), 'a new tab landed on A’s folder').toBe(false)
  expect(installValue, 'a new tab landed on no folder at all').toBeTruthy()
  expect(pageC.url()).toBe(pageA.url())

  // Pointed at A, the third tab asks about A's folder, with its own agent: it starts
  // on the list's first entry, independent of A's choice.
  const agents = await readAgents(pageC.request)
  await pageA.locator(AGENT_SELECT).selectOption(agents.agents[1].id)
  const pageAAgent = await selectedAgent(pageA)
  expect(pageAAgent).toBe(agents.agents[1].id)

  const readsC = workspaceReads(pageC)
  await setRoot(pageC, ROOT_A)
  await expect.poll(async () => foldPath(await folderText(pageC))).toBe(foldPath(ROOT_A))
  await expect
    .poll(() => readsC.filter((entry) => entry.endsWith(foldPath(ROOT_A))).length)
    .toBeGreaterThan(0)

  expect(await selectedAgent(pageC)).not.toBe(pageAAgent)
  expect(await selectedAgent(pageA)).toBe(pageAAgent)
})

test('closing a tab mid-reply stops its own turn and the other tab completes', async ({
  context,
  request,
}) => {
  const agents = await readAgents(request)
  const agent = agents.agents[0]

  const pageA = await context.newPage()
  const pageB = await context.newPage()
  const sessionA = tabSession(pageA)
  await openWorkBenchTab(pageA)
  await openWorkBenchTab(pageB)
  await setRoot(pageA, ROOT_A)
  await setRoot(pageB, ROOT_B)
  await pageA.locator(AGENT_SELECT).selectOption(agent.id)
  await pageB.locator(AGENT_SELECT).selectOption(agent.id)

  // Long enough that the stub is still talking when A closes: the suite's model
  // server streams word-sized frames, so a turn is catchable in flight. The
  // assertion is on the stream's shape (Stop means a turn is in flight, Send means
  // it is over), never on the wording of an answer.
  const prompt = 'Write roughly three hundred words about river deltas.'
  await pageA.locator(DRAFT).fill(prompt)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()

  // A's id is read here, while its tab can still be asked: it lives in the tab's
  // memory, and closing the tab takes it with the page.
  const idA = await requireSession(sessionA)

  await pageB.locator(DRAFT).fill(prompt)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  // Closing A ends the tab and its SSE stream; the server's `finally` cancels A's
  // worker. B owns a different workspace and is untouched.
  await pageA.close()

  // A's own pair holds no reply any more, while B may still be streaming.
  await expectNoReplyFor(request, ROOT_A, idA)

  // B's reply finishes normally, and it is a whole answer rather than a cut stream.
  await expect(pageB.getByTestId('composer-send')).toBeVisible({ timeout: 90_000 })
  await expect(pageB.getByTestId('composer-error')).toHaveCount(0)
  const replies = pageB.locator('[data-testid^="message-card-"]:has([data-testid="message-copy"])')
  await expect(replies).toHaveCount(1)
  await expect
    .poll(async () => (await replies.first().innerText()).trim().length)
    .toBeGreaterThan(0)
  await expect(replies).not.toContainText('Cut short by the server')
})

// -- two tabs on one folder ---------------------------------------------------
//
// The same-folder half: both tabs name ROOT_A, so both address their own reply on
// one folder. What is asserted is what they do not share — their conversation,
// their agent, their meters, and which reply a Pause reaches — and what they now
// do at the same time. Every assertion is a count or an identity, never a pixel or
// a layout.

test('two tabs on one folder stream at once, each holding only its own messages', async ({
  context,
  request,
}) => {
  const { pageA, pageB, agentA, agentB } = await twoTabsOnOneFolder(context, request)
  const promptA = 'A asks about river deltas.'
  const promptB = 'B asks about tidal flats.'

  // One folder, spelled once: both tabs show the server's canonical path, and each
  // keeps its own chosen agent and its own draft.
  await expect.poll(async () => foldPath(await folderText(pageA))).toBe(foldPath(ROOT_A))
  await expect.poll(async () => foldPath(await folderText(pageB))).toBe(foldPath(ROOT_A))
  expect(await selectedAgent(pageA)).toBe(agentA)
  expect(await selectedAgent(pageB)).toBe(agentB)

  // Both send on the same folder: two replies, in flight at the same time.
  await pageA.locator(DRAFT).fill(promptA)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()
  await pageB.locator(DRAFT).fill(promptB)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()
  // Neither was refused: both tabs own a reply on the folder at this moment.
  await expect(pageA.locator(STOP)).toBeVisible()
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)

  // Each finishes whole, on its own.
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  for (const page of [pageA, pageB]) {
    await expect(page.locator(COMPOSER_ERROR)).toHaveCount(0)
    await expect(page.locator(MESSAGE_CARD)).toHaveCount(2)
    await expect(page.locator(REPLY_CARD)).toHaveCount(1)
    await expect(page.locator(REPLY_CARD)).not.toContainText('Cut short by the server')
  }

  // Each transcript holds the question of its own tab and none of the sibling's.
  await expect(pageA.locator(USER_CARD)).toHaveCount(1)
  await expect(pageB.locator(USER_CARD)).toHaveCount(1)
  await expect(pageA.locator(USER_CARD)).toContainText(promptA)
  await expect(pageB.locator(USER_CARD)).toContainText(promptB)
  await expect(pageA.locator(USER_CARD)).not.toContainText(promptB)
  await expect(pageB.locator(USER_CARD)).not.toContainText(promptA)
  expect(await selectedAgent(pageA)).toBe(agentA)
  expect(await selectedAgent(pageB)).toBe(agentB)
})

test('a pause in one tab ends its own reply and the sibling keeps streaming', async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  // Two replies in flight, so two Pauses on screen — one per tab, each naming the
  // reply of the tab that shows it.
  await expect(pageA.locator(PAUSE)).toHaveCount(1)
  await expect(pageB.locator(PAUSE)).toHaveCount(1)

  // Tab 1's Pause ends tab 1's reply: Stop gives way to Send, and nothing is
  // reported as a failure.
  await pageA.locator(PAUSE).click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(STOP)).toHaveCount(0)
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)

  // Tab 2's reply was not the one paused: it still streams, and still offers its
  // own Pause for it. That is the addressing rule, read on the one control whose
  // whole job is to name a reply.
  await expect(pageB.locator(PAUSE)).toHaveCount(1)
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)

  // …and the reverse direction: tab 2's own Pause ends tab 2's reply only.
  await pageB.locator(PAUSE).click()
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(STOP)).toHaveCount(0)
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  // Tab 1 kept the fragment its own Pause left, and tab 2 never added one to it.
  await expect(pageA.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
})

test('a save from either tab lands while the folder streams', async ({ context, request }) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  // The fixtures the spec owns: one file per direction, in the folder both tabs are
  // on, written from outside the app.
  const first = path.join(ROOT_A, 'first.txt')
  const second = path.join(ROOT_A, 'second.txt')
  fs.writeFileSync(first, 'seeded', 'utf8')
  fs.writeFileSync(second, 'seeded', 'utf8')

  // Direction one: tab 2 holds the buffer, tab 1 holds the reply.
  await openEditor(pageB, ROOT_A)
  await openFile(pageB, 'first.txt')
  await typeAtEnd(pageB, ' typed')
  await expect(pageB.locator(TAB_DIRTY)).toHaveCount(1)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()

  // A reply streaming is not a write lock: the save lands, and the buffer goes clean.
  await expect(pageB.locator(SAVE_BUTTON)).toBeEnabled()
  await pageB.locator(SAVE_BUTTON).click()
  await expect(pageB.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(pageB.locator(NOTICE_ERROR)).toHaveCount(0)
  expect(fs.readFileSync(first, 'utf8')).toContain('typed')

  // Tab 1's reply is untouched and finishes on its own.
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)

  // Direction two: the roles swapped. Tab 1 opens the other file, and tab 2 — back
  // on the WorkBench, where its composer is — holds the reply.
  await pageB.getByTestId('tab-workbench').click()
  await expect(pageB.locator(DRAFT)).toBeVisible()
  await openEditor(pageA, ROOT_A)
  await openFile(pageA, 'second.txt')
  await typeAtEnd(pageA, ' typed')
  await expect(pageA.locator(TAB_DIRTY)).toHaveCount(1)

  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  await expect(pageA.locator(SAVE_BUTTON)).toBeEnabled()
  await pageA.locator(SAVE_BUTTON).click()
  await expect(pageA.locator(TAB_DIRTY)).toHaveCount(0)
  await expect(pageA.locator(NOTICE_ERROR)).toHaveCount(0)
  expect(fs.readFileSync(second, 'utf8')).toContain('typed')

  // The reply that was streaming, from the tab that was not saving, ends whole.
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageB.locator(REPLY_CARD)).not.toContainText('Cut short by the server')
})

/**
 * Declare the two connectors a lot's instruction depends on as active for this
 * conversation.
 *
 * The suite's server runs with its connectors disabled, so its own MCP read holds
 * no row and Launch would refuse before claiming anything. Re-serving that one read
 * is the launch gate's own input, not a bypass: the gate is not what this case is
 * about.
 */
async function declareLotConnectors(page: import('@playwright/test').Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/mcp',
    async (route) => {
      const body = await (await route.fetch()).json()
      const row = (id: string) => ({
        id,
        label: id,
        active: true,
        status: 'running',
        appOwned: true,
      })
      body.connectors = [row('fedit'), row('planner')]
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    },
  )
}

/** The documentation id the seeded lot answers under. */
const LOT_ID = 1

/**
 * Seed the lot where the app itself reads it: one `taskified` documentation
 * holding one `ready` task, answered on the dialog's two reads.
 *
 * A lot is rows in the server's own store and **no route writes planning data** —
 * that is the feature's rule, not a gap — so the two reads are the seam a lot
 * reaches the WorkBench through, and serving them is how a browser-only spec seeds
 * one. The run's own two writes are served the same way: the real store holds no
 * documentation for a lot this spec seeded on the wire, so those routes would
 * refuse a lot that is on screen. Everything else the launch does runs against the
 * real API: the claim on the workspace, the turn, and the refusal a second tab
 * gets. The lot is not what this case asserts; the claim is.
 */
async function serveLot(page: import('@playwright/test').Page): Promise<void> {
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  await page.route(
    (url) => url.pathname === '/api/batch/documentations',
    async (route) => {
      // The agent a lot runs in is the server's to name, so the spec carries the
      // real route's own answer through rather than spelling an id of its own.
      const real = (await (await route.fetch()).json()) as { runnerAgent?: unknown }
      await route.fulfill(
        json({
          workspace: ROOT_A,
          documentations: [{ id: LOT_ID, title: 'A seeded lot', taskCount: 1 }],
          requiredConnectors: [
            { id: 'fedit', what: "read and edit the project's files" },
            { id: 'planner', what: 'read the lot and mark a task done' },
          ],
          runnerAgent: real.runnerAgent,
        }),
      )
    },
  )
  for (const write of ['/api/batch/lot/open', '/api/batch/lot/close']) {
    await page.route(
      (url) => url.pathname === write,
      (route) =>
        route.fulfill(
          json({
            workspace: ROOT_A,
            documentation: LOT_ID,
            status: write.endsWith('/open') ? 'in_progress' : 'done',
          }),
        ),
    )
  }
  await page.route(
    (url) => url.pathname === '/api/batch/tasks',
    (route) =>
      route.fulfill(
        json({
          workspace: ROOT_A,
          id: LOT_ID,
          title: 'A seeded lot',
          status: 'taskified',
          bigPicture: {
            id: LOT_ID + 1,
            title: 'The map',
            state: 'ready',
            content: '# The map\n',
          },
          tasks: [
            {
              id: LOT_ID + 2,
              position: 1,
              title: 'A task',
              // Never marked `done`: the lot's retry ladder is what the Stop at
              // the end of the case cuts short.
              state: 'ready',
              content: '# A task\n\nWrite the file the instruction names.\n',
            },
          ],
          taskCount: 1,
        }),
      ),
  )
}

/**
 * Pick the seeded lot in an open dialog and wait for Launch to become live: the
 * option and the count both come from the read, so both are awaited.
 */
async function chooseLot(page: import('@playwright/test').Page): Promise<void> {
  const lot = page.getByLabel('Task lot')
  await expect(lot.locator(`option[value="${LOT_ID}"]`)).toHaveCount(1)
  await lot.selectOption(String(LOT_ID))
  await expect(page.getByTestId('batch-launch')).toBeEnabled()
}

test('a lot in one tab runs while the sibling talks, and a second launch is refused', async ({
  context,
  request,
}) => {
  // The lot both tabs can launch: one `taskified` documentation with one `ready`
  // task, served on the dialog's two reads. Its task is never marked `done`, so the
  // lot's own retry schedule is what the Stop at the end cuts short.
  const prepare = async (page: import('@playwright/test').Page) => {
    await declareLotConnectors(page)
    await serveLot(page)
  }
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request, prepare)

  // Tab A launches the lot on the folder both tabs are on.
  await pageA.getByTestId('composer-batch').click()
  await expect(pageA.getByTestId('batch-dialog')).toBeVisible()
  await chooseLot(pageA)
  await pageA.getByTestId('batch-launch').click()

  // The lot owns tab A from here: its meter is on screen and Stop is live.
  await expect(pageA.getByTestId('batch-progress')).toBeVisible()
  await expect(pageA.locator(STOP)).toBeVisible()
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)

  // Tab B holds an ordinary conversation on that same folder, and it progresses:
  // a lot's slot is the folder's, a reply's is the tab's, and the two never collide.
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageB.locator(REPLY_CARD)).not.toContainText('Cut short by the server')

  // Tab A's lot is still the folder's one lot, still on screen.
  await expect(pageA.getByTestId('batch-progress')).toBeVisible()

  // A second launch on that folder is refused, in one sentence naming the folder —
  // whichever tab asks. Tab B asks through the dialog it owns, and the answer is the
  // folder's claim, not a reply's.
  await pageB.getByTestId('composer-batch').click()
  await expect(pageB.getByTestId('batch-dialog')).toBeVisible()
  await chooseLot(pageB)
  await pageB.getByTestId('batch-launch').click()
  // The server names the folder in its own spelling, which on Windows carries
  // backslashes, so the sentence is folded too — a path comparison folds both
  // sides, as every one in this suite does.
  const refusal = pageB.getByTestId('batch-error')
  await expect(refusal).toBeVisible()
  await expect
    .poll(async () => foldPath((await refusal.innerText()).trim()))
    .toContain(foldPath(ROOT_A))
  // …and no lot started in this tab.
  await expect(pageB.getByTestId('batch-progress')).toHaveCount(0)
  await pageB.getByTestId('batch-cancel').click()

  // The claim is the folder's, whatever asks: the route a launch calls answers the
  // same way to a request of the spec's own.
  const claimed = await request.post('/api/batch/lot/claim', {
    params: { workspace: ROOT_A },
  })
  expect(claimed.status()).toBe(409)
  // The body is JSON, so its own separators are escaped: the folder is read from
  // the detail, then folded, so the comparison survives both spellings.
  const detail = String(((await claimed.json()) as { detail?: unknown }).detail ?? '')
  expect(foldPath(detail)).toContain(foldPath(ROOT_A))

  // Stop ends tab A's lot, so nothing is left running behind the teardown.
  await pageA.locator(STOP).click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
})

test('a restart and a reload in one tab reach no other tab', async ({ context, request }) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)
  const sessionA = tabSession(pageA)

  // Tab 1's own finished conversation, so Restart has one to wipe.
  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(2)

  // Tab 2's own conversation, still streaming while tab 1 restarts.
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  await pageA.locator(RESTART).click()
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(0)
  // Its own meters went back to blank with the conversation they measured.
  await expect(pageA.getByTestId('session-clock')).toHaveText('00:00:00')

  // Tab 2's stream is still its own: it completes with one whole reply, and its
  // clock still counts the session tab 1 just discarded.
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageB.locator(REPLY_CARD)).not.toContainText('Cut short by the server')
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageB.getByTestId('session-clock')).not.toHaveText('00:00:00')

  // Tab 1's id, read while its tab is still on the page that minted it: a reload
  // mints a fresh one, and the old pair is what going away retires.
  const idA = await requireSession(sessionA)

  // The same statement for a reload: tab 1 comes back empty, tab 2 keeps its thread.
  await pageA.reload()
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(0)
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
  // The reload retired **tab 1's** old pair — it holds no reply any more — and that
  // is the only slot it touched.
  await expectNoReplyFor(request, ROOT_A, idA)
})

test('a reload mid-stream reaches no other tab, whose reply completes whole', async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)
  const sessionA = tabSession(pageA)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()
  const idA = await requireSession(sessionA)
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  // Reloading A abandons its own reply: the stream is cancelled with the page, and
  // the pair it held is retired. B's slot is a different pair and is untouched.
  await pageA.reload()
  await expectNoReplyFor(request, ROOT_A, idA)

  // B's reply completes whole, with the transcript it built.
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageB.locator(REPLY_CARD)).not.toContainText('Cut short by the server')

  // A came back empty — and with a **fresh** id, so its next turn is addressed
  // like any other: a reply of its own starts and ends on the same folder.
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(0)
  await expect(pageA.locator(DRAFT)).toBeVisible()
  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageA.locator(REPLY_CARD)).toHaveCount(1)
})

test('a third tab moves freely while two others stream on one folder', async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  // Tab 1's own folder is locked while **its** reply streams — the lock is the
  // precondition the next step reads, so it is asserted rather than assumed.
  await expect(pageA.locator(LOCATION_SET)).toBeDisabled()

  // A third tab joins on the installation folder and is free to move: the lock is
  // this tab's own work, so two siblings streaming elsewhere freeze nothing here.
  const pageC = await context.newPage()
  await openWorkBenchTab(pageC)
  await setRoot(pageC, ROOT_B)
  await expect.poll(async () => foldPath(await folderText(pageC))).toBe(foldPath(ROOT_B))

  // …and it is live there: its own turn runs while the other two still stream.
  await pageC.locator(DRAFT).fill(PROMPT)
  await pageC.getByTestId('composer-send').click()
  await expect(pageC.locator(STOP)).toBeVisible()
  await expect(pageC.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageC.locator(COMPOSER_ERROR)).toHaveCount(0)

  // The two on ROOT_A finish whole, each on its own.
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  for (const page of [pageA, pageB]) {
    await expect(page.locator(COMPOSER_ERROR)).toHaveCount(0)
    await expect(page.locator(REPLY_CARD)).toHaveCount(1)
    await expect(page.locator(REPLY_CARD)).not.toContainText('Cut short by the server')
  }
  await pageC.close()
})
