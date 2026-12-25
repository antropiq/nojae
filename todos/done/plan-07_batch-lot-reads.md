# plan-07 — The batch lot reads come from the store

Spec: `docs/specs/planning-store.md` §8.1 (the two reads), §6.3 (the caps),
§10.4 (what leaves), §11 (Lot run: 18).

## Deliver

`src/core/batch.py` becomes the store-backed lot reader, and the two reads
change shape:

* `GET /batch/documentations` (replacing `GET /batch/prefixes`) — the
  **`taskified`** documentations of the request's workspace, each with its id,
  title and task count. A workspace with no rows answers an empty list, not a
  404: there is no folder to be missing any more.
* `GET /batch/tasks?documentation=<id>` (replacing
  `GET /batch/tasks?prefix=&dir=`) — the lot: the big-picture body (the one body
  the client must be able to send as `batchContext`) plus each task's id,
  `position`, title and `state`. Over-cap big-picture handling stops being a
  silent drop: a lot whose map is over the cap cannot be `taskified` (plan-05
  enforced it), so the read simply reads.
* `POST /batch/lot/claim` and `POST /batch/lot/release` stay exactly as they
  are: per workspace, unchanged.
* `src/api/routes/inputs.py`: the launch body and the `batchContext` cap read
  the new constants from `mcp_connectors/planning_shared`
  (`MAX_DOCUMENTATION_BYTES`) instead of `batch.MAX_BATCH_LOT_BYTES`; the
  `prefix` / `dir` fields leave the bodies, a `documentation` id arrives.
* `src/api/routes/batch.py` keeps its shape: the core raises, the route renders
  the refusal in the request's language (`refusal_detail`). New refusal keys go
  into all four catalogues with the same parameters.
* The folder locks of the old listing (`resolve_lot_dir`, the deny-list import,
  `_path_policy`) leave with the folder — there is no caller-controlled path
  any more. (The actual deletion sweep is plan-11; here, stop reading them.)

## Touches

* `src/core/batch.py`
* `src/api/routes/batch.py`
* `src/api/routes/inputs.py`
* `src/core/messages/catalog_{en,fr,de,es}.py`
* `tests/test_batch.py` (rewrite the listing/prefix classes against the store;
  keep the claim, gate and prompt-ordering classes as they are)

## Must not break

* **Task bodies never travel in a listing** — the app sends them later, at the
  turn (plan-08/09), and the listing stays metadata-only plus the big picture.
* The workspace is the request's, through `require_workspace` — never a field
  the client types.
* The claim stays per workspace: two lots on one project still refuse each
  other.
* `tests/test_messages_guard.py` stays green.
* AGENTS.md: no hard-coded paths in tests; the tests patch `appdb.PROJECT_ROOT`
  (the `store_root`-style fixture) instead of naming a location.

## Depends on

plan-03 (the accessors), plan-02.

## Done when

`pytest tests/test_batch.py tests/test_api.py tests/test_messages_guard.py` is
green and proves: only `taskified` documents are offered, with their task
count; a never-planned workspace answers an empty list rather than an error;
the lot read carries the big-picture body and per-task id/position/title/state
and **no** task body; asking for a documentation that is not this workspace's
is a refusal that says so; launching a documentation that is not `taskified`
or that has no `ready` task is refused with a message saying what to do next
(acceptance 18); and the claim/release payloads are byte-identical to before.
