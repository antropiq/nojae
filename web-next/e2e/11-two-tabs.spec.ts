import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  AGENT_SELECT,
  DRAFT,
  LOCATION_FIELD,
  STOP,
  foldPath,
  installationRoot,
  selectedAgent,
  setRoot,
} from './support/workbench'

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

test.beforeEach(() => {
  resetFolders()
})

test.afterEach(async ({ context }) => {
  // These tabs come from the **context**, whose pages outlive `afterEach`: close
  // them first, then delete the folders.
  for (const page of context.pages()) {
    await page.close()
  }
  for (const root of [ROOT_A, ROOT_B]) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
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
