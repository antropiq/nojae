# FE-09 — `data-testid` convention written down, and the AppBar with the health indicator

## Context

Decision 6: the 14 Playwright specs are the non-regression gate, and a
`data-testid` convention is what lets them survive a rewrite that deletes every
class name they currently reach through. The convention **lands in Phase 0,
before any feature is written** (MIGRATION-PLAN §7). This task also puts the
first real UI in the shell: the AppBar, whose connection indicator is the only
thing that can be proven before Phase 2 exists.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §7 and §7.1 (the shape,
the four rules, the examples); `docs/frontend/DESIGN-SYSTEM.md` §1 "App-wide"
(the AppBar is always visible and carries navigation, indicators and controls)
and §4.1 (Material Icons, **Outlined** style, one style throughout);
`docs/frontend/API-CONTRACT.md` §2 (Health: `GET /api/health` — used by the
AppBar connection indicator); and `web/src/components/AppBar.vue` — read its
comments about what the indicator does and does not say (it answers the
store-level question, and says nothing about the selected agent).

## Deliver

* `docs/frontend/TESTIDS.md` — the convention written down for contributors: the
  shape `<feature>-<role>[-<qualifier>]`, the four rules of MIGRATION-PLAN §7.1,
  and the list of ids this shell already uses. Keep it short; it is a reference,
  not an essay.
* `web-next/src/features/shell/AppBar.tsx` — MUI `AppBar` + `Toolbar`, always
  visible, holding: the two view controls (the placeholder pair from FE-02
  becomes a real control with Material `Outlined` icons), the theme toggle from
  FE-03, and the connection indicator.
* The connection indicator as a TanStack Query read of `GET /api/health` through
  `shared/api/client.ts`, with a Zod schema for its payload in
  `shared/api/schema/`. It must reflect a backend that is up and a backend that
  is not.
* Apply `data-testid` to every element the shell exposes that a spec will act on
  or assert about: at minimum `appbar`, `tab-workbench`, `tab-editor`,
  `theme-toggle`, `connection-indicator`.
* A unit test per component with Testing Library + user-event, querying by role
  and by the testids — the same names the e2e specs will use.

## Files touched

`docs/frontend/TESTIDS.md`, `web-next/src/features/shell/AppBar.tsx` (and
siblings under `features/shell/`), `web-next/src/shared/api/schema/health.ts`,
`web-next/src/app/App.tsx`, `web-next/tests/appBar.test.tsx`.

## Rules it must not break

* MIGRATION-PLAN §7.1 rule 2: **never** a Material class in a testid or a
  selector — no `.MuiButton-root`, no generated `Mui-` id.
* Rule 3: prefer role + name; add a testid only where that is ambiguous. Do not
  spray attributes over markup that a role query already reaches.
* Rule 4: renaming a testid means editing the specs in the same change.
* Invariant 6: the tab controls set the session store field. No URL change, no
  router.
* Invariant 8: the AppBar does not unmount a view.
* DESIGN-SYSTEM §4.1: Material Icons, Outlined, one style. No Nerd glyph, no PUA
  character (invariant 11).
* Do not re-implement the store-level "no model configured" sentence in the bar
  while the store read does not exist yet — the health indicator is the shell's
  job; the store line arrives with FE-20/FE-42. If you keep both, keep the
  current app's separation of concerns and say why in a one-line comment.

## Depends on

FE-02, FE-03, FE-05, FE-06.

## Done when

* `docs/frontend/TESTIDS.md` exists and lists the ids the shell uses.
* With the backend running, the indicator shows connected; with it stopped, it
  shows disconnected — no reload needed.
* `npm run test` passes for the new component tests.
* `npm run lint` exits 0, and a Material class used as a selector in a test file
  is visible in review (the convention doc is the check here).
* One commit made, then this file moved to `todos/done/`.
