# FE-32 — Tree commands: create, rename, delete, move-batch, and the chords

## Context

The four mutations, and the keyboard chords that reach them. Today the chords go
through four registries (`registerCreateChord`, `registerDeleteChord`,
`registerRenameChord`, `registerRefreshChord`); ARCHITECTURE §3.2 replaces all
four with "one editor command slice, dispatched by the key handler". The
behavioural contract is precise: `Ctrl`+click multi-select, right-click, *Move
to…*, **one request**, and an open file keeps its tab and its unsaved edits at
the new path.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`features/editor/tree/`:
create, rename, move, delete), §3.2 (the registry table), §4 (the
`useEditorFiles.js` split), §5 invariant 4; `docs/frontend/DESIGN-SYSTEM.md` §1
Editor (nothing is destroyed: deletes go to `.nojae/trash/` for 30 days; the
`Ctrl`+click / *Move to…* / one-request / tab-survives-the-move rule);
`docs/frontend/API-CONTRACT.md` §2 (`POST /api/fs/create`, `DELETE /api/fs/file`,
`POST /api/fs/rename`, `POST /api/fs/move-batch`); and the sources:
`web/src/composables/useEditorCreate.js`, `useEditorRename.js`, `useEditorMove.js`,
the create/rename/delete/move half of `web/src/composables/useEditorFiles.js`,
`web/src/components/EditorTreeDialogs.vue`, `web/src/components/EditorMoveDialog.vue`,
plus `web/tests/useWorkspaceTreeCommands.test.js`, `web/tests/useEditorMove.test.js`,
`web/tests/useEditorRename.test.js`, `web/tests/editorChordWiring.test.js`,
`web/tests/editorMoveDialog.test.js`.

## Deliver

* `web-next/src/features/editor/tree/TreeDialogs.tsx` — the create/rename inline
  input wiring, the delete confirmation, and the move dialog.
* `web-next/src/features/editor/tree/MoveDialog.tsx` — `Ctrl`+click
  multi-select, right-click, *Move to…*, and **one** request per move
  (`POST /api/fs/move-batch`).
* `web-next/src/store/editor-commands.ts` (or the command slice inside
  `store/editor.ts`) — the four chords dispatched by one key handler. No
  registry, no `register*` call that can be forgotten.
* The mutations are Query **mutations** with the FE-06 keys, invalidating exactly
  the branch that changed (`refreshBranch`) and nothing wider.
* A moved file that is open keeps its tab, its buffer and its unsaved edits at
  the new path.
* A delete goes to `.nojae/trash/` — the server does that; the frontend's job is
  the confirmation copy and the refresh, not a second deletion path.
* Ported tests: `useWorkspaceTreeCommands.test.ts`, `useEditorMove.test.ts`,
  `useEditorRename.test.ts`, `editorChordWiring.test.ts` (behavioural half — its
  structural half is the "no registry" fact, which is now a lint rule or a
  deliberate drop, per MIGRATION-PLAN §8), `editorMoveDialog.test.ts`.

## Files touched

`web-next/src/features/editor/tree/{TreeDialogs,MoveDialog}.tsx` (and siblings),
`web-next/src/store/editor-commands.ts`,
`web-next/tests/{workspaceTreeCommands,editorMove,editorRename,editorChordWiring,editorMoveDialog}.test.tsx`.

## Rules it must not break

* Invariant 4: these writes are browser-only, and refused while a reply streams.
  No connector, tool or chat path may reach this surface.
* One request for a batch move. A per-file loop is the drift the current test
  guards.
* The name's shape is checked client-side; whether a name is **protected** is the
  server's rule and arrives as a refusal. No copy of the deny-list in the
  frontend.
* The chord subject is `commandTarget()` (FE-31), not `selected`.
* Renaming or moving an open buffer keeps its unsaved edits — do not close and
  reopen it.
* No `register*` function may appear anywhere in `web-next/src`.

## Depends on

FE-30, FE-31.

## Done when

* `npm run test` passes for the five ported suites, same case count as the
  originals.
* A test proves a multi-select move issues exactly one `move-batch` request.
* A test proves an open, dirty file keeps its edits across a rename and a move.
* `grep -rn "register" web-next/src` finds no registry wiring.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
