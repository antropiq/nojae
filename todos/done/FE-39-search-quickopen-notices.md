# FE-39 — Search, QuickOpen, and the notice stack

## Context

Three small surfaces that share one discipline: they answer for **the same file
set the tree shows** (the server applies the policy; the frontend never
re-derives it), and their results reach the editor through one reveal path. The
notice stack is the Editor's quiet answer channel — reserved for write refusals
(FE-38 keeps it that way).

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`search/`:
`SearchDialog`, `QuickOpenDialog`, `MoveDialog`; `notices` store), §6 (the
feature-boundary rule: only `store/` and `shared/` are shared);
`docs/frontend/DESIGN-SYSTEM.md` §6 (modal dialogs are MUI `Dialog`), §1 Editor;
`docs/frontend/API-CONTRACT.md` §2 (`GET /api/fs/search`, `GET /api/fs/files`);
and the sources: `web/src/composables/useWorkspaceSearch.js`,
`web/src/composables/useQuickOpen.js`, `web/src/composables/useEditorNotices.js`,
`web/src/components/SearchDialog.vue`, `QuickOpenDialog.vue`,
`EditorNoticeStack.vue`, `web/src/lib/fuzzy-match.js` (FE-11),
`web/src/lib/search-scope.js` (FE-11), plus `web/tests/quickOpenDialog.test.js`,
`searchDialog.test.js`, `useWorkspaceSearch.test.js`, `useQuickOpen.test.js`,
`useEditorNotices.test.js`, `editorRevealWiring.test.js`.

## Deliver

* `web-next/src/features/editor/search/SearchDialog.tsx` — the search dialog:
  the scope control from `shared/domain/search-scope.ts`, results for the same
  file set the tree lists, and a result selecting a file that opens it and
  reveals the match.
* `web-next/src/features/editor/search/QuickOpenDialog.tsx` — fuzzy open over
  `GET /api/fs/files`, using the ported `fuzzy-match`, with the keyboard
  behaviour the current dialog has.
* The **reveal path**: one queue from the search composable to the editor
  surface's exposed method, and the clamp/decision living in one place (the
  current split is `editorRevealWiring` for the wiring and `monacoRevealClamp`
  for the decision). Keep that split.
* `web-next/src/features/editor/notices/NoticeStack.tsx` — the queue and the
  dismissal behaviour (FE-30's store owns the state; DESIGN-SYSTEM §6: the
  behaviour is a principle, the look is not).
* Testids: `search-dialog`, `quick-open`, `notice-stack`, per
  `docs/frontend/TESTIDS.md`.
* Ported tests: `quickOpenDialog.test.tsx`, `searchDialog.test.tsx`,
  `workspaceSearch.test.ts`, `quickOpen.test.ts`, `editorRevealWiring.test.tsx`.
  (`useEditorNotices` was ported in FE-30 — do not duplicate it.)

## Files touched

`web-next/src/features/editor/search/**`, `web-next/src/features/editor/notices/**`,
`web-next/tests/{quickOpenDialog,searchDialog,workspaceSearch,quickOpen,editorRevealWiring}.test.tsx`.

## Rules it must not break

* Search answers for **the same file set as the tree** — the server's policy is
  the only filter. No client-side deny-list, no second path policy.
* The reveal queue is cleared once consumed, and the clamp decision stays in one
  function (the current `monacoRevealClamp` test is its home).
* `EditorNoticeStack` stays reserved for write refusals: diagnostics reads never
  push a notice (FE-38).
* Both dialogs are local view state for "is it open" (ARCHITECTURE §3.3); their
  *results* are server state through Query with the workspace-scoped key.
* The dialogs live inside the lazy Editor subtree (invariant 7) — they must not
  pull Monaco into the WorkBench chunk.
* No Material class selectors; no colour literal.

## Depends on

FE-11, FE-30, FE-35.

## Done when

* `npm run test` passes for the five ported suites, same case count as the
  originals.
* A test proves a search result reveals the match in the open buffer, and that
  the reveal queue is emptied.
* QuickOpen's result set matches what the tree can reach for the same query
  (spot-check against a real workspace and record it in the commit body).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
