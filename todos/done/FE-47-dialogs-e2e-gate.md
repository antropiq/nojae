# FE-47 — Phase 4 gate: the dialog e2e specs ported to `web-next/`

## Context

The last two of the 14 specs. With this task the whole e2e gate exists in
`web-next/`, which is what makes the cutover (FE-48) a promotion rather than a
leap. Phase 4's exit criteria are behavioural: every settings change is live the
moment it saves, only boot flags still need a restart, and the app-owned agent
cannot be drifted by any edit path.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §5 (the exit criteria),
§7 (the spec table: `04-agent-modes` guards the four agents, the pencil and the
model gate; `13-connector-wizard` guards the whole wizard flow), §7.1;
`docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (the agent bullet, verbatim); and
the current specs `web/e2e/04-agent-modes.spec.js`, `web/e2e/13-connector-wizard.spec.js`.

## Deliver

* `web-next/e2e/04-agent-modes.spec.ts` — the four agents in the composer's
  dropdown, the pencil opening the Agents dialog, the model gate (an agent with
  no model warns beside the pencil and cannot be sent to), the three verbs on the
  selected row, save-writes-one-row, and the dialog staying open.
* `web-next/e2e/13-connector-wizard.spec.ts` — the whole wizard flow: the two
  entry buttons, one dialog, three pages, the snippet copy, the install line
  landing in the composer as a draft.
* A Phase 4 sweep of the testid list: confirm `docs/frontend/TESTIDS.md` names
  every id the two specs use, and add the ones the dialogs introduced.
* Confirm the Phase 4 exit criterion that is not covered by a spec: change a
  setting and watch it land live in the composer and the tools dock, with only
  the boot flags still asking for a restart. Record what you checked in the
  commit body.

## Files touched

`web-next/e2e/{04-agent-modes,13-connector-wizard}.spec.ts`, `docs/frontend/TESTIDS.md`.

## Rules it must not break

* A spec is never deleted to make the suite pass; if an assertion no longer
  describes the app, record the decision in MIGRATION-PLAN §7.
* No Material class, no generated `Mui-` id, no `theme.css` class in a selector.
* Assert on app state and testids, never on a sleep.
* The specs use the suite's own model fixture and the stub model server; they
  must never reach a developer's live store or key.
* `web/e2e/` stays untouched.
* After this task, all 14 specs exist in `web-next/e2e/`. Count them and put the
  number in the commit body.

## Depends on

FE-10, FE-20, FE-23, FE-42, FE-43, FE-44, FE-45, FE-46.

## Done when

* `npm run test:e2e` in `web-next/` is green, with 14 spec files present.
* The app-owned agent survives every edit path the spec can reach, and the spec
  says which path it tried.
* `docs/frontend/TESTIDS.md` is up to date.
* One commit made, then this file moved to `todos/done/`.
