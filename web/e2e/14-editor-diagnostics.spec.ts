import { expect, test } from '@playwright/test'

import {
  STATUS_BAR,
  STATUS_FACTS,
  STATUS_PROBLEMS,
  STATUS_RECHECK,
  STATUS_SERVER,
  STATUS_STATE,
  envelopeOf,
  lspAnswer,
  openEditor,
  resetScratch,
  row,
  seed,
  teardownScratch,
  viewLine,
  waitForShellsGone,
} from './support/editor'

// The Editor's status bar and its diagnostics, as far as a hermetic browser can honestly
// take them.
//
// **What this file proves, and what it cannot.** `playwright.config.ts` starts the server
// under test with `NOJAE_DISABLE_LSP=1`, read from the *server process's* environment by
// both the app lifespan and `POST /api/lsp/restart`. A spec cannot change another
// process's environment and may not touch that config, so no declaration written into a
// scratch workspace can make the shared server spawn a language server. What remains
// provable is everything the flag does not blind:
//
//   * the **no-server degradation** — every buffer in this suite is unclaimed by
//     definition, so the bar's reason, the absence of a notice and the absence of a verdict
//     are the spec's own subject here.
//
// Everything else needs a live server: the underlines, the hover, the overview ruler,
// `analysing…` giving way to a verdict, and the underlines surviving a read-only pane
// while a lot runs. Those live in **the manual checklist below**, which is this file's header
// on purpose — beside the spec that automates the other half, exactly as `08-editor-lsp`
// keeps its own manual check. A stub server is deliberately not used in their place: a spec
// that asserts a stub proves nothing about the feature.
//
// **The manual check, step by step** (a person, one machine, a real server):
//
//   1. In the working location's `.nojae/lsp-settings.json`, declare a server with
//      `"enable": true`, `"extensions": [".py", ".pyi"]`, `"workspaceRoot"` set to that
//      working location, and `"command"` naming that server's stdio launcher —
//      `["pyright-langserver", "--stdio"]` for pyright, whose complete entry the README's
//      LSP section spells out.
//   2. Start the app **without** `NOJAE_DISABLE_LSP` in its environment. The declaration's
//      `enable: true` is the whole activation decision, so there is no second switch to
//      tick anywhere. Then restart the hub (the LSP panel's **restart**, or
//      `POST /api/lsp/restart`) and switch that server on in the WorkBench Tools panel —
//      the **conversation**-scoped allowlist, a different axis from the activation gate.
//   3. Open a **clean** `.py` file — `answer: int = 1` and nothing else — and watch the
//      bar: `analysing…` first, then **no problems** once pyright has indexed the project.
//      An empty squiggle set before that verdict is the lie this feature exists to prevent,
//      so the intermediate word must have been seen.
//   4. Put a real defect in it — `answer: int = "no"` on its own line — and wait a moment.
//      The line is underlined in red, the bar shows a count, and hovering the underline
//      shows the server's own message.
//   5. Start a batch lot on the folder and leave it running. The pane goes read-only and
//      **the underline is still there** — the headline regression, and the one Monaco's
//      own default would cause (its validation filter hides markers in a read-only editor
//      unless the pane asks otherwise; `renderValidationDecorations: 'on'` is that ask).
//   6. Put the same defect near the top of a long file and scroll the code pane far past
//      it: the overview ruler on the right edge still carries the mark.
//   7. Fix the defect. The underline goes away, the bar says the file is clean, and it does
//      not come back when an older answer lands afterwards.
//   8. With the browser's network panel open, type a dozen characters: at most one `POST`
//      to the LSP query route follows, after the typing settles — never one per keystroke.
//
// The scratch is a **fixture workspace** of its own, in the shape the other Editor specs
// use: the page is pointed at it through the app bar's field and every request names it, so
// these assertions are facts about a folder this spec owns rather than about whatever the
// developer's checkout happens to hold.
//
// The exit criterion this file carries is the plan's line for spec 14 — **the honest status
// bar** — and the third of the three diagnostic states is the one with teeth here: the
// `no_server` reason is *said*, the problems field is *absent*, and `analysing…` is *gone*.
// The other two states (`analysing…`, `no problems`) are pinned by the unit suite
// (`editorDiagnostics`, `editorStatusBar`) because they need a live server to be reached.

const FILE = 'notes.txt'
const TEXT = 'alpha\nbeta\ngamma\ndelta\n'

test.beforeEach(async ({ request }) => {
  // The previous test's shell can still be dying when this hook runs.
  await waitForShellsGone(request)
  resetScratch()
  await seed(request, FILE, TEXT)
})

test.afterEach(async ({ context, request }) => {
  // Fixtures outlive `afterEach`, so the tab that holds the shell is still open when this
  // hook runs: close it first, wait for its teardown, delete.
  await teardownScratch(context, request)
})

/** Open the fixture file, so the code pane is mounted and the bar describes a buffer
 * rather than an empty pane. */
async function openFile(page: import('@playwright/test').Page): Promise<void> {
  await row(page, FILE).click()
  await expect(page.getByTestId('editor-code-surface')).toBeVisible()
}

// 1. The no-server state, which under the flag above is *every* buffer: the bar states the
// reason, no notice appears, and nothing else changes — the buffer is still open with its
// own text, and the bar makes no claim about problems it never heard about.
test('a file no server claims is named by the bar, and nothing else changes', async ({ page }) => {
  // The bar's own two questions, captured as the app asks them: one `status` read for the
  // server field, one `diagnostics` read for the counts. Waiting for them is waiting for
  // the state below to be *settled* rather than a race, so both waits go up before the
  // gesture that causes them.
  const statusAnswered = lspAnswer(page, 'status')
  const diagnosticsAnswered = lspAnswer(page, 'diagnostics')

  await openEditor(page)
  await openFile(page)
  await expect(page.getByTestId('editor-code-surface')).toContainText('beta')

  // Both reads are quiet envelopes: no server, and no error dressed as one.
  for (const response of [await statusAnswered, await diagnosticsAnswered]) {
    const envelope = await envelopeOf(response)
    expect(response.ok(), `the query was refused: ${JSON.stringify(envelope)}`).toBe(true)
    expect(envelope.status).toBe('no_server')
    expect(envelope.server).toBeNull()
  }

  // The server field states the fact rather than going blank ("silence is a sentence, not
  // an absence"). Under this flag the hub itself is the reason.
  const server = page.locator(`${STATUS_BAR} ${STATUS_SERVER}`)
  await expect(server).toBeVisible()
  await expect(server).not.toBeEmpty()
  await expect(server).toContainText(/language-server hub|no active language server/)

  // No verdict and no work in flight: nothing was analysed, so the bar says nothing about
  // problems and `analysing…` has gone. A file with no server is never presented as clean.
  await expect(page.locator(`${STATUS_BAR} ${STATUS_STATE}`)).toHaveCount(0)
  await expect(page.locator(`${STATUS_BAR} ${STATUS_PROBLEMS}`)).toHaveCount(0)

  // …and nothing else changed: the same buffer, its own text, no marks, no notice (this
  // feature raises none on any path), and the one control inert because there is nothing it
  // could re-check.
  await expect(page.getByTestId('editor-tab')).toHaveCount(1)
  await expect(page.getByTestId('editor-tab-label')).toHaveText(FILE)
  await expect(page.locator('.squiggly-error')).toHaveCount(0)
  await expect(page.getByTestId('notice-stack')).toHaveCount(0)
  await expect(page.locator(STATUS_RECHECK)).toBeDisabled()
})

// 2. The context fields at the strip's right edge, from a real Monaco: the caret, the
// indentation the model resolved, the line ending and the file's kind. Everything here
// needs the bundled editor — the facts come from a model no jsdom test can create — so this
// is the one place the whole chain is exercised: model → surface report → store → strip.
test('the bar shows the buffer’s own facts, and moves them with the caret', async ({ page }) => {
  await openEditor(page)
  await openFile(page)

  const facts = page.locator(STATUS_FACTS)
  await expect(facts).toBeVisible()

  // The caret starts at the first character; clicking the third line moves it, and the
  // label follows without a reload.
  await expect(page.getByTestId('editor-status-fact-cursor')).toHaveText('Ln 1, Col 1')
  await viewLine(page, 2).click()
  await expect(page.getByTestId('editor-status-fact-cursor')).toHaveText(/^Ln 3, Col \d+$/)

  // The four fields, in reading order, as the strip renders them.
  await expect(facts.locator('[data-field]')).toHaveCount(4)
  // `notes.txt` is `plaintext`: the registry's alias for it, not the raw id.
  await expect(page.getByTestId('editor-status-fact-language')).toHaveText('Plain Text')
  // The fixture text is an LF file with no indentation to guess from, so the model resolved
  // Monaco's default: four spaces.
  await expect(page.getByTestId('editor-status-fact-eol')).toHaveText('LF')
  await expect(page.getByTestId('editor-status-fact-indentation')).toHaveText('Spaces: 4')

  // Closing the only tab takes the surface away, and the facts with it — never the previous
  // buffer's numbers under an empty pane.
  await page.getByTestId('editor-tab-close').first().click()
  await expect(page.locator(STATUS_FACTS)).toHaveCount(0)
})
