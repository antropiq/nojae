# FE-29 — Phase 2 gate: the WorkBench e2e specs ported to `web-next/`

## Context

Phase 2's exit criteria are behavioural and end-to-end: the WorkBench usable
against a real endpoint, the meters matching the old app, no oversized file, and
the Editor chunk not downloaded. ARCHITECTURE §3.4 rule 4 is explicit that the
streaming path is **verified by e2e, not by unit tests**. This task ports the
specs that cover the WorkBench surface, and rewrites the one spec whose
mechanism decision 3 removed.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §3 (the exit criteria),
§7 (the 14 specs, the rule that a spec is never deleted to make the suite pass,
and the paragraph on `05-workbench-focus`), §7.1 (the testid convention);
`docs/frontend/DESIGN-SYSTEM.md` §4.6 (the record of the intentional change);
and the current specs: `web/e2e/01-app-boot.spec.js`, `03-workspace-switch`,
`05-workbench-focus`, `09-workbench-message-copy`, `10-composer-enter-toggle`,
`11-two-tabs`, `12-staged-messages`.

## Deliver

Port, into `web-next/e2e/`, rewritten against the new tree with testids and
role+name queries (never a Pico class, never a `theme.css` class):

* `01-app-boot.spec.ts` — extend FE-10's version with the parts that now exist:
  the app bar stays quiet about a configured store, the tab's workspace is shown
  and editable, the idle meters render. Keep the current spec's discipline of
  reading the expected strings from `GET /api/config` and `GET /api/workspace`
  instead of hard-coding them.
* `03-workspace-switch.spec.ts` — the per-tab workspace and the no-URL rule.
* `05-workbench-focus.spec.ts` — **rewritten for the icon rule**: assert the
  behaviour (each mark is one `SvgIcon`, each state draws a different one, the
  mark's box is centred) instead of the font face and the ink advance. This is
  the intentional change §7 requires to be recorded; DESIGN-SYSTEM §4.6 is the
  record, and the commit body must say so.
* `09-workbench-message-copy.spec.ts` — the per-reply copy button, half-visible
  until hover.
* `10-composer-enter-toggle.spec.ts` — the Enter/Shift+Enter swap and its
  persistence.
* `11-two-tabs.spec.ts` — two tabs, two folders, one address.
* `12-staged-messages.spec.ts` — the staged strip as one turn, the six-image cap.

Add a chunk-graph check to the phase gate: after `npm run build`, confirm the
entry chunk does not pull the Editor chunk (ARCHITECTURE §9 says this check is
**manual at the end of the phase, not automated** — so record the result in the
commit body rather than writing a test for it).

## Files touched

`web-next/e2e/{01-app-boot,03-workspace-switch,05-workbench-focus,09-workbench-message-copy,10-composer-enter-toggle,11-two-tabs,12-staged-messages}.spec.ts`.

## Rules it must not break

* **A spec is never deleted to make the suite pass.** If a spec fails and the
  behaviour it guards was intentionally changed, that is a decision to record in
  MIGRATION-PLAN §7, not a test to remove.
* No Material class and no generated `Mui-` id in a selector (§7.1 rule 2).
* Assert on app state and testids, never on a sleep — the current config's
  comment on determinism is the rule.
* The specs drive the app through the DOM and must not care which framework
  produced it. Do not add React-specific hooks to them.
* `web/e2e/` stays untouched: the old suite still runs against `web/`.
* The six-image cap and the one-turn-one-connection contract are asserted, not
  approximated.

## Depends on

FE-10, FE-19, FE-20, FE-21, FE-22, FE-23, FE-24, FE-25, FE-26, FE-27, FE-28.

## Done when

* `npm run test:e2e` in `web-next/` is green with the stub model server.
* The WorkBench is usable end to end against the stub: send, stream, pause, stop,
  tool loop, reconnecting, restart conversation (MIGRATION-PLAN §3 exit
  criterion — say in the commit body which of these the specs cover and which
  are covered only by unit tests).
* The meters match the old app on the same conversation: run the same scenario
  against `web/` and `web-next/` and record the two figures in the commit body.
* The built entry chunk does not download the Editor chunk (recorded, not
  asserted).
* No file in `web-next/src` exceeds 1 000 lines.
* One commit made, then this file moved to `todos/done/`.
