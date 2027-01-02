# Bugs found

* `web/tests/composerSessionFile.test.tsx` did not typecheck: its `reloaded()` helper was typed
  `ChatMessage`, so `reply.interactions` was refused on the `UserMessage` half of the union. That
  broke `npm run build`, and the Playwright global setup runs the build — so **no** e2e spec could
  start. Fixed here by typing the helper `AssistantMessage`; the unit tests themselves were fine.