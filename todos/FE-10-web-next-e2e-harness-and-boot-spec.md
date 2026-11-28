# FE-10 — `web-next/` e2e harness and the boot spec

## Context

The 14 Playwright specs are the non-regression gate (decision 6), and they are
the reason a rewrite this size is tractable. But the app under test is served by
FastAPI **from `web/dist` only** (`WEB_DIST = PROJECT_ROOT / "web" / "dist"` in
`src/api/server.py`), so before cutover the new tree cannot be driven through
FastAPI. This task builds the harness that drives `web-next/` while `web/` keeps
running its own specs.

Read before starting: `web/playwright.config.js` end to end — it is a carefully
argued file (dedicated port, the stub model server started first, the hermetic
env switches, why `reuseExistingServer` differs between the two servers);
`web/e2e/global-setup.js`; `docs/frontend/MIGRATION-PLAN.md` §7; and
`src/core/appdb/fixture.py`, which pins where the suite's model fixture lives
(`TEST_SETTINGS_DIR = ("web", "tests")`).

## Deliver

* `web-next/playwright.config.ts` — the same shape as `web/playwright.config.js`
  with two changes:
  - the app under test is **`vite preview` of `web-next/dist`** with
    `preview.proxy` for `/api` pointing at the FastAPI server (Vite 8's preview
    supports proxying; verify it and record what you used). The FastAPI server
    is started as its own `webServer` entry with the same hermetic env switches
    the current config sets (`NOJAE_DISABLE_MCP`, `NOJAE_DISABLE_LSP`,
    `NOJAE_TEST_SETTINGS`) and the same `uvicorn` command, so the API the specs
    hit is the real one.
  - a **different port** from `web/`'s e2e port, so both suites can run without
    fighting. Keep the `E2E_PORT`-style override.
  - the stub model server (`tools/openai_fake_server.py`) stays the first
    `webServer` entry, started on the address the fixture names.
* `web-next/e2e/global-setup.ts` — build `web-next/dist` (and check the pinned
  Chromium exists, as the current one does) instead of trusting a stale build.
* The suite's model fixture: the backend reads it from `web/tests/nojae-test-
  settings.json` and that path is pinned by `src/core/appdb/fixture.py` and by
  `tests/test_appdb_test_fixture.py`. **Do not move or copy it** — the new config
  reads the same file. Note this in the config's comments so FE-48 knows the
  path must stay valid after the promotion.
* `web-next/e2e/01-app-boot.spec.ts` — the first spec, rewritten against the new
  shell using the testids from FE-09 and role+name queries: the shell renders,
  the two tabs exist with WorkBench selected, the connection indicator reflects
  `/api/health`, and light/dark switch without a reload. Do not port assertions
  about features that do not exist yet (meters, the location field): those
  arrive with their own phase's gate task.
* `npm run test:e2e` wired in `web-next/package.json` (FE-01 already named the
  scripts; this task makes them run).

## Files touched

`web-next/playwright.config.ts`, `web-next/e2e/global-setup.ts`,
`web-next/e2e/global-teardown.ts`, `web-next/e2e/01-app-boot.spec.ts`,
`web-next/tsconfig.json` (the `e2e` include already exists from FE-01).

## Rules it must not break

* Ground rule 1: `web/`'s specs and config stay as they are. Both suites must
  pass independently.
* The fixture file is not moved, and the backend is not changed to find it
  elsewhere — that is a backend change, out of scope (MIGRATION-PLAN §10).
* Specs assert on app state and testids, never on a Material class
  (MIGRATION-PLAN §7.1 rule 2), and never on a sleep (the current config's
  comment on determinism is the rule).
* A spec is never deleted to make the suite pass (MIGRATION-PLAN §7).
* Keep the suite hermetic: no connector subprocess and no language server unless
  a spec asks for one.

## Depends on

FE-01, FE-02, FE-03, FE-06, FE-09.

## Done when

* `npm run build && npm run test:e2e` in `web-next/` passes with the stub model
  server and the real FastAPI server both started by the config.
* `cd web && npm run test:e2e` still passes unchanged — the old suite is
  untouched and on its own port.
* The boot spec fails loudly if the backend is down (prove the connection
  indicator assertion has teeth, and say so in the commit body).
* One commit made, then this file moved to `todos/done/`.
