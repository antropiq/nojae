// Layer 2: end-to-end tests for the new tree. Playwright drives a real Chromium
// against the real FastAPI app — the API is the real one, and the UI it serves is
// `web-next/dist`, previewed by Vite.
//
// Two differences from `web/playwright.config.js`, and both come from the same
// fact: FastAPI serves a frontend from `web/dist` only (`WEB_DIST` in
// `src/api/server.py`), so before the promotion the new tree cannot be reached
// through FastAPI's own static mount.
//
// * The app under test is **`vite preview` of `web-next/dist`**, whose
//   `preview.proxy` sends `/api` to a FastAPI server this config starts as its own
//   `webServer` entry. The specs therefore hit the real API, and the browser only
//   ever opens one origin. Verified against Vite 8.4: `preview.proxy` falls back
//   to `server.proxy` when unset, so the proxy is spelled once, in
//   `vite.config.ts`, and its target is the origin this config hands the preview
//   process through `NOJAE_API_ORIGIN`. `ws: true` there is what carries the
//   terminal's own socket through the same prefix.
// * That preview listens on a **different port** from `web/`'s e2e port (8123), so
//   both suites can run without fighting for a listener.
//
// Not the app's own default port (8001) either: that is where a developer's
// `nojae` usually sits, and sharing it would make the suite reuse whatever server
// and whatever build happened to be on disk — passing specs proving nothing.
//
// `E2E_PORT` chooses the UI port and `E2E_API_PORT` the API's, and they stay
// Playwright-side names rather than the app's `--port` boot flag on purpose: the
// server under test is spawned with `uvicorn`'s own parser, so the app runs on its
// unflagged defaults exactly as a human's plain `nojae` boot would, and the port
// it binds is handed to it on its command line. A spec that wants a flag starts
// its own server.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

import { prepareRun } from './e2e/global-setup'

const WEB_NEXT_ROOT = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(WEB_NEXT_ROOT)

const APP_PORT = Number(process.env.E2E_PORT ?? 8133)
// The API is a second listener on purpose: the browser only ever opens the
// preview origin, and `/api` reaches this one through the proxy. Keeping them
// apart is what lets a spec that needs a server of its own (another boot flag)
// start one without moving the UI.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8134)
const APP_ORIGIN = `http://127.0.0.1:${APP_PORT}`
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`

// Which Chromium to drive. Unset, that is Playwright's own pinned browser — the
// one `npx playwright install --with-deps chromium` downloads, whatever the
// platform (see the "End-to-end tests" section of docs/SETUP.md). Nothing here
// names a binary: a hard-coded path is a machine's fact, it is wrong on every
// other machine, and a launch failure about a missing file explains nothing.
//
// `PLAYWRIGHT_EXECUTABLE_PATH` is the one override, for a run that must drive a
// browser of its own (a system Chromium, a channel build). It is an escape hatch,
// not a default.
const EXECUTABLE_PATH = process.env.PLAYWRIGHT_EXECUTABLE_PATH

// The suite's model connection: `web/tests/nojae-test-settings.json`.
//
// It is **not moved and not copied**, and this is the fact FE-48 has to keep
// valid: `src/core/appdb` reads that exact path (`TEST_SETTINGS_DIR` is
// `("web", "tests")`) and `tests/test_appdb_test_fixture.py` pins the two
// spellings against each other, so the new tree reads the same file the old suite
// always did. After the promotion the fixture must still sit at
// `<install>/web/tests/nojae-test-settings.json`, or a suite run refuses here.
//
// It is **a store fixture, not a UI payload**, so its member names are the
// *column* names — one `server` object holding one `model` object, with no ids
// (the harness assigns both). It is the only connection a spec may use. The app
// never creates or writes it, and with the test switch on there is no fallback in
// either direction: a missing fixture must stop the suite here rather than look
// like an app bug — or, worse, silently reach the developer's own store and key.
//
// The specs name their own folders per request; this config names none. A
// scenario's workspace is the field on its requests, never this file's business.
const TEST_SETTINGS_FILE = join(REPO_ROOT, 'web', 'tests', 'nojae-test-settings.json')

if (!existsSync(TEST_SETTINGS_FILE)) {
  throw new Error(
    `E2E test settings file not found: ${TEST_SETTINGS_FILE}\n` +
      'It is the only model connection an e2e spec may use, and it is authored ' +
      'by hand — the app never creates it. It describes one server with one ' +
      'model, using the store\'s column names (see "Setting up tests for nojae" ' +
      'in docs/SETUP.md), and the stub model server this config starts answers ' +
      'the address it names.',
  )
}

// The fixture's own two values, read here rather than repeated, because they are
// the pair that has to match what the server under test resolves: the stub's
// address, which this config starts, and the model id it is advertised under.
// The stub serves **any** name it is asked for, so the model id never has to be
// kept in step by hand — but `/v1/models`, and the occupancy badge that reads it,
// answer the one `--model` is started with, so this starts that one.
const fixture = JSON.parse(readFileSync(TEST_SETTINGS_FILE, 'utf8')) as {
  server?: { url?: unknown; model?: { name?: unknown } }
}
const FAKE_MODEL = String(fixture.server?.model?.name ?? '')
const FAKE_SERVER: { host: string; port: number } = (() => {
  let found = { host: '127.0.0.1', port: Number.NaN }
  try {
    const parsed = new URL(String(fixture.server?.url ?? ''))
    found = { host: parsed.hostname, port: Number(parsed.port) }
  } catch {
    // Left as it is: the refusal below names the member, which is the whole answer.
  }
  if (!FAKE_MODEL || !Number.isInteger(found.port) || found.port <= 0) {
    throw new Error(
      `E2E test settings file ${TEST_SETTINGS_FILE} has no usable server.url / ` +
        'server.model.name. This config starts tools/openai_fake_server.py on the ' +
        'address the url names (host and port) and advertises it under that model ' +
        'id, so both have to be there before a spec runs.',
    )
  }
  return found
})()

// What the server under test is booted with, and nothing else.
//
// This used to be a `.env.test` the suite parsed. There are no app-level keys any
// more: the debug switch, the endpoint-wait pair and the port are **boot flags**
// on the command line, and the connector interpreter is the running interpreter.
// So the only configuration a suite may still pin through the environment is the
// three switches below, and they are written here rather than in a file because
// there is no per-machine value left to carry. `webServer.env` is applied last
// when Playwright spawns the server, so these beat anything a parent process (a
// running app's own process tree, an agent's shell) exported — and the debug
// switch and the wait's pair for a suite run stay the app's own defaults: off,
// 3 × 10 s, which is what they are on every machine that ever ran this suite.
//
// Hermetic by default, mirroring `tests/conftest.py` on the Python side: the
// endpoints stay live but no connector subprocess and no language server is
// spawned for a spec that does not ask for one. A spec that wants them starts its
// own server rather than loosening this globally.
//
// `NOJAE_TEST_SETTINGS` is the switch that puts the server under test in test
// mode: it never opens the install's `nojae.db`, creates a temporary store
// instead, and materialises the fixture above into it as rows, so no spec can
// reach the developer's live server and key.
const SERVER_ENV = {
  NOJAE_DISABLE_MCP: '1',
  NOJAE_DISABLE_LSP: '1',
  NOJAE_TEST_SETTINGS: '1',
}

// Playwright starts its `webServer` entries **before** it runs a registered
// `globalSetup`, so the build of the `dist` the preview serves has to be
// triggered here, where the config is evaluated. See `e2e/global-setup.ts`.
prepareRun()

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  // The app streams for as long as a model takes to answer, so the defaults
  // (5 s) are far too tight: an assertion here waits for a *stream*, not for a
  // DOM mutation. Timeouts only bound the wait — what makes a spec *deterministic*
  // is asserting on app state the stores own (an event count, a stream phase),
  // never on a sleep.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  // Specs share one global server, one settings store and its catalogues, so they
  // must not race each other's writes. Two tabs inside one spec are how the
  // two-tab run stays deterministic; two specs racing over one server would not
  // be.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    // The preview origin. `/api` reaches FastAPI through the proxy, so a spec
    // never names the API port, and a proxy that is not wired shows up as a failed
    // spec rather than as a second, untested path.
    baseURL: APP_ORIGIN,
    // Streaming UI is the hardest thing here to debug: the trace records which
    // SSE chunk arrived when.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 30_000,
    // Desktop browsers only — the app has no mobile layout, so a viewport matrix
    // would only add noise.
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // A path, not `channel` — channels name branded installs like "chrome".
        // The key is only present when the override is set: a key holding
        // `undefined` is not what the launcher means by "use my pinned browser".
        launchOptions: EXECUTABLE_PATH ? { executablePath: EXECUTABLE_PATH } : {},
      },
    },
  ],
  // Three servers, in the order they are started: the **stub model server** the
  // suite answers, then the API, then the UI in front of it. Playwright sets the
  // entries up in list order and takes them down in reverse, so the model is
  // already serving when the API boots, and the UI is gone before the API stops —
  // which is also the order in which a broken proxy becomes visible.
  webServer: [
    {
      // `tools/openai_fake_server.py` — an OpenAI-compatible stub, stdlib-only,
      // serving the address and the model id the fixture names. Started here
      // rather than left to the developer: with it, the suite needs no reachable
      // model, and a streamed reply has an exactly-known shape (word-sized
      // frames, a finish reason, a usage block), which is what lets a spec assert
      // on a stream instead of merely surviving one.
      //
      // `reuseExistingServer` is off **on purpose**, unlike the API below: the
      // stub is this harness's own process, so a foreign listener on its port
      // would answer specs with something the suite does not control. Playwright
      // names the URL when that happens.
      name: 'fake-model',
      command:
        `python tools/openai_fake_server.py --host ${FAKE_SERVER.host} ` +
        `--port ${FAKE_SERVER.port} --model ${FAKE_MODEL}`,
      cwd: '..',
      url: `http://${FAKE_SERVER.host}:${FAKE_SERVER.port}/v1/models`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // The API the specs talk to: `uvicorn`'s own command, not the `nojae`
      // console script, and that is the point — this parser carries no boot flag,
      // so the app under test runs on the same defaults an unflagged `nojae` boot
      // answers. The model endpoint itself arrives through the fixture above,
      // which the test switch turns into rows of a temporary store.
      //
      // It listens on its own port rather than being the origin the browser opens,
      // because FastAPI can only mount a frontend from `web/dist` until the
      // promotion. `reuseExistingServer` follows `web/`'s config: a developer may
      // have left this one running, and reusing it gets the same process with the
      // same switches — but never in CI.
      name: 'nojae-api',
      command: `python -m uvicorn src.api.server:app --host 127.0.0.1 --port ${API_PORT}`,
      cwd: '..',
      url: `${API_ORIGIN}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: SERVER_ENV,
    },
    {
      // The app under test: the built `web-next/dist`, served by Vite's own
      // preview server. That is what a production deployment looks like — not the
      // dev server, so nothing is transformed on the way and the bundle the specs
      // run is the bundle `npm run build` produced.
      //
      // `--strictPort` so a listener already on that port fails the run loudly
      // instead of quietly binding another one, which would leave the readiness
      // check below waiting on a URL nobody is serving.
      name: 'web-next',
      command: `npm run preview -- --host 127.0.0.1 --port ${APP_PORT} --strictPort`,
      url: `${APP_ORIGIN}/`,
      reuseExistingServer: false,
      timeout: 60_000,
      // The one value the preview needs from this file: where its `/api` proxy
      // points. `vite.config.ts` reads it and falls back to the dev default.
      env: { NOJAE_API_ORIGIN: API_ORIGIN },
    },
  ],
  // The scratch folders are removed once per run, here rather than in a spec's
  // `beforeAll`: a worker is started again after a failing test, so a file hook
  // runs a second time mid-file and would delete a folder a later test stands on.
  globalSetup: './e2e/scratch-folders',
  globalTeardown: './e2e/global-teardown.ts',
})
