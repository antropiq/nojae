# plan-10 — The Batch dialog reads the store

Spec: `docs/specs/planning-store.md` §8.1 (the dialog), §3 (this is the only UI
this lot touches), §11 (Lot run: 18).

## Deliver

The Batch dialog keeps its shape and changes its data source:

* `web/src/shared/api/schema/batch.ts`: the two payload schemas are the store's
  — a documentation list (id, title, task count) and a lot read (big-picture
  body, tasks with id, position, title, state). plan-09 already put these types
  in place for the loop: here they are checked against the dialog's needs, and
  `dir`, `taskLocation`, `skipped`, `truncated` and `doneFolder` leave the wire
  for good, with the launch answer / progress payload following plan-08's field
  names.
* `web/src/shared/api/keys.ts`: `batchPrefixes(root, dir)` → a documentations
  key per workspace; `batchTasks(root, prefix, dir)` → keyed by the
  documentation id. A stale query must not survive a workspace switch.
* `web/src/features/workbench/batch/BatchDialog.tsx`: the folder `TextField`
  goes away (there is no folder); the dropdown's entries read
  *title (N tasks)* and select a documentation id. Everything else — the
  Launch/Cancel actions, the background checkbox, the disabled-while-running
  rule, the count line, the progress bar, the background dialog — keeps its
  place, so the dialog does not resize when the state changes (AGENTS.md).
* The empty dropdown keeps a message, re-pointed at the Architect and the Todo
  builder instead of at file conventions.
* `web/src/features/workbench/batch/lot-labels.ts`: the labels follow (no
  "big picture: <file name>", no `doneFolderHint`, no truncated hint); drop the
  locale keys they owned.
* Copy for all four front-end locales, no orphan keys.

## Touches

* `web/src/shared/api/schema/batch.ts`
* `web/src/shared/api/keys.ts`
* `web/src/store/batch.ts` (the read/validate/launch plumbing)
* `web/src/store/background.ts` (progress fields)
* `web/src/features/workbench/batch/BatchDialog.tsx`,
  `BatchBackgroundDialog.tsx`, `BatchProgressBar.tsx`, `lot-labels.ts`
* `web/src/shared/i18n/locales/{en,fr,de,es}.json`
* `web/tests/batchPrefixDropdown.test.tsx` (rename to what it now tests),
  `web/tests/batchRunInBackground.test.tsx`,
  `web/tests/batchBackgroundButton.test.tsx`, `web/tests/queryKeys.test.ts`,
  `web/tests/languageCatalogues.test.ts`

## Must not break

* The dialog's sizing rule: opened once, it does not resize as interactions
  reveal content; nothing becomes scrollable that was not.
* Prefer a **disabled** control to a hidden one: Launch and the background
  checkbox stay on screen and disabled exactly together.
* The pool check, the claim, the owed-release retry and the sign-out handling
  in `store/batch.ts` keep their order and their refusals.
* Tests assert behaviour, not style attributes (AGENTS.md).
* `web/tests/languageCatalogues.test.ts` green: the same key set in all four
  locales.

## Depends on

plan-07 (the reads), plan-09 (the loop it feeds).

## Done when

`cd web && npx vitest run tests/batchPrefixDropdown.test.tsx tests/batchRunInBackground.test.tsx tests/batchBackgroundButton.test.tsx tests/queryKeys.test.ts tests/languageCatalogues.test.ts`
is green and proves: the dropdown lists only `taskified` documents of the
current workspace with their task count; there is no folder field; selecting a
lot fills the count line and enables Launch; an empty list shows the re-pointed
message and keeps Launch disabled; and switching workspace re-reads the list
under the new key.
