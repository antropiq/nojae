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
