# FE-27 — Session meters: clock, token rate, context occupancy

## Context

The meters describe **the conversation**, not one reply, and they outlive the
reply they describe. The subtle part is the wait rule: the clock excludes
endpoint waits while the turn's own span keeps them, and tok/s holds either way.
This is the invariant MIGRATION-PLAN §9 risk 3 names first — "an invariant that
was only in a comment".

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench ("The meters
describe the conversation, not one reply. The clock excludes endpoint waits; the
turn's span keeps them; tok/s holds either way") and §6 (tooltips on the meters
and the status bar); `docs/frontend/API-CONTRACT.md` §3.3 (the three frame
semantics: `took` vs `waited`, `done.decode` as the tok/s denominator,
`contextTokens` as the final round's occupancy); `docs/frontend/ARCHITECTURE.md`
§2 (`stats/`: `SessionClock`, `StatBadges`, `GaugeBar`); and the sources:
`web/src/composables/useSessionStats.js` (read the whole header — the figures
outlive the reply, `running` is emphasis only, nothing here owns state),
`web/src/components/SessionClock.vue`, `SessionStatBadges.vue`, `GaugeBar.vue`,
plus `web/tests/sessionStats.test.js`.

## Deliver

* `web-next/src/features/workbench/stats/SessionClock.tsx` — the elapsed clock,
  emphasised while an inference runs, never blanked when an answer lands.
* `StatBadges.tsx` — the token rate and the context occupancy badge. The
  occupancy figure is compared against the endpoint's `n_ctx`, which arrives
  **per model** from `/api/config`, so it is read off the model in view.
* `GaugeBar.tsx` — the occupancy gauge.
* `web-next/src/shared/domain/session-stats.ts` (or a store selector module) —
  the pure derivations: session elapsed, live token rate, the last turn's span
  caption. Keep them pure functions over store state so they are testable without
  rendering, exactly as the current composable is.
* `Tooltip`s on the meters (DESIGN-SYSTEM §6).
* Ported test: `sessionStats.test.ts` — same cases, same numbers.

## Files touched

`web-next/src/features/workbench/stats/**`,
`web-next/src/shared/domain/session-stats.ts`,
`web-next/tests/sessionStats.test.ts`.

## Rules it must not break

* Only `reset()` (Restart conversation) zeroes the meters. Nothing else does
  (DESIGN-SYSTEM §1).
* The clock **excludes** endpoint waits; the turn's own span **keeps** them;
  tok/s holds either way. Do not subtract `waited` from `took` — the backend
  comment is explicit that the two are read together, not netted.
* tok/s divides by `done.decode` (cumulative across tool rounds), never by
  `took - ttft`.
* The occupancy figure is the **final round's** `contextTokens`, not a sum.
* "Is anything running" is `inferenceRunning` (FE-13) — the meters, the tab
  glyph, the chime and the app bar's pill all read the same predicate.
* The meters keep advancing while the user looks at the other tab: they read
  store state, never the visible view (invariant 8).
* Colour by role only (FE-03): the occupancy gauge's warning band is a role, not
  a hex.

## Depends on

FE-13, FE-21, FE-22.

## Done when

* `npm run test` passes for `sessionStats.test.ts` with the same case count as
  the original.
* A test drives a turn with a `reconnecting` wait and asserts the clock excluded
  it while the turn's caption kept it (put the two numbers in the commit body).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
