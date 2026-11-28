# FE-25 — Reasoning panel, caret column, and the WorkBench layout

## Context

The left column and the thin column between the two. The layout is not styling:
it is a state machine with three values on one axis and two persistence rules
that were chosen deliberately. The reasoning panel is also the surface where the
coalescing buffer (FE-15) and the window (FE-15) pay for themselves.

Read before starting: `docs/FRONTEND-MIGRATION.md` §"The workbench page" (the
left column holds a reasoning output panel and a tools panel; between the
columns there is a caret column with action buttons to toggle the reasoning
panel); `docs/frontend/ARCHITECTURE.md` §2 (`reasoning/`: `ReasoningPanel`,
`ReasoningLine`), §3.4 rule 3 (the reasoning panel keeps its own window), §6;
`docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (two columns with a caret column
between them that toggles the left column) and §6 (`Stack` + a splitter hook,
widths in the session store); and the sources:
`web/src/composables/useChatLayout.js` — read the whole header: the two
splitters, the three focus values, why `conversation` persists and `reasoning`
deliberately does not, the dock minimums and the 160 px timeline floor — plus
`web/src/components/WorkBenchView.vue`, `web/tests/useChatLayoutFocus.test.js`.

## Deliver

* `web-next/src/features/workbench/reasoning/ReasoningPanel.tsx` and
  `ReasoningLine.tsx` — the thinking timeline, fed by the coalescing buffer,
  windowed by the reasoning-window helper (keep the tail, drop the head), with
  the Live View toggle's two behaviours: on paints only what the panel's box can
  hold, off keeps every line — and the flows stay in the block text, so a save
  or a copy never loses bytes.
* `web-next/src/features/workbench/WorkBenchView.tsx` — the two-column shell:
  left column (reasoning + tools), the caret column, right column (conversation
  + composer). Both columns stay mounted; the caret column toggles the left one.
* The caret column with its focus controls, and the layout state machine:
  `normal | reasoning | conversation` — three values on one axis, so "both at
  once, screen empty" cannot be represented.
* Persistence, exactly as the current code reasons it: the conversation-focused
  preference persists, the reasoning-focused one **does not** (reloading into it
  would boot the app with no composer — a screen with no way to speak to the
  model), and the dock fold persists as a flag, not a size. A dragged dock and a
  dragged composer come back exactly as they were left.
* The splitter wiring from FE-16, with widths in the session store.
* Ported tests: `useChatLayoutFocus.test.tsx` (behavioural half).

## Files touched

`web-next/src/features/workbench/WorkBenchView.tsx`,
`web-next/src/features/workbench/reasoning/**`,
`web-next/src/features/workbench/caret/**` (or a sibling of your choosing under
`features/workbench/`), `web-next/src/store/session.ts` (layout fields),
`web-next/tests/chatLayoutFocus.test.tsx`.

## Rules it must not break

* The three focus values stay one axis. Do not model them as two booleans.
* The persistence asymmetry above is a decision, not an oversight. Keep it and
  keep the reason in a one-line comment.
* The dock minimums and the timeline floor are numbers with a stated derivation;
  keep them, and keep the derivation reachable (the current comment is the only
  record of why 200 px).
* Invariant 8: the caret column hides a column, it never unmounts a view.
* The reasoning panel's window and buffer come from FE-15 — do not re-implement
  coalescing in the component (ARCHITECTURE §3.4 rule 1).
* The "Thinking…" caption is suppressed, not reworded, while an endpoint wait is
  in progress — the composer's strip already carries the one line naming the
  wait. Two sentences for one fact is the drift.
* No Material class selectors; testids per `docs/frontend/TESTIDS.md`.

## Depends on

FE-15, FE-16, FE-19, FE-21, FE-22.

## Done when

* `npm run test` passes for the ported layout suite.
* In a browser: the caret column toggles the left column, dragging either
  splitter survives a reload, and reloading never lands in the reasoning-only
  focus.
* A long reasoning stream does not grow the DOM beyond the window's bound
  (state the observed node count in the commit body).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
