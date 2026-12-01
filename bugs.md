# Bugs

## The e2e suite could not run: its model fixture was missing (resolved)

`web/playwright.config.ts` refuses to load when `web/tests/nojae-test-settings.json`
is absent, and that file was not on disk anywhere in the tree:

```
Error: E2E test settings file not found: /Users/vgr/dev/nojae/web/tests/nojae-test-settings.json
```

The config itself says the file is authored by hand and that the app never creates
it, and it is the only model connection an e2e spec may use. It was tracked under
the old path (`git log` reaches it at `45e2228`), so it looks like it was dropped
during the `web-next/` → `web/` rename rather than deleted on purpose.

Consequence: no e2e spec could be run at all, including the geometry assertions for
the WorkBench caret column.

Reproduced while halving the caret marks (2026-12-01).
Restored from `HEAD` (`git checkout HEAD -- web/tests/nojae-test-settings.json`);
the committed content still satisfies the strict reader in
`src/core/appdb/fixture.py`.

## An empty memory bullet cannot be both exactly `#808080` and theme-token-resolved

The bullet row's one client-owned colour is its drawing rule: an *empty* bullet is
drawn gray whatever colour its row carries. The old tree spelled that gray as the
literal `#808080` — the same value the settings store seeds its rows with, and the
value `caps.defaultColor` answers with, so an empty bullet and a freshly-coloured
one were the same shade.

The no-literal rule (DESIGN-SYSTEM §8 item 3) forbids spelling it, and MUI's stock
palettes have no token at that value:

```
palette.grey[600]              -> #757575   (the nearest gray)
palette.grey[500]              -> #9e9e9e
palette.action.disabledBackground -> rgba(0, 0, 0, 0.12)
```

So the two rules cannot both hold exactly. The new tree's `bullet-rules.ts` keeps
the **theme token** (`grey[600]`) and the shade moved by a hair; the stored colour a
filled bullet is drawn with is unaffected, since it is data, and the number's
luminance rule is asked about the colour that is actually drawn, so it stays right
either way.

Consequence: an empty bullet is very slightly darker than the colour the store
seeds, and a palette refinement moves it. Fixing it means either a theme token at
`#808080` (a palette edit, out of this lot) or a literal (refused here).

Hit while porting the memory bullets (2026-12-01).

## An interrupted e2e run leaves the stub model server holding port 8199

`web/playwright.config.ts` starts `tools/openai_fake_server.py` with
`reuseExistingServer: false`, so a listener already on the fixture's port fails the
next run before a single spec executes:

```
Error: http://127.0.0.1:8199/v1/models is already used, make sure that nothing is
running on the port/url or set reuseExistingServer:true in config.webServer.
```

A stub left by a run that was interrupted (Ctrl+C, a crashed browser, a closed
terminal) is reparented to launchd — `ps` shows it with `PPID 1` — and keeps the
port indefinitely. `web/e2e/global-teardown.ts` removes the scratch workspace
folders but has no part in the stub's life, and no other script looks for one.

Consequence: after an interrupted run, every later e2e run refuses until the
developer finds and kills the stray process by hand.

## `tests/test_write_surface_isolation.py` scans `web/src` for files that no longer exist

Three guards in that file read the frontend as text and name the **Vue** tree:

| Test | Path it reads |
|---|---|
| `test_the_client_reads_readonly_as_data_never_as_a_reserved_id` | `web/src/components/AgentModesDialog.vue`, `web/src/composables/useAgentModes.js` |
| `test_the_install_hand_over_fills_the_composer_and_never_arms_it` | `WIZARD_CLIENT_FILES`, first entry `web/src/composables/useConnectorWizard.js` |
| `test_the_wizard_posts_are_named_nowhere_else_in_the_app` | the same list, plus a `.js`/`.vue` suffix filter over `web/src` |

The rewrite was promoted early (`web-next/` → `web/`, commit `e5e8cde`), so those
files are gone and the third test's suffix filter matches nothing:

```
FileNotFoundError: … /web/src/composables/useConnectorWizard.js
AssertionError: [] == ['web/src/composables/useConnectorWizard.js']
```

This is exactly the cutover break MIGRATION-PLAN §6.1 schedules for FE-48 — but
the promotion happened ahead of that task, so the Python suite has been red on
these three since then, and FE-46's own rule ("a second file naming the wizard's
posts would fail the scan at cutover") cannot be checked against a green baseline.

Consequence: the wizard's static shape guards (no write route, no composer arming
verb, one caller for the two posts) currently assert nothing. The dynamic halves
are covered by `tests/connectorWizard{Rules,Dialog,Buttons}.test.tsx`, which
assert the same three claims at runtime.

Reproduced while porting the connector wizard (2026-12-01). Not fixed here: the
re-point belongs to FE-48, in the same change as the promotion bookkeeping.

## The wizard's `searched` value is read by the client and shown nowhere

`GET /api/wizard/prepare` answers a readiness triple — `readiness`, `program` and
`searched` — and `searched` is the half the operator can act on: the folders the
lookup actually walked (`src/core/mcphub/process.py:searched_paths`, and
`tests/test_wizard_api.py:919` pins it as a **string**, not a list).

The client parses all three (`web/src/shared/api/schema/wizard.ts`) and stores the
answer, but no page renders `program` or `searched`. Page 2 shows the verdict
(`not installed`) and the install line; the *where it looked* half is dropped. The
old Vue dialog did not render them either, so this is inherited rather than
introduced — but the port re-confirmed it while checking the field's type.

Consequence: a `not installed` entry tells the user the program is missing without
saying where it was looked for, which is the part that distinguishes "not
installed" from "installed somewhere this entry's own `env.PATH` does not name".
Fixing it is a dialog change (a line beside the readiness pair), not a schema one.

Found while porting the connector wizard e2e spec (2026-12-01). Not fixed here.
