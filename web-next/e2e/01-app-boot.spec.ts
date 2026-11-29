import { expect, test } from '@playwright/test'

// The first spec of the new tree — level: UI state. Nothing here streams: it
// checks what the shell tells the user at boot, and that the shell is talking to
// the real API rather than to itself.
//
// What it deliberately does **not** assert: the session meters, the settings
// control, and what a move of the working location does to the rest of the
// screen. The meters arrive with their own feature, the settings dialog with the
// dialogs phase, and the folder switch is a scenario of the WorkBench gate — each
// gets its spec where the behaviour it checks exists.
//
// Every handle is a `data-testid` or a role + name, never a Material class, and
// nothing waits on a sleep: the assertions wait on app state the stores own.

// The shell, opened on its default screen.
//
// The health read is taken **through the browser first**, from the same origin the
// page is served on, so `/api` is proven to reach FastAPI through `preview.proxy`
// before the app is asked to reflect it. A proxy that is not wired would fail here,
// naming the request, instead of showing up three assertions later as an app that
// cannot find its server.
async function bootShell(page: import('@playwright/test').Page) {
  const health = await page.request.get('/api/health')
  expect(health.ok(), `GET /api/health should succeed, got ${health.status()}`).toBe(true)
  const payload = (await health.json()) as { status?: string; boot?: Record<string, unknown> }
  expect(payload.status, 'the health payload is not the real one').toBe('ok')
  // The boot block is process state, and only the real server has it: a stubbed
  // or cached answer would not carry the run's own flags.
  expect(payload.boot, 'the health payload carries no boot block').toBeTruthy()

  await page.goto('/')
}

test.describe('App boot: the shell, the two tabs, the connection', () => {
  test('the shell renders and its bar is there', async ({ page }) => {
    await bootShell(page)

    await expect(page.getByTestId('appbar')).toBeVisible()
    // The error boundary's line is the one thing that must be absent: if it is
    // there, the tree failed to render and every other assertion below would be
    // describing a corpse.
    await expect(page.getByTestId('app-error')).toHaveCount(0)
    await expect(page.getByRole('tablist', { name: 'Screens' })).toBeVisible()
  })

  test('two tabs exist, WorkBench selected', async ({ page }) => {
    await bootShell(page)

    await expect(page.getByRole('tab')).toHaveCount(2)
    await expect(page.getByTestId('tab-workbench')).toHaveAccessibleName('WorkBench')
    await expect(page.getByTestId('tab-editor')).toHaveAccessibleName('Editor')
    await expect(page.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'true')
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

  // The working location is *editable* in the bar, not just displayed: the field
  // holds the folder this tab is on, and a fresh tab has nothing pending to apply.
  // What a move does to the rest of the screen is the WorkBench gate's scenario.
  test('the app bar shows the tab\u2019s folder and offers to move it', async ({ page }) => {
    await bootShell(page)

    // The same read the app makes: a fresh tab remembers no folder, so the request
    // names none and the answer is the folder the server boots on.
    const read = await page.request.get('/api/workspace')
    expect(read.ok(), `GET /api/workspace should succeed, got ${read.status()}`).toBe(true)
    const answered = (await read.json()) as { workspace?: unknown }
    expect(typeof answered.workspace, 'the boot read names no folder').toBe('string')

    const field = page.getByTestId('appbar-location-field')
    await expect(field).toHaveValue(String(answered.workspace))
    // Field and folder hold one value, so there is no difference to apply.
    await expect(page.getByTestId('appbar-location-set')).toBeDisabled()

    // Typing a folder makes the gesture available; the URL bar still says nothing
    // about it (invariant 6).
    await field.fill('/tmp')
    await expect(page.getByTestId('appbar-location-set')).toBeEnabled()
    const address = new URL(page.url())
    expect(address.search).toBe('')
    expect(address.hash).toBe('')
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
})
