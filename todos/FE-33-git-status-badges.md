# FE-33 — Git status badges and the tree's diff affordance

## Context

The tree's second decoration: which files of the working location are unstaged,
and which of those have a committed side to diff against. One request for the
whole work tree, never one per row — and a *failed* git query kept apart from the
empty answer, because "nothing changed" and "git could not run" must not blur.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`features/editor/git/`:
status badges), §5 invariant 5; `docs/frontend/DESIGN-SYSTEM.md` §1 Editor,
§2.1 (`success` for a clean git status), §2 (density: the tree is a dense
surface); `docs/frontend/API-CONTRACT.md` §2 (`GET /api/fs/status`,
`GET /api/fs/diff`); and the sources: `web/src/composables/useGitStatus.js`
(read the header: the server decides what "unstaged" means and applies the
connector path policy, so this module only indexes what it is given; `comparable`
is the flag the context menu keys on), plus
`web/tests/useEditorStatus.test.js` if it covers status, and the menu cases in
`web/tests/workspaceTreeMenu.test.js`.

## Deliver

* `web-next/src/features/editor/git/StatusBadges.tsx` — the row badge, colour by
  role (`success` for clean, `warning`/`error` only where the current app uses
  them — check `web/src/components/WorkspaceTreeItem.vue` before deciding), and
  the truncated-listing hint.
* A query for `GET /api/fs/status` through the FE-06 workspace-scoped key, with a
  Zod schema, plus the `path → entry` index the current composable builds (a
  linear scan of a 5 000-entry list per row per paint is the cost that index
  exists to avoid).
* The `repo: false` case (a working location that is not a git repository answers
  with no entries) and the `error` case, kept distinct.
* The `comparable` flag driving the context menu's *View diff…* item — an
  untracked or newly added file is marked but has nothing to diff, so the item is
  **absent**, not disabled (FE-12's rule).
* A failure is a decoration: it never blocks the tree.

## Files touched

`web-next/src/features/editor/git/**`, `web-next/src/shared/api/schema/fs.ts`
(extend it), `web-next/tests/editorGitBadges.test.tsx`.

## Rules it must not break

* One request for the whole work tree. Never one per row.
* The server owns the meaning of "unstaged" and the path policy; the frontend
  only indexes what it is given. Do not add a client-side git interpretation.
* `error` and "no entries" stay distinguishable.
* A git failure never blocks the tree, and never blocks opening a file.
* The diff affordance is absent when there is no committed side.
* Colour by role only; no hex outside `app/theme/`.
* Icons are Material `Outlined` SVG; no PUA code point (invariant 11).

## Depends on

FE-30, FE-31, FE-32.

## Done when

* `npm run test` passes for the new suite, and the menu cases still pass.
* A test proves one status request serves a tree of many rows (count the
  requests), and that `error` renders differently from "clean".
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
