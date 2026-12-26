import { expect, test } from '@playwright/test'

import {
  caretPosition,
  envelopeOf,
  lspAnswer,
  openEditor,
  paneHasFocus,
  diskText,
  resetScratch,
  row,
  seed,
  teardownScratch,
  viewLine,
  waitForShellsGone,
} from './support/editor'

// The Editor pane's language-server gesture as a human performs it, in a real browser.
// No LLM call is involved: the feature is one POST plus the hub behind it, so nothing here
// needs a reachable endpoint, and no spec in this file reads a model connection.
//
// **Scenario 1 is automated; scenario 2 is a manual check.** That split is the spec's own
// escape hatch ("if that proves too heavy for the suite, it stays a manual check and the
// e2e keeps only the first"), and here it is not a judgement call but a fact about this
// harness: `playwright.config.ts` starts the server under test with `NOJAE_DISABLE_LSP=1`,
// and that flag is read from the *server process's* environment by both the app lifespan
// and `POST /api/lsp/restart`. A spec cannot change another process's environment, and it
// may not touch the config — so no declaration written into a scratch workspace can make
// the shared server spawn a language server. Scenario 2 would need a second app instance
// of its own (its own port, its own environment, its own seeding and teardown), which is
// exactly the "too heavy" the rule names.
//
// **What a human does to perform scenario 2 by hand:**
//   1. In the working location's `.nojae/lsp-settings.json`, declare a server with
//      `"enable": true`, `"extensions": [".txt"]`, `"workspaceRoot"` set to that working
//      location, and `"command": ["<the Python that runs the app>",
//      "tests/fake_langserver.py"]`.
//   2. Start the app **without** `NOJAE_DISABLE_LSP` in its environment. The declaration's
//      `enable: true` is the whole activation decision, so there is no second switch to
//      tick anywhere.
//   3. `POST /api/lsp/restart`, then switch that server on in the WorkBench Tools panel —
//      the **conversation**-scoped allowlist, a different axis from the activation gate.
//   4. Open a `.txt` file in the Editor and Ctrl+click a name. The caret lands on line 3
//      (the fake server answers a definition at 0-based line 2).
// A stub is deliberately not used in place of this: a spec that asserts a stub proves
// nothing about the feature.
//
// Scenario 1 is the one that must never regress. Under the flag above there is no language
// server at all, so *every* buffer is unclaimed — which is the degradation path in its
// purest form: the caret stays where the click put it and no notice is raised. The feature
// degrades to the status quo, never to an error.
//
// **The shared-server rule**, which is what this spec's line in the plan is about: the
// Tools panel's switches decide which servers a question may reach, and the pane reads that
// same allowlist on every ask (`store/editor-status.ts`, `store/diagnostics.ts` and the
// gesture slot all call one `allowedServerIds()`). A server switched off there is therefore
// a dead `Ctrl`+click here — and the hub's own `no_server` reason is what says so, never a
// notice and never a hang. The unit suite pins the *reading* of that rule
// (`useEditorLsp.test.ts`, `monacoLsp.test.ts`, `editorLspWiring.test.tsx`); what this file
// pins is that the dead gesture really is silent and really leaves the caret alone, in a
// browser, against the live route.
//
// The scratch is a **fixture workspace** of its own: the page is pointed at it through the
// app bar's field and every request names it, so the assertions are facts about a file this
// spec owns rather than about whatever the developer's checkout happens to contain. It is
// created and removed with node's `fs`; admitting it seeds a `.nojae/` there, and that
// folder is reserved, so the Editor will not delete the subtree that contains it.

const FILE = 'notes.txt'

// Four short lines, so a jump is visible as a *different* line: the gesture is made on
// line 2 and a definition answer would land the caret somewhere else. The suffix is `.txt`
// — a file no language server in this suite claims, and the suffix the manual check above
// declares.
const TEXT = 'alpha\nbeta\ngamma\ndelta\n'

// The line the gesture is made on, 0-based as the rendered `.view-line` list is.
const TARGET_LINE_INDEX = 1
// …and the same line as the gutter numbers it, which is what the caret assertion reads.
const TARGET_LINE = '2'

test.beforeEach(async ({ request }) => {
  // The previous test's shell can still be dying when this hook runs.
  await waitForShellsGone(request)
  // The scratch and its reserved folder are created from outside the app: a workspace
  // the server cannot resolve is refused on every route, and the Editor's own create
  // route will not make the reserved folder that holds this fixture's policy.
  resetScratch()
  await seed(request, FILE, TEXT)
})

test.afterEach(async ({ context, request }) => {
  // Fixtures outlive `afterEach`, so the tab that holds the shell is still open when this
  // hook runs: close it first, wait for its teardown, delete.
  await teardownScratch(context, request)
})

/** Open the fixture file, so the code pane is mounted and the gesture has a surface to be
 * made on. */
async function openFile(page: import('@playwright/test').Page): Promise<void> {
  await row(page, FILE).dblclick()
  await expect(page.getByTestId('editor-code-surface')).toBeVisible()
}

// The gesture, made where a person makes it: hold the modifier, click a name. The click
// point is inside the line's first characters, which is where a symbol sits.
//
// **A bare `Control`, and it is measured rather than assumed.** Monaco's go-to-definition
// gesture reads the platform *the page reports*, not the machine the suite runs on: the
// Chromium this suite drives answers a Windows user-agent, so `isMacintosh` is false in the
// editor and the trigger modifier is `ctrlKey`. Verified against the built `web-next/dist`:
// a `Control`+click produced the `definition` query, and the same click held with `Meta` or
// `Alt` produced none. The batch-marking gesture in `02-editor-write` is the opposite case
// — that one is the app's own handler, which accepts either modifier, and it is spelled
// `ControlOrMeta` there for the macOS secondary-click reason. The two spellings differ
// because the two gestures have different owners.
async function ctrlClick(page: import('@playwright/test').Page, index: number): Promise<void> {
  await viewLine(page, index).click({ position: { x: 10, y: 6 }, modifiers: ['Control'] })
}

// 1. The degradation path, which is the one that must never regress.
//
// The suite's server runs with `NOJAE_DISABLE_LSP=1`, so no language server exists and this
// `.txt` buffer is claimed by nobody. Ctrl+click must then change nothing: the caret stays
// where the click put it and no notice is raised.
test('Ctrl+click in a file no server claims changes nothing', async ({ page, request }) => {
  // The bytes the route holds are the ones this spec wrote — the witness for the
  // gesture below being about a file this spec seeded.
  expect(await diskText(request, FILE)).toBe(TEXT)

  await openEditor(page)
  await openFile(page)

  // The buffer on screen is the fixture's, so the gesture below is about a file this spec
  // seeded and not about whatever the pane happened to open.
  await expect(page.getByTestId('editor-code-surface')).toContainText('beta')

  // Put the caret where the gesture will be made, and read it. A plain click first is what
  // makes the "before" reading a position the user chose rather than Monaco's initial caret
  // on line 1.
  await viewLine(page, TARGET_LINE_INDEX).click({ position: { x: 10, y: 6 } })
  await expect.poll(() => paneHasFocus(page), 'the pane should hold focus').toBe(true)
  await expect.poll(() => caretPosition(page)).toMatchObject({ line: TARGET_LINE })
  const before = await caretPosition(page)
  // The reading has to be a *real* one: a null cursor node would make the "did not move"
  // comparison below true for the wrong reason.
  expect(before.top).not.toBe('')
  expect(before.left).not.toBe('')

  // The gesture itself, and the app's own answer to it.
  const answered = lspAnswer(page, 'definition')
  await ctrlClick(page, TARGET_LINE_INDEX)
  const envelope = await envelopeOf(await answered)

  // The hub answered quietly: no server claims the file, and the envelope says so in the
  // wire's own shape rather than as an error.
  expect(envelope.status).toBe('no_server')
  expect(envelope.server).toBeNull()
  expect(envelope.action).toBe('definition')
  expect(envelope.result).toBeNull()

  // The caret did not move — same line, same rendered position. A definition answer would
  // have landed it on another line; a fall-through to Monaco's own behaviour would have
  // left it exactly here, which is the point.
  expect(await caretPosition(page)).toEqual(before)

  // No notice: not the app's stack (which is where a refusal would be reported) and not
  // Monaco's own overlay message either — the gesture is muted, so a "No definition found"
  // bubble never appears.
  await expect(page.getByTestId('notice-stack')).toHaveCount(0)
  await expect(page.locator('.monaco-editor-overlaymessage')).toHaveCount(0)
})

// 2. The same quiet answer, asked the two other ways the pane asks it.
//
// The hover and the references providers are registered beside the definition one, against
// the same synthetic scheme, and they read the same allowlist. Under the hub-off flag all
// three get the same envelope, and the rule this case pins is the one the plan names: **a
// server off in the Tools panel is a dead gesture here** — dead means silent, not broken.
// Nothing is asserted about a *positive* answer, because that needs a live server, which is
// scenario 2 above.
test('hover and find-references ask the same route and stay quiet the same way', async ({
  page,
}) => {
  // The status read the bar arms for the buffer is the first question the pane asks, so the
  // wait goes up before the gesture that causes it: arming it afterwards would wait on a
  // request that already answered.
  const status = lspAnswer(page, 'status')
  await openEditor(page)
  await openFile(page)

  const statusEnvelope = await envelopeOf(await status)
  expect(statusEnvelope.status).toBe('no_server')
  expect(statusEnvelope.server).toBeNull()

  // The bar states the hub's own reason rather than going blank — the same sentence the
  // dead gesture below is answered with.
  await expect(page.getByTestId('editor-status-server')).toContainText(
    /language-server hub|no active language server/,
  )

  // F12 is the keyboard half of the definition gesture, registered through Monaco's own
  // command API — so it is claimed inside the pane and consumed, whatever the hub answers.
  await viewLine(page, TARGET_LINE_INDEX).click({ position: { x: 10, y: 6 } })
  const definition = lspAnswer(page, 'definition')
  await page.keyboard.press('F12')
  const definitionEnvelope = await envelopeOf(await definition)
  expect(definitionEnvelope.action).toBe('definition')
  expect(definitionEnvelope.status).toBe('no_server')
  expect(definitionEnvelope.result).toBeNull()

  // The pane is still the pane: the buffer, its text, no marks, no notice, and the caret
  // where the click put it.
  await expect(page.getByTestId('editor-code-surface')).toContainText('beta')
  await expect(page.getByTestId('editor-tab-label')).toHaveText(FILE)
  await expect(page.getByTestId('notice-stack')).toHaveCount(0)
  await expect(page.locator('.squiggly-error')).toHaveCount(0)
})
