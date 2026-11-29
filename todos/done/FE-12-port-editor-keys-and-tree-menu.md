# FE-12 — Port the editor key and tree-menu domain rules to TypeScript

## Context

Second task of Phase 1. These three files decide what a keyboard shortcut means
in the Editor and what the tree's context menu offers — both are pure data
tables whose comments record the rules, and both are depended on by most of
Phase 3.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §2; and the sources with
their comments — `web/src/lib/editor-keys.js`, `web/src/lib/editor-facts.js`,
`web/src/lib/tree-menu.js` (its header states two rules: an item is *absent
rather than disabled-and-lying*, and a row with nothing to offer gets no menu at
all) — plus `web/tests/editorKeys.test.js` and `web/tests/editorFacts.test.js`.

## Deliver

* `web-next/src/shared/domain/editor-keys.ts`
* `web-next/src/shared/domain/editor-facts.ts`
* `web-next/src/shared/domain/tree-menu.ts`
* Ported tests: `web-next/tests/editorKeys.test.ts`,
  `web-next/tests/editorFacts.test.ts`,
  `web-next/tests/workspaceTreeMenu.test.ts` (the menu table's test lives in
  `web/tests/workspaceTreeMenu.test.js`, which mixes a mount — port the
  behavioural half only; the structural half, if any, becomes a lint rule or is
  dropped, per MIGRATION-PLAN §8).

Type the menu table so `scope` and `needs` are unions rather than free strings:
the table is data, and the point of typing it is that a new item cannot invent a
scope nobody handles.

## Files touched

`web-next/src/shared/domain/{editor-keys,editor-facts,tree-menu}.ts`,
`web-next/tests/{editorKeys,editorFacts,workspaceTreeMenu}.test.ts`.

## Rules it must not break

* `tree-menu.js`'s two rules are behaviour, not styling: keep "absent rather
  than disabled-and-lying", and keep "an empty list means do not open a menu".
* `tree-menu.js` deliberately holds **no path policy and no deny-list** — the
  write authority is the server's. Do not add one.
* Phase 1 exit criteria: no React import in `shared/`, no `any` except at a
  documented boundary.
* AGENTS.md: comments short, no plan references.

## Depends on

FE-01, FE-05, FE-11 (the shared/domain conventions are set there).

## Done when

* `npm run test` passes for the ported suites, same case count as the originals.
* `npm run typecheck` and `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
