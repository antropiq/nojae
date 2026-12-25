# plan-03 — The app-side accessors for the three planning tables

Spec: `docs/specs/planning-store.md` §5, §6.1, §6.2, §8.1 (what the app must be
able to read), §9.1, §9.2, §9.3.

## Deliver

A new domain module in the store package — `src/core/appdb/planning.py`, bound
through `src/core/appdb/__init__.py` the way `servers.py` / `agents.py` are —
giving the **app process** the rows it needs to list lots, drive a lot run and
stamp a captured thread. Every rule it enforces is read from
`mcp_connectors/planning_shared` at call time (the import-the-connectors'-way
pattern already used in `src/core/batch.py`, which resolves `mcp_connectors` off
`PROJECT_ROOT` when it is not on `sys.path`).

Read side:

* the workspace row for a folder, by canonical path — **never created by a
  read**; a folder nobody has planned in answers "no row", and the caller says
  "there is nothing to list";
* the documentations of one workspace, optionally filtered by status, answering
  id, title, status, `updated_at` and content size — **never the body**, and
  never `conversation_history`;
* one documentation by id, id-or-title (a title matching nothing or several is a
  refusal naming the candidates), body included for the app's own use;
* the task lot of one documentation: the big-picture row (body included, for
  injection) plus each task's id, `position`, title, `state` and content size —
  no task bodies, ordered by `position`;
* the task count per documentation the dropdown needs, in the same read.

Write side (the app's own acts, not the connector's):

* materialising the workspace row on the first write, with `label` the folder's
  name and `created_at` / `last_seen_at` written by the app as UTC ISO-8601;
* the documentation status moves the **runner** owns: `taskified → in_progress`,
  `in_progress → done`, `in_progress → taskified`; each one goes through the
  shared transition table and raises a refusal naming both states otherwise;
* the task state moves the runner owns: `ready → on_going`,
  `on_going → ready`, `on_going → failed`, and the **stale reset** of §6.2 —
  move every `on_going` task of a documentation back to `ready` in one
  transaction, but only when the caller has established the workspace holds no
  live lot claim (the claim stays in `src/api/routes/state.py`, this module
  does not know about it);
* deleting the tasks of one documentation (the lot discard's row side);
* writing `conversation_history` — one whole envelope, replace-not-merge, over
  `MAX_CONVERSATION_HISTORY_BYTES` impossible by construction because the
  builder that trims lives elsewhere (plan-13).

Every write is one `BEGIN IMMEDIATE` through the store's existing write seam;
`updated_at` moves with the row; a validation that fails writes nothing.

## Touches

* New: `src/core/appdb/planning.py`
* `src/core/appdb/__init__.py` (bind the new surface)
* New: `tests/test_appdb_planning.py`

## Must not break

* `tests/test_appdb_store.py::test_no_function_takes_a_path_to_the_database` —
  no accessor here takes a store path; the workspace is named by a folder the
  caller already canonicalised, which is a different argument.
* `tests/test_appdb_store.py::test_the_store_module_touches_no_http_layer` and
  the core-never-imports-api rule (AGENTS.md: core is UI-free).
* The store package stays the only `src` code that speaks SQL.
* `documentations` are unique per `(workspace_id, title)`; a duplicate title is
  refused in words, the constraint stays the last line for two writers racing.
* Comments short, no plan references; module under 1000 lines (if this file
  grows past it, split read and write as `planning_rows.py` /
  `planning_writes.py` rather than grow it).

## Depends on

plan-01, plan-02.

## Done when

`pytest tests/test_appdb_planning.py tests/test_appdb_store.py` is green and the
new file proves: two spellings of one folder reach one workspace row and the
three spellings of spec §11-5 create exactly one row; a read never creates a
row; the lot read returns the big-picture body and per-task metadata with no
task body and no `conversation_history` in any answer; a runner move outside
the transition table raises naming both states and leaves the row untouched; the
stale reset moves only `on_going` rows of that documentation and never a
big-picture row; two appends to `remarks` and a whole-envelope write of
`conversation_history` replace rather than merge; and a documentation titled
twice in one workspace is refused.
