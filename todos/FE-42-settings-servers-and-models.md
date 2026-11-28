# FE-42 — Settings dialog: servers, models, inference properties, auto-save

## Context

Phase 4 is deliberately last: it is the lowest-risk surface, and putting it here
means the risky phases got the attention first (MIGRATION-PLAN §5). The Settings
dialog is also where the app's most important live-update promise is kept: every
settings change is live the moment it saves, and only boot flags still need a
restart.

Read before starting: `docs/FRONTEND-MIGRATION.md` §"Modal dialogs" (the Settings
dialog sets up servers, models and inference properties, and toggles MCP/LSP
connectors); `docs/frontend/MIGRATION-PLAN.md` §5 item 1 and its exit criteria;
`docs/frontend/ARCHITECTURE.md` §2 (`features/settings/SettingsDialog/`:
`ServersModels`, `Workspace`, `Boot flags`), §3.2 (`registerSettingsAutoSaveFlush`
becomes "a Query mutation with an `onMutate`; no registry"), §11 (a hard refusal
— revoked key, unknown model, malformed request — is one final error line, no
retry); `docs/frontend/API-CONTRACT.md` §2 (Servers and models: the eight
endpoints) and §5 (these are **install-scoped** keys — they do not change when the
folder changes); and the sources: `web/src/composables/useSettingsServers.js`
(842 lines → `store/settings.ts` + `features/settings/ServersModels/`, per
ARCHITECTURE §4), `web/src/components/SettingsDialog.vue`,
`web/src/components/ApiKeyField.vue`, plus `web/tests/settingsServersReadFailure.test.js`,
`web/tests/settingsAutoSave.test.js`.

## Deliver

* `web-next/src/store/settings.ts` + `web-next/src/features/settings/ServersModels/`
  — the split ARCHITECTURE §4 names. The servers/models list, the per-row form,
  the inference properties, and the add/save/delete mutations through Query with
  the install-scoped keys.
* Auto-save: the flush that today goes through `registerSettingsAutoSaveFlush`
  becomes a mutation with an `onMutate` optimistic update. No registry.
* `ApiKeyField.tsx` — the key field's show/hide and its "leave blank to keep"
  behaviour, as the current component has it.
* A read failure answered honestly: the dialog shows the server's sentence, and
  the transport retry rule from FE-06 applies (a read retries, a write does not).
* Every change is live the moment it saves — the reads that other surfaces cache
  are invalidated by the mutation, not by a manual reload.
* Ported tests: `settingsServersReadFailure.test.tsx`, `settingsAutoSave.test.tsx`.

## Files touched

`web-next/src/store/settings.ts`, `web-next/src/features/settings/ServersModels/**`,
`web-next/src/shared/api/schema/config.ts`,
`web-next/tests/{settingsServersReadFailure,settingsAutoSave}.test.tsx`.

## Rules it must not break

* Install-scoped keys: changing the workspace must **not** re-fetch the server
  list (API-CONTRACT §5).
* A hard refusal is one final error line, no retry. A transport failure retries;
  a `422` does not.
* The Settings dialog has **no section for the working location** — that lives in
  the AppBar (the current boot spec asserts its absence). Do not add it back.
* The MCP/LSP connector toggles in Settings are the install's activation; the
  WorkBench's hub toggles (FE-21/FE-26) are conversation-scoped and never
  persisted. Keep the two apart.
* Dialogs keep **normal** density (DESIGN-SYSTEM §2) — the dense surfaces are the
  tree, the tab strip, the tool panel and the status bar.
* No file over 1 000 lines.

## Depends on

FE-06, FE-19, FE-21.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* Changing a server or a model is visible in the composer's dropdown and in the
  occupancy badge without a reload (record what you checked in the commit body).
* A read failure shows the server's sentence and the retry rule is visible in a
  test.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
