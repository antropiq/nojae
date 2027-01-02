import { expect, test } from '@playwright/test'

import {
  APP_BAR,
  COMPOSER,
  LOCATION_FIELD,
  SESSION_INPUT,
  WORKBENCH_STATUS_BAR,
  openWorkBench,
} from './support/workbench'

// The first spec of the new tree — level: UI state. Nothing here streams: it
// checks what the shell tells the user at boot, and that the shell is talking to
// the real API rather than to itself.
//
// What it deliberately does **not** assert: the settings control and what a move
// of the working location does to the rest of the screen. The settings dialog
// arrives with the dialogs phase, and the folder switch is `03-workspace-switch`'s
// scenario — each gets its spec where the behaviour it checks exists.
//
// Every expected string is read from `GET /api/config` and `GET /api/workspace`
// instead of being written here, so the spec follows the suite's fixture rather
// than hard-coding it. Every handle is a `data-testid` or a role + name, never a
// Material class, and nothing waits on a sleep: the assertions wait on app state
// the stores own.

// The shell, opened on its default screen, and the two reads the assertions below
// are built from. The workspace read names **no** folder: a fresh tab remembers
// none, and the answer is the folder the server boots on.
async function bootShell(page: import('@playwright/test').Page) {
  const health = await page.request.get('/api/health')
  expect(health.ok(), `GET /api/health should succeed, got ${health.status()}`).toBe(true)
  const payload = (await health.json()) as { status?: string; boot?: Record<string, unknown> }
  expect(payload.status, 'the health payload is not the real one').toBe('ok')
  // The boot block is process state, and only the real server has it: a stubbed
  // or cached answer would not carry the run's own flags.
  expect(payload.boot, 'the health payload carries no boot block').toBeTruthy()

  const configRes = await page.request.get('/api/config')
  expect(configRes.ok(), `GET /api/config should succeed, got ${configRes.status()}`).toBe(true)
  const config = await configRes.json()

  const workspaceRes = await page.request.get('/api/workspace')
  expect(workspaceRes.ok(), `GET /api/workspace should succeed, got ${workspaceRes.status()}`).toBe(
    true,
  )
  const workspace = await workspaceRes.json()

  await page.goto('/')

  return { config, workspace }
}

test.describe('App boot: the shell, the three tabs, the connection', () => {
  test('the shell renders and its bar is there', async ({ page }) => {
    await bootShell(page)

    await expect(page.getByTestId('appbar')).toBeVisible()
    // The error boundary's line is the one thing that must be absent: if it is
    // there, the tree failed to render and every other assertion below would be
    // describing a corpse.
    await expect(page.getByTestId('app-error')).toHaveCount(0)
    await expect(page.getByRole('tablist', { name: 'Screens' })).toBeVisible()
  })

  test('three tabs exist, WorkBench selected', async ({ page }) => {
    await bootShell(page)

    await expect(page.getByRole('tab')).toHaveCount(3)
    await expect(page.getByTestId('tab-planner')).toHaveAccessibleName('Planner')
    await expect(page.getByTestId('tab-workbench')).toHaveAccessibleName('WorkBench')
    await expect(page.getByTestId('tab-editor')).toHaveAccessibleName('Editor')
    await expect(page.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('tab-planner')).toHaveAttribute('aria-selected', 'false')
    await expect(page.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'false')
    await expect(page.getByTestId('workbench-view')).toBeVisible()
  })

  // The indicator's accessible name *is* the state it shows, so this is the
  // assertion with teeth: with the backend down the same query reads
  // `Disconnected`, and the spec fails rather than timing out on a missing
  // element. That is the point of the health read above — the spec proves the
  // server answered, then proves the app knows it did.
  test('the connection indicator reflects /api/health', async ({ page }) => {
    await bootShell(page)

    const indicator = page.getByTestId('connection-indicator')
    await expect(indicator).toHaveAccessibleName('Connected')
    await expect(indicator).toContainText('Connected')
  })

  // Invariant 8: switching never unmounts a view. The WorkBench is hidden by
  // `display`, not removed, so its transcript survives a glance at the Editor.
  test('switching to the Editor leaves the WorkBench mounted', async ({ page }) => {
    await bootShell(page)
    const openedOn = page.url()

    await page.getByTestId('tab-editor').click()

    await expect(page.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('editor-view')).toBeVisible()
    await expect(page.getByTestId('workbench-view')).toBeAttached()
    await expect(page.getByTestId('workbench-view')).not.toBeVisible()

    // Invariant 6: the URL bar is never touched. The address is still the one the
    // tab was opened on, with no query string and no hash added to it.
    expect(page.url()).toBe(openedOn)
    const address = new URL(page.url())
    expect(address.search, 'a query string appeared in the URL bar').toBe('')
    expect(address.hash, 'a hash appeared in the URL bar').toBe('')
  })

  // A usable store that holds at least one model has nothing to say in the app
  // bar: which model a turn runs on is the composer's answer, and the bar only
  // speaks when the store is unusable or empty. The line is a testid rather than
  // a text query because the brand's own name sits next to it.
  test('the app bar stays quiet about a configured store', async ({ page }) => {
    const { config } = await bootShell(page)

    // `GET /api/config` answers per model: the suite's fixture is materialised
    // into the temporary store as one server with one model.
    expect(config.models.length).toBeGreaterThan(0)
    expect(config.models[0].name).toBeTruthy()
    expect(config.models[0].serverName).toBeTruthy()

    await expect(page.getByTestId('appbar-brand-line')).toHaveCount(0)
  })

  // The working location is a read-only **label**, and the bar's one control is
  // the button that opens the Browse dialog — the only way to change the folder.
  // What a move does to the rest of the screen is `03-workspace-switch`'s scenario.
  test('the app bar shows the tab’s folder and offers to browse for one', async ({ page }) => {
    const { workspace } = await bootShell(page)

    const field = page.locator(LOCATION_FIELD)
    await expect(field).toHaveText(workspace.workspace)
    // A fresh tab has no stored folder, so the label is the server's `default` —
    // the installation folder.
    await expect(field).toHaveText(workspace.default)
    // Nothing to type into: the label is a status, never an input.
    await expect(field.locator('input, textarea')).toHaveCount(0)

    // The button opens the dialog standing on the tab's current folder; opening
    // it is a read only — the workspace is unchanged, and the URL bar still says
    // nothing about it (invariant 6).
    const open = page.getByTestId('appbar-location-set')
    await expect(open).toBeEnabled()
    await open.click()
    const dialog = page.getByTestId('browse-folder-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('browse-folder-current')).toHaveText(workspace.workspace)
    // Apply is inert until a folder has been chosen.
    await expect(page.getByTestId('browse-folder-apply')).toBeDisabled()
    await page.getByTestId('browse-folder-dismiss').click()
    await expect(dialog).toBeHidden()

    const address = new URL(page.url())
    expect(address.search).toBe('')
    expect(address.hash).toBe('')
  })

  // The clock and the two counters belong to the WorkBench's session, which has
  // one at a time (a reply or a batch turn). A fresh tab has no conversation yet,
  // so they read blank; they keep their figures once a turn has been measured, and
  // only Restart clears them (`tests/sessionStats.test.tsx`).
  test('the WorkBench status bar carries the session meters', async ({ page }) => {
    await bootShell(page)
    await openWorkBench(page)

    await expect(page.getByTestId('session-clock')).toHaveText('00:00:00')
    // The two counters draw their own short label next to the figure, so the
    // value is the figure the accessible name carries (`StatBadges`), while the
    // clock's text is the whole reading.
    await expect(page.getByTestId('session-rate')).toHaveAccessibleName('— t/s')
    await expect(page.getByTestId('session-context')).toHaveAccessibleName('— ctx')

    // They are the status bar's meters, not the composer's and not the app bar's:
    // they sit in the screen's own strip, and the composer holds none of them.
    const strip = page.locator(WORKBENCH_STATUS_BAR)
    for (const meter of ['session-clock', 'session-rate', 'session-context']) {
      await expect(strip.getByTestId(meter)).toHaveCount(1)
    }
    await expect(page.locator(COMPOSER).getByTestId('session-clock')).toHaveCount(0)
    await expect(page.locator(APP_BAR).getByTestId('session-clock')).toHaveCount(0)
  })

  // Light and dark, without a reload: the toggle writes the same stored choice
  // the pre-paint script reads, and the theme provider answers to the `data-theme`
  // attribute — the app's own contract, not a Material class.
  test('the theme switches without a reload', async ({ page }) => {
    await bootShell(page)

    // The attribute, not a class: it is what the theme provider and the
    // pre-paint script share, and the only thing that says which scheme is on.
    const scheme = page.locator('html')
    const before = (await scheme.getAttribute('data-theme')) ?? ''
    expect(['light', 'dark'], 'the app started in neither colour scheme').toContain(before)

    await page.getByTestId('theme-toggle').click()
    const after = before === 'light' ? 'dark' : 'light'
    await expect(scheme).toHaveAttribute('data-theme', after)

    // The control names the direction it is about to go in, and that name follows
    // the state it controls.
    await expect(page.getByTestId('theme-toggle')).toHaveAccessibleName(
      after === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
    )

    // And the choice survives a reload: the pre-paint script reads the same key
    // the provider wrote, before the bundle runs.
    await page.reload()
    await expect(scheme).toHaveAttribute('data-theme', after)
  })

  // The bar is the container most of the WorkBench specs scope their queries to,
  // and the composer is the surface they act on: if either is missing, every spec
  // after this one fails for a reason that is not its own.
  test('the bar and the composer are the handles the other specs use', async ({ page }) => {
    await bootShell(page)

    await expect(page.locator(APP_BAR)).toBeVisible()
    await openWorkBench(page)
    await expect(page.locator(COMPOSER)).toBeVisible()
    await expect(page.getByTestId('composer-send')).toBeVisible()
    await expect(page.getByTestId('conversation-panel')).toBeVisible()
    // The two file inputs are the session round-trip's and the attach's: a spec
    // drives them directly, so they have to exist and be reachable.
    await expect(page.locator(SESSION_INPUT)).toBeAttached()
    await expect(page.getByTestId('composer-image-input')).toBeAttached()
  })
})
