# FE-45 — Prompt helpers: the memory bullets and the registration dialog

## Context

The coloured bullets above the composer. They are rows of `nojae.db`, so they are
the **same in every workspace** — an install-scoped read. A row is a bullet, so
there is no slot count to mirror, and the character cap arrives in the read's
`caps` rather than being spelled in the client.

Read before starting: `docs/FRONTEND-MIGRATION.md` §"The workbench page" (the set
of interaction UI elements to drive the agentic tasks, the memory bullets);
`docs/frontend/MIGRATION-PLAN.md` §5 item 4 (the registration memory dialog and
the memory bullets) and the tests it lists; `docs/frontend/ARCHITECTURE.md` §2
(`composer/MemoryBullets`); `docs/frontend/API-CONTRACT.md` §2 (Prompt helpers:
the four endpoints) and §5 (install-scoped); `docs/frontend/DESIGN-SYSTEM.md`
§2.1 (colour by role, so a later palette refinement is a theme edit); and the
sources: `web/src/composables/usePromptHelpers.js` (read its header, including
the one colour it names and why), `web/src/components/MemoryBullets.vue`,
`web/src/components/RegistrationMemoryDlg.vue`, plus `web/tests/promptHelpers.test.js`.

## Deliver

* `web-next/src/store/prompt-helpers.ts` — the rows from
  `GET /api/prompt-helpers` in the store's insertion order, the `caps`
  (`contentMaxChars`, `defaultColor`), and the add/save/delete mutations through
  Query with the **install-scoped** key.
* `web-next/src/features/workbench/composer/MemoryBullets.tsx` — the bullet row:
  the number, the colour, the tooltip preview cap (the full text stays in the
  store), and a click appending to the draft and focusing it (FE-23's `ref`
  registry, not a global one).
* `RegistrationMemoryDlg.tsx` — the dialog opened by a clicked bullet, addressed
  by the store's **id** (`null` id = closed), never by an index.
* The bullets are refreshed when the WorkBench tab is entered (the current
  `WorkBenchView` watch), because they may have been edited meanwhile.
* Ported test: `promptHelpers.test.tsx`.

## Files touched

`web-next/src/store/prompt-helpers.ts`,
`web-next/src/features/workbench/composer/MemoryBullets.tsx`,
`web-next/src/features/workbench/composer/RegistrationMemoryDlg.tsx`,
`web-next/src/shared/api/schema/promptHelpers.ts`,
`web-next/tests/promptHelpers.test.tsx`.

## Rules it must not break

* No cap is spelled in the client: `contentMaxChars` and `defaultColor` come from
  the read's `caps`.
* The bullets are install-scoped: a workspace change must not re-fetch or
  re-key them (API-CONTRACT §5).
* A fresh install's bullets were seeded into the store; they are never invented
  in the frontend.
* Colour: the bullet's own colour is **store data** (the user chose it), so it is
  not a theme role — but the "an empty bullet is drawn gray" rule is the client's
  drawing rule and must resolve through a theme token, not a hex literal
  (DESIGN-SYSTEM §8 item 3). If keeping the current behaviour and the no-literal
  rule genuinely conflict, record the tension in `bugs.md` rather than fixing the
  spec.
* The number's contrast against the bullet background (the current luminance
  rule) is behaviour: keep it, and keep it in a pure function with a test.
* The dialog's open state is local view state (ARCHITECTURE §3.3).

## Depends on

FE-06, FE-23.

## Done when

* `npm run test` passes for the ported suite, same case count as the original.
* A test proves the cap comes from `caps` and that an over-long edit is refused
  as you type.
* A bullet click appends to the draft and focuses the textarea.
* `grep -rn "808080" web-next/src` finds no colour literal (or the tension is
  recorded in `bugs.md`); say which in the commit body.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
