# FE-11 — Port the matching and location domain rules to TypeScript

## Context

Phase 1 starts here. The 22 `web/src/lib/*.js` files are 1 986 lines of pure
functions with no Vue in them — the only genuinely portable code in the frontend,
and the trust base for everything after. This task takes the first three.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §2 (the phase, the group
table, the exit criteria); `docs/frontend/ARCHITECTURE.md` §2 (they land in
`shared/domain/`); and the three source files plus their tests:
`web/src/lib/fuzzy-match.js`, `web/src/lib/path-location-policy.js`,
`web/src/lib/search-scope.js`, `web/tests/fuzzy-match.test.js`,
`web/tests/pathLocationPolicy.test.js`, `web/tests/searchScope.test.js`.

## Deliver

* `web-next/src/shared/domain/fuzzy-match.ts`
* `web-next/src/shared/domain/path-location-policy.ts`
* `web-next/src/shared/domain/search-scope.ts`

Ported, not re-invented: same exported names, same behaviour, same edge cases.
Add types where the JS left them implicit; `noUncheckedIndexedAccess` is on, so
indexed access needs narrowing — do that with real checks, not with `!`.

* Port the three test files to `web-next/tests/` as `.test.ts`. They test pure
  functions, so the framework does not appear in them (MIGRATION-PLAN §2 says
  they port almost unchanged). Keep every case; do not trim a suite because it
  looks redundant.

## Files touched

`web-next/src/shared/domain/{fuzzy-match,path-location-policy,search-scope}.ts`,
`web-next/tests/{fuzzy-match,pathLocationPolicy,searchScope}.test.ts`.

## Rules it must not break

* Phase 1 exit criteria: `shared/` has **no React import anywhere**, and **no
  `any` in `shared/` except at a documented boundary**.
* `path-location-policy` answers "where is this path" for the UI in the server's
  terms; the *authority* on whether a path may be written stays with the backend
  (see the comment at the top of `web/src/lib/tree-menu.js`). Do not add a
  client-side deny-list.
* AGENTS.md: comments short and clarifying only, never referencing a plan, a
  task or a chapter.
* Do not touch `web/`.

## Depends on

FE-01, FE-05.

## Done when

* `npm run test` passes for the three ported suites, with the same number of
  cases as the originals (count them and put the number in the commit body).
* `npm run typecheck` and `npm run lint` exit 0.
* `grep -n "any" web-next/src/shared/domain/*.ts` shows no untyped escape.
* One commit made, then this file moved to `todos/done/`.
