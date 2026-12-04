import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  COMPOSER_ERROR,
  DRAFT,
  LOCATION_FIELD,
  MESSAGE_CARD,
  PAUSE,
  REPLY_CARD,
  RESTART,
  SEND,
  STOP,
  foldPath,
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
//   * **two tabs on one folder** share that folder and nothing else: their own
//     conversation, agent, draft and meters; a Pause in the tab that owns the reply
//     ending that reply, the sibling having none to reach; a save from the sibling
//     refused with a sentence naming the folder, and the file unchanged on disk; a
//     second reply on the folder refused, the first one completing untouched; and a
//     restart or a reload in one tab reaching no other.
//
// One folder with two *streaming* replies is not among the automated cases — see the
// two human-only items below.
//
// **Human-only, carried into the final smoke checklist** — both need a real model
// whose answers can be read and compared, which is exactly what a real-server spec
// may not assert on (the suite's endpoint samples):
//   1. Two replies stream at once, each on its own tab's agent and therefore its own
//      model/endpoint, and each tool answer names the folder of the tab that asked.
//      The proof is the tool payloads, not the prose, and a real model is required
//      to produce them.
//   2. Pause in tab A stops A's reply only, leaving B's stream running. Timing a
//      pause against a live stream without asserting on the model's wording is the
//      human half.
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

/**
 * Wait until the folder has no reply streaming any more.
 *
 * The Send control coming back says this tab's stream ended; the folder's slot is
 * retired by the server's own cleanup, a hair later. Asking the pause route is
 * asking that same slot, and a 409 is the folder saying it holds no reply — so the
 * next turn's own post cannot race a slot nobody has released yet.
 */
async function expectNoReplyOn(
  request: import('@playwright/test').APIRequestContext,
  root: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await request.post('/api/chat/pause', { params: { workspace: root } })
        return res.status()
      },
      { message: `${root} should hold no reply any more` },
    )
    .toBe(409)
}

/**
 * Two tabs on the one folder, each answering as a different agent.
 *
 * Both tabs hold the same canonical folder, so nothing here is about *which* folder
 * a request names — that half is the two-folder case above. What the same-folder
 * cases assert is what the two tabs do **not** share: their conversation, their
 * agent, their draft, their meters, and the right to the folder's reply slot.
 */
async function twoTabsOnOneFolder(
  context: import('@playwright/test').BrowserContext,
  request: import('@playwright/test').APIRequestContext,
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
  await expect(pageA.locator(LOCATION_FIELD)).toHaveValue(install)
  await expect(pageB.locator(LOCATION_FIELD)).toHaveValue(install)
  expect(pageA.url()).toBe(pageB.url())

  await setRoot(pageA, ROOT_A)
  await setRoot(pageB, ROOT_B)

  // A's folder is A's and B's is B's: each tab's own workspace-scoped reads name
  // the folder it was pointed at, and never the other's.
  await expect(pageA.locator(LOCATION_FIELD)).toHaveValue(ROOT_A)
  await expect(pageB.locator(LOCATION_FIELD)).toHaveValue(ROOT_B)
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
  await expect(pageA.locator(LOCATION_FIELD)).toHaveValue(ROOT_A)
  await expect(pageB.locator(LOCATION_FIELD)).toHaveValue(ROOT_B)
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
  const install = pageC.locator(LOCATION_FIELD)
  await expect(install).not.toHaveValue(ROOT_A)
  const installValue = await install.inputValue()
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
  await expect(pageC.locator(LOCATION_FIELD)).toHaveValue(ROOT_A)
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

  await pageB.locator(DRAFT).fill(prompt)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(STOP)).toBeVisible()

  // Closing A ends the tab and its SSE stream; the server's `finally` cancels A's
  // worker. B owns a different workspace and is untouched.
  await pageA.close()

  // A has no reply streaming any more. Pause asks the workspace's own slot, so a
  // 409 here is the server saying so while B may still be streaming.
  await expect
    .poll(
      async () => {
        const res = await request.post('/api/chat/pause', { params: { workspace: ROOT_A } })
        return res.status()
      },
      { message: "A's turn should be over once its tab is closed" },
    )
    .toBe(409)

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
// The same-folder half: both tabs name ROOT_A, so what is asserted is what they do
// not share. Every assertion is a count or an identity — a transcript, a chosen
// agent, a draft, a meter reading — never a pixel or a layout.

test('two tabs on one folder keep their own conversation, agent, draft and meters', async ({
  context,
  request,
}) => {
  const { pageA, pageB, agentA, agentB } = await twoTabsOnOneFolder(context, request)

  // One folder, spelled once: both tabs show the server's canonical path.
  await expect(pageA.locator(LOCATION_FIELD)).toHaveValue(ROOT_A)
  await expect(pageB.locator(LOCATION_FIELD)).toHaveValue(ROOT_A)

  // Each tab holds its own chosen agent and its own draft.
  expect(await selectedAgent(pageA)).toBe(agentA)
  expect(await selectedAgent(pageB)).toBe(agentB)
  await pageA.locator(DRAFT).fill('A: one')
  await pageB.locator(DRAFT).fill('B: two')
  await expect(pageA.locator(DRAFT)).toHaveValue('A: one')
  await expect(pageB.locator(DRAFT)).toHaveValue('B: two')

  // Tab 2's meters are its own: no turn has run in it, so they read blank.
  await expect(pageB.getByTestId('session-clock')).toHaveText('00:00:00')
  await expect(pageB.getByTestId('session-context')).toHaveText('— ctx')

  // A reply in tab 1: it streams and then ends, and tab 2 sees none of it.
  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageA.locator(REPLY_CARD)).toHaveCount(1)

  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(0)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(0)
  await expect(pageB.locator(DRAFT)).toHaveValue('B: two')
  expect(await selectedAgent(pageB)).toBe(agentB)
  await expect(pageB.getByTestId('session-clock')).toHaveText('00:00:00')
  await expect(pageB.getByTestId('session-context')).toHaveText('— ctx')

  // …and the other direction: tab 2's own turn leaves tab 1 exactly as it was.
  await expectNoReplyOn(request, ROOT_A)
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  await expect(pageB.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)

  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageA.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)
  expect(await selectedAgent(pageA)).toBe(agentA)
})

test("pause in a tab ends that tab's own reply and the sibling has nothing to pause", async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()

  // Tab 2 has no reply on that folder, so it offers no Pause to reach one with.
  await expect(pageB.locator(PAUSE)).toHaveCount(0)

  // Tab 1's Pause ends tab 1's reply: the stream stops, Stop gives way to Send,
  // and nothing was reported as a failure.
  await pageA.locator(PAUSE).click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(STOP)).toHaveCount(0)
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)

  // Tab 2 is still on its own conversation: nothing was paused, nothing was added.
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(0)
  await expect(pageB.locator(PAUSE)).toHaveCount(0)
  await expect(pageB.locator(COMPOSER_ERROR)).toHaveCount(0)
})

test('a save from the sibling tab is refused in words naming the folder, and the file is unchanged', async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  // The fixture the spec owns: one file in the folder both tabs are on.
  const target = path.join(ROOT_A, 'note.txt')
  fs.writeFileSync(target, 'seeded', 'utf8')

  // Tab 2 opens that file through the app's own Editor and types into it.
  await openEditor(pageB, ROOT_A)
  await openFile(pageB, 'note.txt')
  await typeAtEnd(pageB, ' typed')
  await expect(pageB.locator(TAB_DIRTY)).toHaveCount(1)

  // Tab 1 owns the folder's reply while tab 2 asks to write.
  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()

  await expect(pageB.locator(SAVE_BUTTON)).toBeEnabled()
  await pageB.locator(SAVE_BUTTON).click()

  // The refusal is about the **folder**, and it names it — the fact that says the
  // write was refused for the folder's state, not for anything about this tab.
  const refusal = pageB.locator(NOTICE_ERROR).first()
  await expect(refusal).toBeVisible()
  await expect(refusal).toContainText(foldPath(ROOT_A))

  // The buffer keeps its edits and the disk never moved.
  await expect(pageB.locator(TAB_DIRTY)).toHaveCount(1)
  expect(fs.readFileSync(target, 'utf8')).toBe('seeded')

  // Tab 1's reply is untouched and finishes on its own.
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)
})

test('a second reply on the folder is refused, and the first one completes untouched', async ({
  context,
  request,
}) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(STOP)).toBeVisible()

  // Tab 2 sends on the same folder: refused, in one sentence naming the folder.
  await pageB.locator(DRAFT).fill(PROMPT)
  await pageB.getByTestId('composer-send').click()
  const refusal = pageB.locator(COMPOSER_ERROR)
  await expect(refusal).toBeVisible()
  await expect(refusal).toContainText(foldPath(ROOT_A))
  // The turn was refused, so it left no reply behind — only the user's own card.
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(0)
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(1)
  await expect(pageB.locator(SEND)).toBeVisible()

  // Tab 1 kept its own controls and its stream, which completes whole.
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(COMPOSER_ERROR)).toHaveCount(0)
  await expect(pageA.locator(REPLY_CARD)).toHaveCount(1)
  await expect(pageA.locator(REPLY_CARD)).not.toContainText('Cut short by the server')
})

test('a restart and a reload in one tab reach no other tab', async ({ context, request }) => {
  const { pageA, pageB } = await twoTabsOnOneFolder(context, request)

  // Tab 1's own finished conversation, so Restart has one to wipe.
  await pageA.locator(DRAFT).fill(PROMPT)
  await pageA.getByTestId('composer-send').click()
  await expect(pageA.locator(SEND)).toBeVisible({ timeout: 90_000 })
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(2)

  // Tab 2's own conversation, still streaming while tab 1 restarts.
  await expectNoReplyOn(request, ROOT_A)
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

  // The same statement for a reload: tab 1 comes back empty, tab 2 keeps its thread.
  await pageA.reload()
  await expect(pageA.locator(MESSAGE_CARD)).toHaveCount(0)
  await expect(pageB.locator(MESSAGE_CARD)).toHaveCount(2)
  await expect(pageB.locator(REPLY_CARD)).toHaveCount(1)
})
