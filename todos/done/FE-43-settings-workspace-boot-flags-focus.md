# FE-43 — Settings dialog: workspace note, boot flags, disclosure focus

## Context

The rest of the Settings dialog: the store-level message band (the one app-level
notice that replaced the per-workspace file blocks), the boot flags that still
need a restart, and the disclosure focus behaviour — an interaction principle
DESIGN-SYSTEM §7 says survives, with the implementation moving to MUI's focus
handling plus explicit `ref` management.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §5 item 1 and its exit
criteria ("every settings change is live the moment it saves, matching the
current app; only boot flags still need a restart");
`docs/frontend/DESIGN-SYSTEM.md` §1 App-wide, §7 (the settings disclosure focus
test asserts **where the caret lands** — that is an interaction principle and it
survives); `docs/frontend/ARCHITECTURE.md` §2 (`SettingsDialog/`: `Workspace`,
`Boot flags`); and the sources: `web/src/components/SettingsDialog.vue` (the
message band and the disclosure structure), `web/src/composables/useAppShell.js`
(the store state read and the config read), plus
`web/tests/settingsWorkspaceFileNote.test.js`, `web/tests/settingsDisclosureFocus.test.js`.

## Deliver

* `web-next/src/features/settings/SettingsDialog/Workspace.tsx` — the store-level
  question: is the store usable, and does it hold at least one model? The
  sentence for an unusable store is **the server's**, shown verbatim and
  translated nowhere, so a client can never print a path or a name the server did
  not give it. One message band at the bottom of the dialog, not a block above
  the fields.
* `BootFlags.tsx` — the flags that genuinely need a restart, labelled as such,
  beside the settings that do not.
* The disclosure sections with MUI's focus handling, and the caret landing where
  the current test says it lands.
* The dialog's open/close as local view state (ARCHITECTURE §3.3), mounted once
  at the shell so it survives a tab switch (the current `App.vue` mounts it
  outside `WorkBenchView` for exactly that reason).
* Ported tests: `settingsWorkspaceFileNote.test.tsx`,
  `settingsDisclosureFocus.test.tsx`.

## Files touched

`web-next/src/features/settings/SettingsDialog/**`,
`web-next/tests/{settingsWorkspaceFileNote,settingsDisclosureFocus}.test.tsx`.

## Rules it must not break

* The working location is **not** a settings row — it lives in the AppBar. The
  boot spec asserts its absence.
* The server's sentence is shown verbatim. No client-side paraphrase of a store
  path.
* Only boot flags need a restart; everything else is live on save (FE-42's
  mutation invalidation).
* The disclosure focus behaviour is an interaction principle: the caret's landing
  point is asserted, not left to chance.
* Dialogs keep normal density; no Material class in a selector.
* The dialog stays mounted across a tab switch (invariant 8).

## Depends on

FE-42.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* The disclosure focus test proves where the caret lands after opening a section.
* An unusable store's sentence in the dialog is byte-identical to the server's
  (drive it against the real backend and record the sentence in the commit body).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
