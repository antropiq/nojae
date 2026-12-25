import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

import {
  AGENT_SELECT,
  AGENT_WARNING,
  DRAFT,
  MCP_PANEL,
  MCP_ROW,
  MCP_SWITCH,
  SEND,
  openWorkBench,
} from './support/workbench'

// The agents, in a real browser: the composer's dropdown, the pencil, the model
// gate, and the Agents card that edits the rows the dropdown offers.
//
// The composer's dropdown, the tool panels' gray-out and the Agents card all read
// **one** payload, `GET /api/agents`, because the agents are rows of the
// installation's store rather than a file in a workspace. So this spec reads that
// route instead of the store's bytes: a spec that opened the database would be a
// second authority on it. Nothing here names the app-owned agent either — it is
// found by its `readonly` flag, the only way the client is allowed to recognise it.
//
// What the spec measures:
//
//  1. the dropdown offers exactly the store's rows, the app-owned one included, and
//     an agent with a hub switched off turns that panel inert;
//  2. the pencil opens the card, whose list is the store's rows in the store's
//     order and whose toolbar is the only place its verbs live;
//  3. **the model gate**: an agent with no model warns beside the pencil and
//     cannot be sent to — the warning, the pencil and the Send button are one row
//     of the composer, and the warning's sentence is the Send button's reason;
//  4. `Add agent` enters creation mode and writes nothing; a **completed** form
//     writes itself once it stops changing (there is no `Save` verb) and the card
//     **stays open on the new row**; a later edit writes itself too, and
//     `Delete agent` + `Confirm delete` removes it again;
//  5. a `readonly` agent shows its fields disabled with a live model dropdown, and
//     refuses every other write **directly against its route**.
//
// The card's controls are reached by their **accessible names** (`Add agent`,
// `Delete agent`, `Cancel delete`, `Confirm delete`, `Close`): that vocabulary is
// what the rule surface guarantees, and an inert slot is queried by a fragment of
// its **reason**, because the reason *is* its accessible name — so a disabled slot
// is never matched by its live name. Everything else is a testid or a role, and no
// selector in this file is a Material class.
//
// The suite's temporary store starts from the built-ins with the fixture's model
// assigned to every agent, so nothing here needs a model of its own and no LLM call
// is made. A created agent is deleted again — the store is shared by the whole
// suite, and the spec must not leave rows behind.
//
// Two assertions exist because auto-save makes them easy to regress: an
// **incomplete** form is never posted just to be answered with a 422 — its sentence
// stays in the card's one line and the card stays open; and clicking `Add agent`
// then a row discards the creation without a prompt, with **no row ever added**.
//
// What the old file carried and this one does not, and why (MIGRATION-PLAN §7):
// the case that measured the toolbar's glyph buttons as 36 px circles existed
// because Pico's `[role="group"] button { width: auto }` outranked the app's own
// icon-button width and drew an ellipse. There is no Pico in this tree and MUI's
// `IconButton` is square by construction, so the mechanism the case described is
// gone. The claim that survives — the toolbar holds exactly its two verbs, and
// four while a delete is pending — is asserted by role count below, which is what
// a reader can act on. The composer-row case keeps the **order** of the row (the
// dropdown and the pencil left of the bullets, the bullets between the two groups)
// and drops the height equality, which was a Pico `input-group` artifact.

// The label the create/edit test uses. `E2e ` is the prefix the teardown sweeps, so
// a spec that fails between its own write and its own delete still leaves the
// install's agent list as it found it.
const NEW_LABEL = 'E2e Reviewer'
const EDITED_LABEL = 'E2e Reviewer Edited'
const NEW_PERSONA = 'You are an end-to-end reviewer.\nCheck the diff before it lands.'

// Longer than the card's auto-save pause (`AUTOSAVE_DELAY_MS` in
// `shared/domain/agent-rules.ts`, 600 ms) plus a beat for the request to be
// issued: past it, a form that was owed a write has made it.
const DEBOUNCE_WINDOW_MS = 1200

/** One agent row, as the route answers it. Read, never re-typed by this spec. */
interface AgentRow {
  id: string
  label: string
  modelId: number | null
  modelName?: string | null
  mcpEnable?: boolean
  lspEnable?: boolean
  readonly?: boolean
  deletable?: boolean
  systemMessage?: string
}

interface AgentsAnswer {
  agents: AgentRow[]
  caps: {
    idPattern?: string
    maxPersonaBytes?: number
    maxLabelChars?: number
    minToolIteration?: number
  }
  findings?: { message: string }[]
}

async function readAgents(request: APIRequestContext): Promise<AgentsAnswer> {
  const res = await request.get('/api/agents')
  expect(res.ok(), `GET /api/agents failed: ${await res.text()}`).toBe(true)
  return (await res.json()) as AgentsAnswer
}

/** The model every created agent is pointed at: the one the suite's fixture
 * materialised into the temporary store. Read, never spelled. */
async function firstModel(request: APIRequestContext): Promise<{ id: number }> {
  const res = await request.get('/api/servers')
  expect(res.ok(), `GET /api/servers failed: ${await res.text()}`).toBe(true)
  const body = (await res.json()) as { servers: { models: { id: number }[] }[] }
  const model = body.servers.flatMap((server) => server.models)[0]
  expect(model, 'the suite fixture has a model').toBeTruthy()
  return model as { id: number }
}

/**
 * The card, by its **accessible name** — because the name is the thing under test:
 * it reads `Agents` in every state (nothing selected, creation mode, a delete
 * awaiting its answer), so a renamed heading fails here rather than silently
 * narrowing every query below. `getByRole('dialog')` is also the only element in
 * the card that carries that role: the testid `agents-dialog` sits on MUI's
 * `role="presentation"` wrapper, which no name query reaches, so the wrapper is
 * asserted separately, once, in `openModesDialog`.
 */
function card(page: Page) {
  return page.getByRole('dialog', { name: 'Agents', exact: true })
}

/** A toolbar or footer slot, by the name that is also its tooltip. Each of these
 * names is unique inside the card — which is what the rule surface guarantees — so
 * this is how every **live** slot is reached. */
function slot(page: Page, name: string) {
  return card(page).getByRole('button', { name, exact: true })
}

/** An **inert** slot: its accessible name is the reason, so the live name matches
 * nothing there and the reason's fragment is the query. */
function inertSlot(page: Page, reason: string) {
  return card(page).getByRole('button', { name: reason })
}

/** The agent list — the nav, not the toolbar above it. The app's own tab strip
 * renders buttons too, so every query is scoped to the card and to that nav. */
function modeTabs(page: Page) {
  return card(page).getByTestId('agents-nav').getByRole('button')
}

/** One row, by the label it is captioned with (a row's caption **is** its Label
 * field, so this is also how "the tab follows the label live" is read). */
function modeTab(page: Page, label: string) {
  return card(page).getByTestId('agents-nav').getByRole('button', { name: label, exact: true })
}

/** The row the card acts on. The selected mark is the row's own `aria-current`,
 * which is also what a reader hears — a **state** query rather than a class. */
function selectedTab(page: Page) {
  return card(page).getByTestId('agents-nav').locator('[aria-current="true"]')
}

/** The **shown** section of the form column. Every agent's form stays in the DOM
 * and is hidden with `display`, so "the form the user is looking at" is the one
 * the card marks as shown — and while a new agent is being typed it is the
 * **creation** section, which marks no row. */
function visibleSection(page: Page) {
  return card(page).locator('[data-testid="agents-section"][data-shown="true"]')
}

/** **The card's one message line**: the only place it says anything. */
function messageLine(page: Page) {
  return card(page).getByTestId('agents-message')
}

/** A POST to one of the card's three routes. */
function isAgentWrite(url: string, method: string): boolean {
  const path = new URL(url).pathname
  return method === 'POST' && path.startsWith('/api/agents/')
}

/**
 * Every POST the card makes, recorded so "writes nothing" is asserted rather than
 * inferred from the store happening to look unchanged. The record is a **window**:
 * `expectNone` closes it, and a step that *does* expect a write calls
 * `checkpoint()` after awaiting it — so a create that was supposed to happen
 * cannot make a later "wrote nothing" lie.
 *
 * `expect.poll` is no use for a negative here: it passes on its first look at an
 * empty window, so the write that arrives a beat later — exactly what these
 * assertions exist to catch — would slip through. So the wait is **for the
 * response that must not come**, bounded by the debounce window: it waits on app
 * state (a request either is issued or is not) rather than sleeping and hoping.
 */
function trackWrites(page: Page): {
  checkpoint: () => void
  expectNone: (why: string) => Promise<void>
} {
  const paths: string[] = []
  page.on('request', (req) => {
    if (isAgentWrite(req.url(), req.method())) paths.push(new URL(req.url()).pathname)
  })
  return {
    checkpoint: () => {
      paths.length = 0
    },
    async expectNone(why: string) {
      const late = await page
        .waitForResponse((res) => isAgentWrite(res.url(), res.request().method()), {
          timeout: DEBOUNCE_WINDOW_MS,
        })
        .catch(() => null)
      expect(late, `${why} (${paths.join(', ')})`).toBeNull()
      paths.length = 0
    },
  }
}

/** The response a click on a toolbar verb must produce, awaited around the click. */
function agentRoute(page: Page, name: string) {
  return page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/agents/${name}`,
  )
}

// Opening the card is itself the read: it fetches `GET /api/agents` on mount, so
// the response is the moment its draft is on screen. The pencil is the only way in.
async function openModesDialog(page: Page): Promise<void> {
  const read = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/agents',
  )
  await page.getByTestId('composer-agent-edit').click()
  await read
  await expect(card(page)).toBeVisible()
  // The card's own testid, checked once here rather than by every query: the
  // dialog's root is the contract, and the name is carried by `card()` itself.
  await expect(page.getByTestId('agents-dialog')).toBeVisible()
}

/** Leaving the card, which has **one** way out: `Close`. It asks nothing, because
 * auto-save has written what stopped changing and the close itself flushes what is
 * still inside the debounce window — so leaving loses nothing. */
async function closeModesDialog(page: Page): Promise<void> {
  await slot(page, 'Close').click()
  await expect(card(page)).toHaveCount(0)
}

// The rows this spec created are swept through the route, so a failure between a
// create and its delete cannot pollute a later spec — or a later run.
test.afterEach(async ({ request }) => {
  const res = await request.get('/api/agents')
  if (!res.ok()) return
  const body = (await res.json()) as { agents?: AgentRow[] }
  for (const agent of body.agents ?? []) {
    if (agent.deletable && String(agent.label ?? '').startsWith('E2e ')) {
      await request.post('/api/agents/delete', { data: { id: agent.id } })
    }
  }
})

test.describe('Agent mode dropdown: the composer, the gate, the hint', () => {
  test('the store is offered, the app-owned agent included, and a mode with MCP off gates the panel', async ({
    page,
  }) => {
    const payload = await readAgents(page.request)
    expect(payload.agents.length, 'the seeded store offers agents').toBeGreaterThan(1)
    // The app's own rows are the `readonly` ones and sort last — the Task runner
    // and the app-owned agent — and `readonly` is the flag the client must read
    // instead of naming an id.
    expect(payload.agents.at(-1)?.readonly, 'the last agent is the app-owned one').toBe(true)
    expect(payload.agents.filter((agent) => agent.readonly)).toHaveLength(2)
    // A mode that switches MCP off, and one that leaves it on: the pair the gate
    // is about. These hold of the seeded store, which is why they are assertions
    // rather than assumptions about someone's rows.
    const gated = payload.agents.find((agent) => agent.mcpEnable === false)
    const open = payload.agents.find((agent) => agent.mcpEnable === true)
    expect(gated, 'a seeded agent switches MCP off').toBeTruthy()
    expect(open, 'a seeded agent leaves MCP on').toBeTruthy()

    // The panel only exists when Settings declares connectors; without them there
    // is nothing to gate, and the spec says so instead of passing empty. The hub
    // is a read of **one** folder: the installation, which is where a fresh tab
    // lands and therefore the folder every request here names.
    const installation = (await (await page.request.get('/api/workspace')).json())
      .workspace as string
    const mcpRes = await page.request.get('/api/mcp', { params: { workspace: installation } })
    const mcpBody = (await mcpRes.json()) as { connectors: { active: boolean }[] }
    const mcpConnectors = mcpBody.connectors.filter((connector) => connector.active)

    await openWorkBench(page)

    const select = page.locator(AGENT_SELECT)
    await expect(select, 'the composer offers the agent dropdown').toBeVisible()
    // Exactly the store's rows, in the store's order, the app-owned one last.
    await expect(select.getByRole('option')).toHaveText(payload.agents.map((agent) => agent.label))

    // The select's title says what the selected agent runs as and on: the agent
    // with the server its model sits on, the model itself, and the two hubs. Every
    // part is derived from the store's rows and `/api/config`, so it follows
    // whatever the seeded install holds.
    const configRes = await page.request.get('/api/config')
    expect(configRes.ok(), `GET /api/config failed: ${await configRes.text()}`).toBe(true)
    const config = (await configRes.json()) as {
      models: { id: number; name: string; serverName: string }[]
    }
    const titleFor = (agent: AgentRow): string => {
      const entry = config.models.find((model) => model.id === agent.modelId)
      const modelName = String(entry?.name ?? agent.modelName ?? '').trim()
      const serverName = String(entry?.serverName ?? '').trim()
      const lines = [serverName ? `${agent.label}: ${serverName}` : agent.label]
      if (modelName) lines.push(`model: ${modelName}`)
      // The hub flags are `!== false` on the client (an absent flag is On), so the
      // derivation mirrors that rather than reading the flag as a boolean.
      lines.push(
        `MCP: ${agent.mcpEnable !== false ? 'On' : 'Off'}, ` +
          `LSP: ${agent.lspEnable !== false ? 'On' : 'Off'}`,
      )
      return lines.join('\n')
    }

    await select.selectOption(gated!.id)
    await expect(select).toHaveValue(gated!.id)
    // A **retrying** assertion, not a one-shot read: the title's server name is the
    // composer's computed over the `/api/config` catalogue, so the line is only
    // complete once that read has landed — a fixed-time `getAttribute` would race
    // it.
    await expect(select).toHaveAttribute('title', titleFor(gated!))

    if (mcpConnectors.length) {
      await expect(page.locator(MCP_PANEL)).toBeVisible()
      await expect(page.locator(MCP_SWITCH)).toHaveCount(mcpConnectors.length)
      // Disabled, never hidden: the toggles stay real (Settings owns them), and the
      // row's tooltip says which agent took the hub away.
      const row = page.locator(MCP_ROW).first()
      expect((await row.getAttribute('title')) ?? '').toContain(gated!.label)
      await expect(page.locator(`${MCP_SWITCH}:disabled`)).toHaveCount(mcpConnectors.length)
    }

    await select.selectOption(open!.id)
    await expect(select).toHaveValue(open!.id)
    await expect(select).toHaveAttribute('title', titleFor(open!))
    if (mcpConnectors.length) {
      await expect(page.locator(MCP_SWITCH).first()).toBeEnabled()
    }
  })

  // The composer's action row is two groups with the bullets between them. The
  // dropdown and the pencil join the **left** group, so this pins that the row
  // still lays out that way: left to right, one line, nothing pushed past the
  // bullets. The claim is about order and the line, not about a pixel — the height
  // equality the old file checked was a Pico `input-group` artifact.
  test('the dropdown and the pencil join the left action group without moving the bullets', async ({
    page,
  }) => {
    await openWorkBench(page)

    // "Joins the left action group" is first a fact about the DOM: the two controls
    // are **children** of that group, not merely somewhere to its left. Then it is a
    // fact about where the group sits in the row.
    const leftGroup = page.getByTestId('composer-actions-left')
    const select = leftGroup.locator(AGENT_SELECT)
    await expect(select).toBeVisible()
    const bullets = page.getByTestId('composer-memory-bullets')
    const rightGroup = page.getByTestId('composer-actions-right')
    await expect(bullets).toBeVisible()
    await expect(rightGroup).toBeVisible()

    const box = await select.boundingBox()
    const bulletBox = await bullets.boundingBox()
    const rightBox = await rightGroup.boundingBox()
    expect(box && bulletBox && rightBox).toBeTruthy()

    // Left of the bullets, which are still between the two groups.
    expect(box!.x + box!.width).toBeLessThanOrEqual(bulletBox!.x + 1)
    expect(bulletBox!.x + bulletBox!.width).toBeLessThanOrEqual(rightBox!.x + 1)

    // The pencil joined that same group and that same line without moving anything:
    // it sits immediately right of the select, and its right edge is still left of
    // the bullets.
    const pencil = leftGroup.getByTestId('composer-agent-edit')
    await expect(pencil).toBeVisible()
    const pencilBox = await pencil.boundingBox()
    expect(pencilBox!.x).toBeGreaterThanOrEqual(box!.x + box!.width)
    // Same line. The row **centres** its items, and the select and the icon button
    // are not the same height in this tree, so the honest reading of "one line" is
    // the shared centre band — not the top edges, which only coincided because
    // Pico forced both controls to one height. A control that moved to a second
    // line, or a row that stopped centring, breaks this.
    const centre = (r: { y: number; height: number }): number => Math.round(r.y + r.height / 2)
    expect(centre(pencilBox!)).toBe(centre(box!))
    expect(centre(pencilBox!)).toBe(centre(bulletBox!))
    expect(pencilBox!.x + pencilBox!.width).toBeLessThanOrEqual(bulletBox!.x + 1)
  })

  // **The model gate.** An agent that names no model cannot run a turn, so the
  // composer says so beside the pencil and refuses to send. The warning's sentence,
  // the icon's accessible name and the Send button's disabled reason are **one**
  // string, so a user cannot be handed two explanations of the same state — and
  // this is the only place that claim is checked against the app's own words rather
  // than against a copy of them.
  test('an agent with no model warns beside the pencil and cannot be sent to', async ({ page }) => {
    // Every agent loses its model, so whichever one the tab answers as cannot run.
    // The rest of the payload is the server's, so the labels and the selection are
    // real.
    await page.route(
      (url) => url.pathname === '/api/agents',
      async (route) => {
        const body = (await (await route.fetch()).json()) as { agents?: AgentRow[] }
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

    const warning = page.locator(AGENT_WARNING)
    await expect(warning, 'the warning sits in the composer').toBeVisible()
    const sentence = await warning.getAttribute('aria-label')
    expect(sentence, 'the warning names the state').toContain('no model')

    // The warning is **beside the pencil**: the row is already there, so the only
    // thing it can add is a glyph, and it must not land on the far side of the
    // group it belongs to. Same line = the shared centre band of the row, not the
    // same top edge: the two boxes are different heights by design.
    const pencilBox = await page.getByTestId('composer-agent-edit').boundingBox()
    const warningBox = await warning.boundingBox()
    expect(warningBox!.x).toBeGreaterThanOrEqual(pencilBox!.x)
    const centre = (r: { y: number; height: number }): number => Math.round(r.y + r.height / 2)
    expect(Math.abs(centre(warningBox!) - centre(pencilBox!))).toBeLessThanOrEqual(1)

    // Send is inert, and its reason is the warning's own sentence — one string,
    // not two wordings of it.
    const draft = page.locator(DRAFT)
    await draft.fill('a question nothing can answer')
    const send = page.locator(SEND)
    await expect(send).toBeDisabled()
    expect(await send.getAttribute('title')).toBe(sentence)

    // The pencil is **not** gated by the verdict: an agent that needs a model is
    // exactly the one worth opening the card for.
    await expect(page.getByTestId('composer-agent-edit')).toBeEnabled()
    await openModesDialog(page)
    await expect(card(page)).toBeVisible()
    await closeModesDialog(page)
  })

  // A store that cannot be read must cost the user nothing beyond Send: no control
  // that cannot be used, and the reason is the list's own failure. There is no
  // server-side default a missing list can lean on, so the composer refuses rather
  // than sending no agent it cannot name.
  test('a failing /api/agents leaves the composer unable to send, with the pencil live', async ({
    page,
  }) => {
    await page.route(
      (url) => url.pathname === '/api/agents',
      (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )
    await page.goto('/')
    await page.getByTestId('tab-workbench').click()
    await expect(page.getByTestId('workbench-view')).toBeVisible()

    // The **select**, by role and its exact name — not the label query. With no
    // resolvable agent the two panels' wizard buttons are inert, and each inert
    // button's accessible name is the app's existing no-model sentence, which names
    // the "Agent modes dialog": a bare label query now matches those two buttons as
    // well. The claim this row guards is unchanged — the composer's own dropdown is
    // absent.
    await expect(page.getByRole('combobox', { name: 'Agent mode' })).toHaveCount(0)
    // Everything else about the composer is still there.
    const draft = page.locator(DRAFT)
    await expect(draft).toBeVisible()
    await draft.fill('a question nothing can answer')

    // Send is disabled and its title is the list's own reason, not a guess.
    const send = page.locator(SEND)
    await expect(send).toBeDisabled()
    expect(await send.getAttribute('title')).toContain('agent list could not be read')

    // The agents editor is *not* gated on the dropdown's verdict: a store whose
    // list could not be read is exactly when it is most useful.
    const pencil = page.getByTestId('composer-agent-edit')
    await expect(pencil).toBeVisible()
    await expect(pencil).toBeEnabled()

    // The hub panels are not gated by an agent nobody resolved.
    const installation = (await (await page.request.get('/api/workspace')).json())
      .workspace as string
    const mcpRes = await page.request.get('/api/mcp', { params: { workspace: installation } })
    const mcpBody = (await mcpRes.json()) as { connectors: { active: boolean }[] }
    if (mcpBody.connectors.filter((connector) => connector.active).length) {
      await expect(page.locator(MCP_SWITCH).first()).toBeEnabled()
    }
  })
})

test.describe('The Agents card: the pencil, the rows, the writes', () => {
  // The app-owned half of the rule: the agent is visible in both places, its
  // fields are disabled while its model stays live, the toolbar's other verb
  // refuses it by name, and every other write — including one attempted directly
  // against the route — answers the same refusal sentence.
  test('a readonly agent is visible, its model is live, and its other writes are refused', async ({
    page,
    request,
  }) => {
    const payload = await readAgents(request)
    const appOwned = payload.agents.find((agent) => agent.readonly)
    expect(appOwned, 'the store holds one app-owned agent').toBeTruthy()
    expect(appOwned!.modelId, 'the suite fixture gives it a model').not.toBeNull()

    await openWorkBench(page)

    // It is in the composer's dropdown.
    const select = page.locator(AGENT_SELECT)
    await expect(select.getByRole('option', { name: appOwned!.label })).toHaveCount(1)

    // And it has a row in the card: visible, with its nojae-owned fields disabled
    // and the model dropdown live.
    await openModesDialog(page)
    await modeTab(page, appOwned!.label).click()
    const section = visibleSection(page)
    await expect(section.getByTestId('agents-label')).toBeDisabled()
    // No id field at all: a stored row's id is immutable and names nothing the user
    // acts on, so the card does not spend room on it.
    await expect(section.getByTestId('agents-id')).toHaveCount(0)
    await expect(section.getByTestId('agents-persona')).toBeDisabled()
    await expect(section.getByTestId('agents-max-iterations')).toBeDisabled()
    await expect(section.getByTestId('agents-mcp-switch')).toBeDisabled()
    await expect(section.getByTestId('agents-lsp-switch')).toBeDisabled()
    await expect(section.getByTestId('agents-model')).toBeEnabled()

    // The toolbar's verb refuses this row **by name**: an inert slot always says
    // why, and the reason is its accessible name — so the live name matches
    // nothing here.
    await expect(slot(page, 'Delete agent')).toHaveCount(0)
    await expect(inertSlot(page, 'nojae owns this agent')).toBeVisible()
    await expect(inertSlot(page, 'nojae owns this agent')).toBeDisabled()
    // And there is no `Save` verb anywhere for it: with auto-save the only verbs
    // are the ones that cannot be guessed at. What replaces the old "save has
    // nothing to offer" check is the write itself — an untouched row owes nothing.
    await expect(card(page)).not.toContainText(/\bSave\b/)

    const writes = trackWrites(page)
    await closeModesDialog(page)
    await writes.expectNone('an untouched app-owned agent owes no write')

    // The route half: a write that is not the model association is refused with the
    // one sentence, so the rule does not depend on the card.
    const refused = await request.post('/api/agents/save', {
      data: { id: appOwned!.id, mcpEnable: false },
    })
    expect(refused.status()).toBe(422)
    const detail = ((await refused.json()) as { detail: string }).detail
    expect(detail).toContain('This agent is nojae')
    expect(detail).toContain('Its model is the one thing you can set')

    // The model association is the one field that agent's write accepts.
    const assigned = await request.post('/api/agents/save', {
      data: { id: appOwned!.id, modelId: appOwned!.modelId },
    })
    expect(assigned.ok(), await assigned.text()).toBe(true)
    const afterAssign = ((await assigned.json()) as AgentsAnswer).agents.find(
      (agent) => agent.id === appOwned!.id,
    )
    expect(afterAssign?.modelId).toBe(appOwned!.modelId)

    // And it cannot be deleted, from the route either.
    const refusedDelete = await request.post('/api/agents/delete', {
      data: { id: appOwned!.id },
    })
    expect(refusedDelete.status()).toBe(422)
    expect(((await refusedDelete.json()) as { detail: string }).detail).toContain(
      'cannot be deleted',
    )

    // The one path the **form** can reach that could name the app-owned row: a new
    // agent's Id field is editable while it is new, so a user can type a reserved
    // id into it. The card's own rules refuse it before anything is posted — the id
    // is judged against the ids already held — so the row is never addressed, let
    // alone written. This is the path the spec tried, and it is the one the disabled
    // fields above cannot cover: they are about editing a row, this is about
    // *claiming* one.
    await openModesDialog(page)
    await slot(page, 'Add agent').click()
    const creation = visibleSection(page)
    await expect(creation.getByTestId('agents-id')).toBeEditable()
    // The same tracker, whose window the check above closed: no second listener,
    // and the window now covers only what this typing could post.
    await creation.getByTestId('agents-id').fill(appOwned!.id)
    await expect(messageLine(page)).toContainText('is already used by another agent')
    await writes.expectNone('a creation claiming a stored id posts nothing')
    // The row itself, unchanged, and still the only one holding that id.
    const after = await readAgents(request)
    expect(after.agents.filter((agent) => agent.id === appOwned!.id)).toHaveLength(1)
    expect(after.agents.find((agent) => agent.id === appOwned!.id)?.label).toBe(appOwned!.label)
    await closeModesDialog(page)
  })

  // The toolbar's verbs, over the list they act on: `Add agent` enters creation
  // mode and writes nothing, a completed form **writes itself** once it stops
  // changing and leaves the card open on the new row, and `Delete agent` asks its
  // pair before the route is touched. The card's only exit is `Close`, which
  // flushes what is still inside the debounce window and asks nothing.
  test('the toolbar creates, edits and deletes one agent, and the card stays open', async ({
    page,
    request,
  }) => {
    const before = await readAgents(request)
    const model = await firstModel(request)
    const captions = before.agents.map((agent) => agent.label)
    // The row the card lands on is the store's first one (a fresh browser has
    // remembered no agent), and that is a built-in: which is what makes the delete
    // slot's refusal below the row's own flag rather than an assumption.
    expect(before.agents[0]?.deletable, 'the store opens on a built-in row').toBe(false)

    await openWorkBench(page)
    await openModesDialog(page)

    const writes = trackWrites(page)
    const tabs = modeTabs(page)
    // One row per agent the store holds, in the store's order, and the landing rule
    // has one of them selected.
    await expect(tabs).toHaveCount(captions.length)
    await expect(tabs).toHaveText(captions)
    await expect(selectedTab(page)).toHaveText(captions[0]!)

    // The toolbar over the list: the selected built-in makes the delete slot inert
    // with its reason — never hidden, and never silent.
    const toolbar = card(page).getByTestId('agents-toolbar')
    await expect(slot(page, 'Add agent')).toBeEnabled()
    await expect(slot(page, 'Delete agent')).toHaveCount(0)
    await expect(inertSlot(page, 'cannot be deleted')).toBeDisabled()
    // There is no `Save` verb at all, and the confirmation pair is absent from the
    // DOM until it means something, so the toolbar holds exactly its two verbs.
    await expect(toolbar.getByRole('button')).toHaveCount(2)

    // 1. `Add agent`: the selection clears, the form empties, Label is focused, and
    // **nothing is written**. The list gains no row.
    await slot(page, 'Add agent').click()
    await expect(tabs).toHaveCount(captions.length)
    await expect(selectedTab(page)).toHaveCount(0)
    const creation = visibleSection(page)
    await expect(creation.getByTestId('agents-label')).toBeFocused()
    await expect(creation.getByTestId('agents-label')).toHaveValue('')
    await expect(creation.getByTestId('agents-persona')).toHaveValue('')
    await expect(creation.getByTestId('agents-model-line')).toHaveText(/no model/)
    await writes.expectNone('entering creation mode writes nothing')

    // Creation mode is announced by **no words at all**: the heading and the card's
    // name still read `Agents`, and the only thing said is the one message line's
    // incomplete-form sentence.
    await expect(card(page).getByRole('heading', { name: 'Agents', exact: true })).toHaveCount(2)
    await expect(card(page)).not.toContainText(/New agent/i)
    await expect(messageLine(page)).toHaveAttribute('role', 'status')
    await expect(messageLine(page)).toContainText('must be completed')
    // The signature of the state: delete is inert because nothing is stored to
    // delete, and add is inert because a creation is already being typed.
    await expect(inertSlot(page, 'not stored yet')).toBeDisabled()
    await expect(inertSlot(page, 'Already adding')).toBeDisabled()

    // 2. An **incomplete** form is never posted: auto-save waits for a form the
    // store would take, so the empty creation earns no write and no 422 — its
    // sentence stays in the card's one line, and exactly one message is anywhere.
    await writes.expectNone('an incomplete form posts nothing')
    await expect(card(page)).toBeVisible()
    await expect(messageLine(page)).toContainText('must be completed')
    await expect(messageLine(page)).toContainText('A label is required')
    // Exactly one message: the reserved line, and no per-field or top-of-card site
    // left to compete with it.
    await expect(card(page).locator('[role="alert"], [role="status"]')).toHaveCount(1)
    await expect(messageLine(page)).toHaveCount(1)

    // 3. Clicking a row **discards the creation without a prompt**, and no row was
    // ever added for it: the form was never completed, so auto-save owed it nothing.
    await modeTab(page, captions[1]!).click()
    await expect(card(page)).toBeVisible()
    await expect(selectedTab(page)).toHaveText(captions[1]!)
    await expect(tabs).toHaveCount(captions.length)
    await expect(tabs).toHaveText(captions)
    await writes.expectNone('abandoning a creation writes nothing')

    // 4. The same creation, completed: a label alone is a form the store takes, so
    // the row appears once the form stops changing — while the rest of it is still
    // being typed — and the card **stays open on it**. The later fields are written
    // as updates of that row.
    await slot(page, 'Add agent').click()
    const form = visibleSection(page)
    // A new agent's id is editable while it is new: the slug the Label generated
    // can still be corrected. Read **before** the label is typed, because `fill`
    // fires the field's own change too — from that keystroke the form is complete
    // and the debounce is already running towards the write that will take the
    // field away (a stored row's id cannot be renamed).
    await expect(
      form.getByTestId('agents-id'),
      "a new agent's id is editable while it is new",
    ).toBeEditable()
    const created = agentRoute(page, 'add')
    await form.getByTestId('agents-label').fill(NEW_LABEL)
    const createdResponse = await created
    expect(createdResponse.status(), 'the create was accepted').toBe(200)
    // The row is in the list now, selected, and the card never moved.
    await expect(tabs).toHaveCount(captions.length + 1)
    await expect(modeTab(page, NEW_LABEL)).toHaveCount(1)
    await expect(selectedTab(page)).toHaveText(NEW_LABEL)
    // The id is the slug the rules derived from the label — read from the store's
    // answer to this write (the field itself is gone now that the row exists),
    // judged against the caps the payload published, never spelled here.
    const newId = ((await createdResponse.json()) as AgentsAnswer).agents.find(
      (agent) => agent.label === NEW_LABEL,
    )!.id
    expect(newId).toMatch(new RegExp(before.caps.idPattern!))
    expect(before.agents.map((agent) => agent.id)).not.toContain(newId)

    // The rest of the form is written as an update of that row, not a second add.
    const personaWrite = agentRoute(page, 'save')
    await form.getByTestId('agents-persona').fill(NEW_PERSONA)
    await expect(form.getByTestId('agents-persona-count')).toContainText(
      `${Buffer.byteLength(NEW_PERSONA, 'utf8')} / ${String(before.caps.maxPersonaBytes)} bytes`,
    )
    await personaWrite

    const modelWrite = agentRoute(page, 'save')
    await form.getByTestId('agents-model').selectOption(String(model.id))
    await modelWrite
    // The line that named what was missing is empty: a message clears when its cause
    // goes away.
    await expect(messageLine(page)).toHaveText('')
    // The write the step was waiting for: the window opens again here, so the
    // "writes nothing" checks below are about what follows, not about this.
    writes.checkpoint()
    // A write is not an exit: the card stays open, the new agent's row is in the
    // list for the first time, and it is the selected one.
    await expect(card(page)).toBeVisible()
    await expect(tabs).toHaveCount(captions.length + 1)
    await expect(modeTab(page, NEW_LABEL)).toHaveCount(1)
    await expect(selectedTab(page)).toHaveText(NEW_LABEL)
    await expect(visibleSection(page).getByTestId('agents-label')).toHaveValue(NEW_LABEL)
    await expect(messageLine(page)).toHaveText('')

    const afterCreate = await readAgents(request)
    const createdRow = afterCreate.agents.find((agent) => agent.id === newId)
    expect(createdRow, 'the new agent is in the store').toBeTruthy()
    expect(createdRow!.label).toBe(NEW_LABEL)
    expect(createdRow!.modelId).toBe(model.id)
    expect(createdRow!.systemMessage).toBe(NEW_PERSONA)
    expect(createdRow!.deletable, 'a user-created agent can be deleted').toBe(true)

    // 5. Leaving straight after a write costs no extra click and posts nothing more:
    // the store already holds what the form holds, so `Close` has nothing left to
    // flush.
    await slot(page, 'Close').click()
    await expect(card(page)).toHaveCount(0)
    await writes.expectNone('a close with nothing owed posts nothing')

    // 6. An edit writes itself: typing into an **existing** agent posts a save once
    // the form stops changing, and the card stays open on it with its row caption
    // following the label live. Such a row has no id field (the id cannot be
    // renamed).
    await openModesDialog(page)
    await modeTab(page, NEW_LABEL).click()
    const editSection = visibleSection(page)
    await expect(editSection.getByTestId('agents-id')).toHaveCount(0)
    const firstEdit = agentRoute(page, 'save')
    await editSection.getByTestId('agents-label').fill(EDITED_LABEL)
    const editedResponse = await firstEdit
    expect(editedResponse.status(), 'the edit was accepted').toBe(200)
    writes.checkpoint()
    await expect(card(page)).toBeVisible()
    await expect(selectedTab(page)).toHaveText(EDITED_LABEL)
    await expect(tabs).toHaveCount(captions.length + 1)
    expect((await readAgents(request)).agents.find((agent) => agent.id === newId)?.label).toBe(
      EDITED_LABEL,
    )

    // 7. A keystroke made just before `Close` is not lost: the close flushes what is
    // still inside the debounce window and leaves — asking nothing, because there is
    // no longer any work that leaving would throw away.
    const finalLabel = `${EDITED_LABEL} Flushed`
    await editSection.getByTestId('agents-label').fill(finalLabel)
    const flushed = agentRoute(page, 'save')
    await slot(page, 'Close').click()
    expect((await flushed).status(), 'the flush wrote the last keystroke').toBe(200)
    writes.checkpoint()
    await expect(card(page)).toHaveCount(0)

    const afterEdit = await readAgents(request)
    const editedRow = afterEdit.agents.find((agent) => agent.id === newId)
    expect(editedRow!.label).toBe(finalLabel)
    expect(editedRow!.systemMessage, 'the flush wrote only the label').toBe(NEW_PERSONA)

    // The composer's dropdown reloaded from the write: the edited agent is an
    // option, and it can be chosen like any other.
    const select = page.locator(AGENT_SELECT)
    await expect(select.getByRole('option', { name: finalLabel, exact: true })).toHaveCount(1)
    await select.selectOption(newId)
    await expect(select).toHaveValue(newId)

    // 8. Delete it again through the toolbar, so the install's store is exactly as
    // this spec found it. The click asks the pair at the toolbar's right end and
    // writes nothing; `Cancel delete` then leaves everything as it was, and only
    // `Confirm delete` posts.
    await openModesDialog(page)
    const tabsAfter = modeTabs(page)
    await modeTab(page, finalLabel).click()
    await slot(page, 'Delete agent').click()
    // The two verbs plus the pair: the toolbar holds four buttons while the answer
    // is pending, and never more than that.
    await expect(toolbar.getByRole('button')).toHaveCount(4)
    await expect(slot(page, 'Cancel delete')).toBeFocused()
    await expect(slot(page, 'Confirm delete')).toBeVisible()
    // While the answer is pending both verbs are inert: one destructive action is
    // decided at a time. Two, not three — `Save` used to be the third.
    await expect(inertSlot(page, 'confirmation is pending')).toHaveCount(2)
    await writes.expectNone('asking for a delete writes nothing')

    await slot(page, 'Cancel delete').click()
    // The pair is gone from the DOM again, leaving exactly the two verbs.
    await expect(toolbar.getByRole('button')).toHaveCount(2)
    await expect(selectedTab(page)).toHaveText(finalLabel)
    await expect(visibleSection(page).getByTestId('agents-label')).toHaveValue(finalLabel)

    const deleted = agentRoute(page, 'delete')
    await slot(page, 'Delete agent').click()
    await slot(page, 'Confirm delete').click()
    const deletedResponse = await deleted
    expect(deletedResponse.status(), 'the delete was accepted').toBe(200)
    writes.checkpoint()
    await expect(tabsAfter).toHaveCount(captions.length)
    await expect(tabsAfter).toHaveText(captions)
    // The successor is selected: the **next** row in the order the list had while
    // the deleted row was still in it — the app-owned agent, which the store always
    // answers last.
    await expect(selectedTab(page)).toHaveText(before.agents.at(-1)!.label)
    expect((await readAgents(request)).agents.map((agent) => agent.id)).not.toContain(newId)
    await closeModesDialog(page)
    await expect(select.getByRole('option', { name: finalLabel, exact: true })).toHaveCount(0)
  })
})
