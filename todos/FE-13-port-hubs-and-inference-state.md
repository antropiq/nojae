# FE-13 — Port the hub and inference-state domain rules to TypeScript

## Context

Last of the domain-rule group in Phase 1. `inference-state.js` is the app's
**only** copy of the list of phases that mean "a reply is in flight" — the app
bar, the tab glyph and the end-of-session chime all read it, and if two copies
drift the app goes quiet mid-turn. `chat-hubs.js` is the folded tools dock's
summary. Both are pure functions over state, and both are consumed by Phase 2.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §2; `docs/frontend/ARCHITECTURE.md` §2
(they land in `shared/domain/`) and §3.2 (the ten `register*` hooks disappear —
these pure predicates are how two slices share an answer without importing each
other); and the sources: `web/src/lib/inference-state.js` (read its header
comment in full — it explains why `reconnecting` belongs in the in-flight list),
`web/src/lib/chat-hubs.js`, `web/tests/chatHubs.test.js`.

## Deliver

* `web-next/src/shared/domain/inference-state.ts` — `PHASES_IN_FLIGHT`,
  `phaseInFlight`, `inferenceRunning`, with the phase values typed as a union
  that FE-21's chat store also uses, so a new phase cannot be added to one place
  and missed in the other.
* `web-next/src/shared/domain/chat-hubs.ts` — `mcpHasEntries`, `lspHasEntries`,
  `hubsSummary`, typed against the hub state shape.
* Ported tests: `web-next/tests/chatHubs.test.ts`, and a test for
  `inference-state` that asserts **every surface answers the same question for
  every phase** — that is what the current header comment promises and what the
  current suite checks.

## Files touched

`web-next/src/shared/domain/{inference-state,chat-hubs}.ts`,
`web-next/tests/{chatHubs,inferenceState}.test.ts`.

## Rules it must not break

* `PHASES_IN_FLIGHT` stays the app's **only** copy of that list. A component may
  not restate it (the app bar, the tab title, the chime all import it).
* `reconnecting` is in flight. Do not "optimise" it out.
* `chat-hubs.js` decides no geometry: a hub with no declared entry is a panel
  that says so, never one that disappears. Keep that in the docstring's spirit
  and let FE-26 implement it.
* `inferenceRunning` stays a pure function of the two states rather than
  importing stores — that is what keeps the dependency graph acyclic (the current
  comment says so, and it is the reason the old `register*` wiring is not needed).
* Phase 1 exit criteria: no React import in `shared/`, no `any`.

## Depends on

FE-01, FE-05, FE-11.

## Done when

* `npm run test` passes for the two suites.
* Adding a phase to the union without handling it makes a test or `tsc` fail
  (prove it, note it in the commit body).
* `npm run typecheck` and `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
