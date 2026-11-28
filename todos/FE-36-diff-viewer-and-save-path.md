# FE-36 — Diff viewer and the guarded save path

## Context

Two tabs about one path: a file's buffer and the diff of that file against its
last commit. And the save path, which is where the frontend's half of the write
contract lives — the wire rules (deny-list, size cap, chat-stream gate) are the
server's and are tested in `tests/test_editorfs_write.py`; what this layer owns
is that a half-read buffer must not go back, and that a 409 becomes a
re-baselined record or a recorded conflict.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`buffers/MonacoDiffViewer`),
§5 invariant 4, §11 (the three failure kinds); `docs/frontend/DESIGN-SYSTEM.md`
§1 Editor ("Nothing is destroyed: saves keep backups"; "those fields are
**absent, not stale**, for a diff tab, a preview or an empty pane");
`docs/frontend/API-CONTRACT.md` §2 (`PUT /api/fs/file`, `GET /api/fs/diff`) and
§7; and the sources: `web/src/components/MonacoDiffViewer.vue`, the save half of
`web/src/composables/useEditorFiles.js`, `web/tests/useEditorFilesSave.test.js`,
`web/tests/useEditorFilesDiff.test.js`, `web/tests/helpers/workspace-url.js`
(the test helper — port it too, the Editor tests need it).

## Deliver

* `web-next/src/features/editor/buffers/MonacoDiffViewer.tsx` — the diff tab:
  two texts for one path, read-only, themed by FE-35's custom theme, and its
  buffer facts (line, column, indentation, line ending, grammar) reported as
  **absent**, never as the previous buffer's values.
* The save path in `store/editor.ts` (extended): `saveFile` as the only writer,
  sending the record's `mtime` back as the `ifUnmodifiedSince` token, a
  half-read buffer refused, and a 409 handled as the current code does — a
  re-baselined record or a recorded conflict, never a silent overwrite.
* The diff-against-last-commit entry point from the context menu (FE-32/FE-33
  leave the seam).
* Ported tests: `useEditorFilesSave.test.ts`, `useEditorFilesDiff.test.ts`, and
  `web-next/tests/helpers/workspace-url.ts` (the helper, ported to TS).

## Files touched

`web-next/src/features/editor/buffers/MonacoDiffViewer.tsx`,
`web-next/src/store/editor.ts`, `web-next/src/shared/api/schema/fs.ts`,
`web-next/tests/{editorFilesSave,editorFilesDiff}.test.ts`,
`web-next/tests/helpers/workspace-url.ts`.

## Rules it must not break

* Invariant 4: the save is refused while a reply streams, and the refusal is the
  current app's message.
* A 409 is an answer, not a retry: the browser does not re-send the write
  (API-CONTRACT §7 — a retry on a write duplicates it).
* A diff tab's status-bar fields are **absent, not stale** — that distinction is
  why `exactOptionalPropertyTypes` is on (ARCHITECTURE §10).
* A diff of a file and that file's own buffer are two tabs about one path, and
  "marked" and "diffable" are two different questions (the current test states
  this contract).
* The diff viewer lives inside the lazy subtree (invariant 7).
* Saves keep backups — that is the server's doing; the frontend must not offer a
  "discard the old copy" path.

## Depends on

FE-30, FE-33, FE-35.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* A test proves a 409 does not re-send the write and produces the honest
  outcome, and that a half-read buffer cannot be saved.
* A diff tab shows no stale caret/indentation values.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
