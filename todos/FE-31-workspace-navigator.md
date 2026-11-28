# FE-31 — Workspace navigator: `x-tree-view`, virtualisation, SVG icons

## Context

The Editor's left side. The hand-rolled `WorkspaceTreeItem.vue` is replaced by
`@mui/x-tree-view` (STACK §1: "MIT package, virtualisation built in"), and the
tree's ~100 file-type marks become the SVG resolver FE-18 built. The tree's
*state* rules are unchanged and are stated at the top of the current composable:
lazy per-directory listing cached by path, a new working location forgetting the
whole tree, and **the subject of every tree command being the focused row**, not
the selected one.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`features/editor/tree/`:
`WorkspaceNavigator`, `TreeItem`, `TreeDialogs`, context menu), §5 invariants 5
and 8; `docs/frontend/STACK.md` §1 (`@mui/x-tree-view` replaces
`WorkspaceTreeItem.vue` + the hand-rolled tree); `docs/frontend/DESIGN-SYSTEM.md`
§4.3 (the tree's icons are SVG), §6 (the workspace tree is `SimpleTreeView` with
virtualisation), §7 (the tree's keyboard navigation comes from `x-tree-view` for
free — **do not re-implement it**), §1 Editor; and the sources:
`web/src/composables/useWorkspaceTree.js` (read the whole header),
`web/src/components/WorkspaceNavigator.vue`, `web/src/components/WorkspaceTreeItem.vue`,
plus `web/tests/workspaceTreeMenu.test.js`, `web/tests/useWorkspaceTreeCreate.test.js`,
`web/tests/editorTabTreeRefresh.test.js`.

## Deliver

* `web-next/src/store/tree.ts` — the opened branches, the focus, the selection,
  the inline-edit state (`create` / `rename` modes), and the batch fields
  (`marked` / `markAnchor`) kept **separate** from `selected`.
  `commandTarget()` is the one answer to "which row does a command act on".
* `web-next/src/features/editor/tree/WorkspaceNavigator.tsx` — `SimpleTreeView`
  with virtualisation, one `GET /api/fs/tree` per directory on first expand,
  cached by path, `refresh()` dropping every cache entry and re-listing what is
  on screen, `refreshBranch(path)` re-listing exactly one folder, and a new
  working location forgetting the whole tree (that is the query-key change from
  FE-19, not a manual `reRoot` registry).
* `TreeItem.tsx` — the row: the SVG icon from FE-18, `aria-hidden` on the icon,
  the name, and the git badge slot (FE-33 fills it).
* The context menu built from `shared/domain/tree-menu.ts` (FE-12): the table
  decides what exists for a row, and an empty list means do not open a menu.
* `TreeNameInput.tsx` — the inline name input, with the shape check the current
  create/rename composables do and **no copy of the server's deny-list**: whether
  a name is protected is the server's rule and arrives as a refusal.
* The tree state survives a tab switch (invariant 8).
* Ported tests: `workspaceTreeMenu.test.ts` (behavioural half),
  `useWorkspaceTreeCreate.test.ts`, `editorTabTreeRefresh.test.ts`.

## Files touched

`web-next/src/store/tree.ts`, `web-next/src/features/editor/tree/**`,
`web-next/tests/{workspaceTreeMenu,workspaceTreeCreate,editorTabTreeRefresh}.test.tsx`.

## Rules it must not break

* `commandTarget()` (the focused row) and `selected` (the pane should open this
  file) stay separate. The chords, the context menu and the row actions all ask
  the one question.
* `marked` holds **file** rows only — a folder row is refused entry by
  construction, which is what keeps a batch safe to move. Marking opens nothing
  and closes nothing.
* Paths are workspace-relative (`""` is the root) and the server applies the
  policy: a denied file is simply absent from the payload. No client-side
  deny-list.
* The tree's reads carry the workspace through the FE-06 key (invariant 5).
* Icons are SVG: no PUA code point (invariant 11), and the icon payload stays at
  the size FE-08 measured.
* Do not re-implement keyboard navigation — `x-tree-view` provides it.
* Density: the tree is one of the four surfaces DESIGN-SYSTEM §2 says is denser
  than Material default.
* No file over 1 000 lines.

## Depends on

FE-12, FE-18, FE-30.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* Expanding a large folder stays responsive (virtualisation is on — record the
  rendered row count for a large directory in the commit body).
* A tab switch preserves expansion, focus and selection.
* `npm run typecheck`, `npm run lint` exit 0, and the PUA rule is green on the
  tree.
* One commit made, then this file moved to `todos/done/`.
