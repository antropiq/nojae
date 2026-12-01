# FE-46 — Connector wizard: catalogue, connection, scan, propose, prepare

## Context

The wizard is "Set me up!": two buttons open **one** three-page dialog
(choose → prepare → apply), and the family comes from the button that opened it
and is never a question. Its design rule is the one the settings composables
settled on: every enablement verdict, every tooltip and the dialog's one message
are answered by a plain function, and the component renders the answers — so a
rule cannot drift from the button that shows it, and an inert control always
explains itself.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §5 item 3 and the tests
it lists; `docs/frontend/ARCHITECTURE.md` §4 (`useConnectorWizard.js` 926 lines →
`store/wizard.ts` + `features/settings/ConnectorWizard/`);
`docs/frontend/API-CONTRACT.md` §2 (Connector wizard: the five endpoints, all
**install-scoped**); and the sources: `web/src/composables/useConnectorWizard.js`
(read the whole header — the rule-surface idiom, the three consequences it
states, and the "nothing here calls a hub, and nothing here arms or sends a chat
turn" boundary), `web/src/components/ConnectorWizardDialog.vue`, plus
`web/tests/connectorWizardDialog.test.js`, `connectorWizardButtons.test.js`,
`connectorWizardRules.test.js`.

## Deliver

* `web-next/src/store/wizard.ts` — the wizard's state and the five reads/writes
  (`/api/wizard/catalogue`, `/connection`, `/scan`, `/propose`, `/prepare`)
  through Query with the install-scoped keys.
* `web-next/src/features/settings/ConnectorWizard/` — the three pages, the two
  entry buttons (MCP and LSP), and the copy of the snippet / the install line.
* `web-next/src/shared/domain/wizard-rules.ts` — every enablement verdict, every
  tooltip and the dialog's one message, as plain functions. The components render
  answers; **no rule about what a control may do is written in the template**.
* The install line goes to the composer as a **draft and nothing else** — it is
  not sent, not staged, not armed.
* The dialog is mounted once for both tool panels and survives a tab switch (the
  current `App.vue` mounts it at the shell for that reason).
* Ported tests: `connectorWizardDialog.test.tsx`, `connectorWizardButtons.test.tsx`,
  `connectorWizardRules.test.ts`. Two of these are mixed files: port the
  behavioural half, and record what the structural half became (lint rule or
  deliberate drop) per MIGRATION-PLAN §8.

## Files touched

`web-next/src/store/wizard.ts`, `web-next/src/features/settings/ConnectorWizard/**`,
`web-next/src/shared/domain/wizard-rules.ts`,
`web-next/tests/{connectorWizardDialog,connectorWizardButtons,connectorWizardRules}.test.tsx`.

## Rules it must not break

* The wizard **never** writes a declaration file, starts or restarts a connector
  or a language server, installs a package, spawns the candidate, calls a hub, or
  arms/sends a chat turn. That boundary is stated in the current header and the
  Python suite guards the two posts that name the wizard's endpoints
  (`tests/test_write_surface_isolation.py`) — FE-48 re-points that scan, so a
  second file naming them would fail it at cutover.
* Two buttons, **one** dialog, three pages. Page 1's only difference is the
  source of candidates.
* An inert control always explains itself: its accessible name when live and its
  reason when not are one string moving as one.
* Install-scoped: a workspace change does not re-fetch the catalogue.
* Dialogs keep normal density; no Material class in a selector.
* No file over 1 000 lines — hence the store/domain/dialog split above.

## Depends on

FE-06, FE-26, FE-42.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* A test proves the wizard issues no hub call and no chat send on any page.
* Running the e2e spec `13-connector-wizard` against `web-next/` is **not** in
  this task's scope (FE-47 owns it) — but the unit suites must be green.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
