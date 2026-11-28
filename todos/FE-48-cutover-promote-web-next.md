# FE-48 — Cutover: promote `web-next/` to `web/`, and re-point the three Python scanners

## Context

Phase 5. This is the single change with the widest blast radius in the lot, and
the one MIGRATION-PLAN §6.1 says is easy to miss: three Python test files read
the frontend sources as text and hard-code the current shape of them, and they
**do not fail until the day `web-next/` becomes `web/`**. One of them fails
*vacuously* — it passes while checking nothing.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §6 (the seven items) and
§6.1 (the three files, what each assumes, and the three actions);
`docs/frontend/STACK.md` §8 (the removal list); `docs/frontend/DESIGN-SYSTEM.md`
§4.4 (the generator retires with the other two faces) and §8 (what "done" looks
like for the design); and the three scanners themselves:
`tests/test_file_icons.py`, `tests/test_write_surface_isolation.py`,
`tests/test_workspace_acceptance.py`.

## Deliver — in this order, in one change

1. **Delete `web/`** and promote `web-next/` to `web/`. The backend serves the
   SPA from `web/dist` (`WEB_DIST = PROJECT_ROOT / "web" / "dist"` in
   `src/api/server.py`), so the promotion must leave that path valid.
2. **Decision 3's deletions** (STACK §8, DESIGN-SYSTEM §4.4):
   `tools/nerd_icons.py`, `tests/test_file_icons.py`,
   `web/src/fonts/nerd-icons-*.woff2`, `web/src/fonts/nerd-ui-icons-*.woff2`.
   `web/src/fonts/nerd-fonts.css` carries only the four terminal faces.
   Confirm `OFL.txt` still sits beside the four files that remain and the root
   `NOTICE` still covers them.
3. **Re-point the two surviving scanners** (MIGRATION-PLAN §6.1 actions 1–3):
   * `tests/test_write_surface_isolation.py` — 22 literal `web/src/...` paths,
     the `.js`/`.vue`/`.css`/`.json` suffix filters, and exact expected file
     lists such as `["web/src/composables/useConnectorWizard.js"]`. Update the
     suffixes to `.ts`/`.tsx`, and re-check every expected-path literal against
     the target layout (ARCHITECTURE §2): they name composables and `.vue`
     components that now have different names.
   * `tests/test_workspace_acceptance.py` — `client_source_files()` filters to
     `.js` and `.vue` under `web/src`. Update the filter.
   * **Add a non-empty guard to every source-scanning helper**:
     `assert scanned, "the scan found nothing to scan"`. The pattern already
     exists at `tests/test_write_surface_isolation.py:726`; the other file lacks
     it. Without the guard, `test_no_browser_wide_storage_holds_a_tab_key`
     asserts an empty offender list and would **pass while checking nothing**.
   * Do not convert these scans to lint rules — they guard backend-facing
     invariants and reading source is arguably right for them (§6.1).
4. **Confirm the design exit criteria** (DESIGN-SYSTEM §8): no file in `web/src`
   contains the string `pico`; `theme.css` and `monaco-pico.css` are gone; the
   theme lives in `app/theme/`; no PUA code point anywhere in `web/src` outside
   the terminal font stack.
5. Move the suite's model fixture question: `src/core/appdb/fixture.py` pins
   `TEST_SETTINGS_DIR = ("web", "tests")` and
   `tests/test_appdb_test_fixture.py` pins that the two spellings agree. After
   the promotion the path is still `web/tests/nojae-test-settings.json` — verify
   it, and do not change the backend.
6. Update `web/playwright.config.*` and `web/vite.config.*` if the promotion left
   any path pointing at the old tree.

Do **not** touch `AGENTS.md` in this task — that is FE-49, and only as a flag.

## Files touched

`web/**` (the promotion), `tools/` (one deletion), `tests/test_file_icons.py`
(deleted), `tests/test_write_surface_isolation.py`,
`tests/test_workspace_acceptance.py`, `web/playwright.config.ts`,
`web/vite.config.ts`.

## Rules it must not break

* The Python suite must be **green and non-vacuous** after this change. A scan
  that finds nothing must fail, not pass.
* No backend change: the fixture path, the static mount and the routes stay as
  they are (MIGRATION-PLAN §10: backend changes are out of scope).
* The 14 e2e specs survive the promotion: they run against the promoted tree on
  the same port scheme.
* `NOTICE` and `OFL.txt` keep covering the four terminal font files.
* AGENTS.md: no file over 1 000 lines — including the two Python scanners you
  are editing, if they are near it.

## Depends on

FE-01 … FE-47. All of them.

## Done when

* `npm run build`, `npm run lint`, `npm run test`, `npm run test:e2e` all green
  in the promoted `web/` (MIGRATION-PLAN §6 exit criteria).
* `tsc --noEmit` covers `src`, `tests` and `e2e` — the number of files it checks
  is the cleanest measure of whether this effort succeeded. Record it in the
  commit body.
* No file in `web/src` exceeds 1 000 lines (`find web/src -name '*.ts*' -exec wc -l`
  and check the maximum).
* `pytest tests/test_write_surface_isolation.py tests/test_workspace_acceptance.py`
  passes, and each scanning helper's non-empty guard is proven to have teeth by
  temporarily breaking one filter and watching it fail. Say so in the commit body.
* `tests/test_file_icons.py` is gone, and the Python suite is one file shorter
  than it was.
* One commit made, then this file moved to `todos/done/`.
