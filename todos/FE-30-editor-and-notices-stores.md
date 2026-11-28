# FE-30 — Editor and notices stores: buffers, tabs, cursor memory

## Context

Phase 3 opens. `useEditorFiles.js` (1 463 lines) splits into `store/editor.ts`
(buffers, tabs) + `features/editor/tree/` (FE-32) + `shared/api/schema/fs.ts`
(FE-31). The store is where the current code's careful rules live: `dirty` on the
record rather than on Monaco, the tree's `selected` and the pane's `active`
deliberately separate, the `mtime` guard that turns an overwrite into a 409, and
the freshness probe that replaces a filesystem watcher.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`store/editor.ts`,
`store/notices.ts`), §4 (the `useEditorFiles.js` split), §5 invariants 3, 4, 8;
`docs/frontend/DESIGN-SYSTEM.md` §1 Editor (nothing is destroyed: saves keep
backups, deletes go to `.nojae/trash/` for 30 days; each tab remembers its scroll
line and caret; Editor writes are browser-only and refused while a reply
streams); `docs/frontend/API-CONTRACT.md` §2 (Filesystem and git: the 12
endpoints) and §5 (workspace-scoped keys); and the sources:
`web/src/composables/useEditorFiles.js` (read the whole header block),
`web/src/composables/useEditorNotices.js`, plus
`web/tests/useEditorNotices.test.js`, `web/tests/useEditorStatus.test.js`,
`web/tests/useEditorMode.test.js`.

## Deliver

* `web-next/src/store/editor.ts` — the open buffers in the order they were
  opened, the active path, the per-tab scroll line and caret memory, and the
  three buffer kinds: text, `diff` (two texts), `preview` (a snapshot rendered
  from a source, not a live buffer). `dirty` lives on the record, computed by
  comparing `text` against the `baseline` it was read with.
* The freshness rule: the pane asks `GET /api/fs/stat` for the paths it holds
  open, and what an answer *means* per buffer stays one function (the current
  `applyProbeAnswer`). **No filesystem watcher** — the current comment explains
  why (a watcher on a working location of `$HOME` is a file-descriptor problem).
* `web-next/src/store/notices.ts` — the editor notice stack: the queue and the
  dismissal behaviour (DESIGN-SYSTEM §6: the current `EditorNoticeStack`
  behaviour is a principle to preserve, its look is not).
* `web-next/src/shared/api/schema/fs.ts` — Zod schemas for the `/api/fs/*`
  responses, and the query keys from FE-06 wired to real reads.
* Ported tests: `useEditorNotices.test.ts`, `useEditorStatus.test.ts`,
  `useEditorMode.test.ts`.

## Files touched

`web-next/src/store/{editor,notices}.ts`, `web-next/src/shared/api/schema/fs.ts`,
`web-next/tests/{editorNotices,editorStatus,editorMode}.test.ts`.

## Rules it must not break

* Invariant 4: the pane is read/write only while the chat is idle, read-only
  while a reply streams. `saveFile` is the only thing that writes and
  `requestCloseTab` the only way a tab closes.
* The save guard: the record's `mtime` goes back as the `ifUnmodifiedSince`
  token, so a disk that moved since the read answers 409 instead of being
  overwritten.
* The tree's `selected` and the pane's `active` stay **separate** — they diverge
  exactly when a click is refused (binary, over the size cap), which is when one
  shared value would lie about what is on screen.
* Buffers, tree state and the terminal session survive a tab switch (invariant
  8): they live in the store, not in a component.
* Only *text* files get a record; a binary or oversized file is a message in the
  pane, not a tab.
* No `register*` registry: the chord wiring (FE-32) dispatches through a store
  action.

## Depends on

FE-06, FE-19, FE-21.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* A test proves a stale `mtime` produces a 409 path and not an overwrite.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
