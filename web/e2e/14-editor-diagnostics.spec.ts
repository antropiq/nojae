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
//   * the bar's **geometry** — at the wide viewport and at a narrow one, this feature's
//     most likely shipping failure, provable with no language server at all;
//   * the **no-server degradation** — every buffer in this suite is unclaimed by
//     definition, so the bar's reason, the absence of a notice and the absence of a verdict
//     are the spec's own subject here.
//
// Everything else needs a live server: the underlines, the hover, the overview ruler,
// `analysing…` giving way to a verdict, and the underlines surviving a read-only pane
// during a reply. Those live in **the manual checklist below**, which is this file's header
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
//   5. Start a chat reply and leave it streaming. The pane goes read-only and **the
//      underline is still there** — the headline regression, and the one Monaco's own
//      default would cause (its validation filter hides markers in a read-only editor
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

// The geometry of the strip, read from the browser's own layout. Every value is a client
// rect, because the question ("at the very bottom, edge to edge, nothing below it") is a
// question about the laid-out page and nothing else can answer it.
//
// The shell's children are the *panes*: the file tree's column, the two resizers, the code
// pane, the terminal and the bar. The notice stack sits in a portal at the app's bottom
// centre, so it contributes no child here — and the deepest of the rest is what "nothing
// is below the bar" is measured against.
function geometry(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    }
    const shell = document.querySelector('[data-testid="editor-view"]')
    const children = [...(shell?.children ?? [])]
      .map((el) => el.getBoundingClientRect())
      .filter((rect) => rect.height > 0)
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      bar: box('[data-testid="editor-status-bar"]'),
      nav: box('[data-testid="tree-navigator"]'),
      terminal: box('[data-testid="editor-terminal-slot"]'),
      area: box('[data-testid="editor-area-slot"]'),
      deepest: Math.max(...children.map((rect) => rect.bottom)),
    }
  })
}

// The three facts about the strip, asserted the same way at both widths: it is the bottom
// edge of the Editor screen, it spans the whole width, and nothing — the file tree's column
// included — reaches under it.
function expectStripIsTheBottomEdge(shell: Awaited<ReturnType<typeof geometry>>): void {
  const { bar } = shell
  expect(bar, 'the strip is on screen').not.toBeNull()
  if (!bar) return
  // Edge to edge: flush with both sides of the window, no side margin.
  expect(bar.left).toBeLessThanOrEqual(1)
  expect(bar.right).toBeGreaterThanOrEqual(shell.viewport.width - 1)
  // The very bottom of the window.
  expect(bar.bottom).toBeGreaterThanOrEqual(shell.viewport.height - 1)
  // Nothing is below it, in the shell's own flow.
  expect(shell.deepest).toBeLessThanOrEqual(bar.bottom + 1)
  // The file tree's column ends at or above the strip, so its content never runs beneath
  // it; the terminal does too, and meets it on one edge.
  expect(shell.nav?.bottom).toBeLessThanOrEqual(bar.top + 1)
  expect(shell.terminal?.bottom).toBeLessThanOrEqual(bar.top + 1)
  expect(shell.terminal?.bottom).toBeGreaterThanOrEqual(bar.top - 1)
}

// 1. The bar's geometry at the wide viewport (the config's 1440×900): at the very bottom,
// edge to edge, under the terminal and under the file tree's column, with the tree's
// content not running beneath it and nothing below it.
test('the status bar is the bottom edge of the Editor screen', async ({ page }) => {
  await openEditor(page)
  await openFile(page)

  const shell = await geometry(page)
  expect(shell.bar).not.toBeNull()
  // The strip is under the code pane as well as the tree: its top edge is below the pane's
  // bottom, and it is wider than the tree's column.
  expect(shell.bar?.top).toBeGreaterThanOrEqual((shell.area?.bottom ?? 0) - 1)
  expect(shell.bar?.left).toBeLessThanOrEqual(shell.nav?.left ?? 0)
  expect(shell.bar?.right).toBeGreaterThanOrEqual(shell.nav?.right ?? 0)
  expectStripIsTheBottomEdge(shell)
})

// 2. …and the same three facts at a narrow width.
//
// **This is a changed assertion, and the change is deliberate.** The old spec drove a CSS
// breakpoint: below it the Editor re-placed every row by grid line, and a row list that did
// not name the bar would drop it entirely. The new tree has no narrow layout at all — it is
// out of scope for this rewrite — so there is no breakpoint to cross and no row list to get
// wrong. What the case still guards is the fact the bug was about: the bar is chrome the
// shell gives its own height to, and it stays the bottom edge of the screen at a narrow
// window too, where the panes above have to absorb it.
test('the status bar keeps the bottom edge at a narrow window', async ({ page }) => {
  await openEditor(page)
  await openFile(page)

  await page.setViewportSize({ width: 900, height: 900 })
  const shell = await geometry(page)

  expect(shell.viewport.width).toBe(900)
  // The tree's column is still above the bar, and the bar still spans the window.
  expect(shell.bar?.top).toBeGreaterThan(shell.nav?.top ?? 0)
  expectStripIsTheBottomEdge(shell)
})

// 3. The no-server state, which under the flag above is *every* buffer: the bar states the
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

// 4. The context fields at the strip's right edge, from a real Monaco: the caret, the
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

  // Right-aligned: the group's right edge meets the strip's, while its left edge sits in
  // the right half of the window — which is what "aligned to the right" means in a laid-out
  // page, and nothing else can answer it.
  const boxes = await page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`no element for ${selector}`)
      return el.getBoundingClientRect()
    }
    return {
      bar: rect('[data-testid="editor-status-bar"]'),
      facts: rect('[data-testid="editor-status-facts"]'),
      server: rect('[data-testid="editor-status-server"]'),
      viewport: window.innerWidth,
    }
  })
  // The strip's own padding sits between the group and the screen edge, so "hugging the
  // right" is measured inside it.
  expect(boxes.facts.right).toBeGreaterThanOrEqual(boxes.bar.right - 16)
  expect(boxes.facts.right).toBeLessThanOrEqual(boxes.bar.right)
  expect(boxes.facts.left).toBeGreaterThan(boxes.viewport / 2)
  // The server field keeps the left of the row: the two groups are apart.
  expect(boxes.server.left).toBeLessThan(boxes.facts.left)

  // Closing the only tab takes the surface away, and the facts with it — never the previous
  // buffer's numbers under an empty pane.
  await page.getByTestId('editor-tab-close').first().click()
  await expect(page.locator(STATUS_FACTS)).toHaveCount(0)
})
