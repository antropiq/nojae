# FE-41 — Phase 3 gate: the Editor e2e specs ported to `web-next/`

## Context

Phase 3's exit criteria are structural and behavioural, and only a browser can
show them: both tabs mounted at once with buffers, tree state and a **live
terminal session** surviving a switch; the status bar's three diagnostic states
distinguishable and honest; writes refused while a reply streams; Monaco and
xterm loading only inside the lazy subtree. Specs `02`, `08` and `14` are the net
MIGRATION-PLAN §9 risk 5 names for Monaco and xterm regressions.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §4 (the exit criteria),
§7 (the spec table and the never-delete rule), §7.1; `docs/frontend/ARCHITECTURE.md`
§8 (both views stay mounted — "the single easiest way to break the app during the
port"), §9 (code splitting; the chunk check is manual); and the current specs:
`web/e2e/02-editor-write.spec.js`, `06-tree-search.spec.js`, `07-quick-open.spec.js`,
`08-editor-lsp.spec.js`, `14-editor-diagnostics.spec.js`.

## Deliver

Port into `web-next/e2e/`, rewritten against testids and role+name queries:

* `02-editor-write.spec.ts` — the write path, and that it is browser-only.
* `06-tree-search.spec.ts` — search answering for the same file set as the tree.
* `07-quick-open.spec.ts` — fuzzy open.
* `08-editor-lsp.spec.ts` — definition, hover, references, and the shared-server
  rule (a server off in the Tools panel is a dead `Ctrl`+click here).
* `14-editor-diagnostics.spec.ts` — the honest status bar and the underlines.

Add the two Phase 3 checks the plan says are observed, not asserted, and record
them in the commit body:

* both tabs mounted at once, and switching preserves buffers, tree state and the
  **running** terminal session (the pid before and after the switch);
* Monaco and xterm load only inside the lazy subtree — read the built chunk
  graph after `npm run build`.

## Files touched

`web-next/e2e/{02-editor-write,06-tree-search,07-quick-open,08-editor-lsp,14-editor-diagnostics}.spec.ts`.

## Rules it must not break

* A spec is never deleted to make the suite pass. If an assertion no longer
  describes the app, that is a decision to record in MIGRATION-PLAN §7.
* No Material class, no generated `Mui-` id, no `theme.css` class in a selector.
* Assert on app state, never on a sleep.
* The specs drive the app through the DOM: they must not reach into a store or a
  React internal.
* `web/e2e/` stays untouched.
* The terminal-session-preservation check must assert the shell is the **same
  process**, not merely that a shell is present.

## Depends on

FE-10, FE-29, FE-30, FE-31, FE-32, FE-33, FE-34, FE-35, FE-36, FE-37, FE-38,
FE-39, FE-40.

## Done when

* `npm run test:e2e` in `web-next/` is green.
* The five specs cover the Phase 3 exit criteria; say in the commit body which
  criterion each one carries.
* The terminal session survives a WorkBench round-trip, with the pid recorded.
* The chunk graph shows Monaco and xterm only in the lazy Editor chunk.
* No file in `web-next/src` exceeds 1 000 lines.
* One commit made, then this file moved to `todos/done/`.
