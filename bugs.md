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
