# plan-04 — The planning connector: process, binding, reads

Spec: `docs/specs/planning-store.md` §7.1, §7.2, §7.3 (the read verbs), §7.4,
§9.1, §9.2, §9.4, §11 (Workspace identity: 5–7).

## Deliver

`mcp_connectors/planner_mcp.py`, a stdio MCP server in the family of
`console_mcp.py` and `fedit_mcp.py` (same `MCPServer(...)` construction, same
`--root-dir` / `--transport` / `--port` / `--host` contract stated in
`mcp_connectors/__init__.py`, banner to stderr on stdio):

* **Boot takes the workspace and the store, and nothing else.** `--root-dir` is
  the workspace; a second flag carries the store file to open (the declaration
  passes `${PROJECT_ROOT}/nojae.db`). The connector never spells the store's
  file name itself — a literal `"nojae.db"` in this file is forbidden by
  `tests/test_appdb_store.py::test_the_store_module_is_the_only_one_that_names_the_file`,
  so the path arrives as an argument.
* It resolves **its workspace** at boot through `planning_shared`'s
  canonicalisation and keeps it for the process. No verb accepts a path, a
  workspace id or a workspace name — that is the load-bearing rule of §7.2.
* It opens its own SQLite connection (WAL, `PRAGMA foreign_keys = ON`, the 5 s
  busy timeout) since it runs in its own process. On boot it checks the store's
  level through `PRAGMA user_version` and refuses to serve a level it does not
  understand.
* The **read verbs**, each answering the shape of §7.3:
  `current_workspace()` (id, canonical path, label, whether it already existed),
  `list_documentations(status?)`, `read_documentation(id?, title?)` (body
  included; a title matching nothing or several is a refusal naming the
  candidates), `list_task_lot(documentation_id)` (big-picture title plus each
  task's id, position, title, state, content size — never a body), and
  `read_task(task_id)` (body and remarks included).
* Refusals, not tracebacks (§9.4): an unopenable store, an unknown schema level,
  a write that could not take the lock, a row belonging to another workspace —
  one sentence each. `src/core/messages` is not importable from a stdio
  connector, so these sentences are built **once** in `planning_shared`, the way
  `policy_shared.refusal_message` is the single wording the Editor pane and both
  file connectors speak; a model that sees two phrasings of one rule starts
  arguing with them. Refusals raised by the **app's own** routes do go through
  the catalogue (key plus parameters, in all four catalogues).
* A read against a project nobody has planned in answers empty and creates no
  row; rows written from workspace A's connector are unreachable from workspace
  B's connector by any verb.

Do not add the write verbs (plan-05), do not touch the declaration template
(plan-06), do not read or write `conversation_history` (§7.3: invisible here).

## Touches

* New: `mcp_connectors/planner_mcp.py`
* New: `tests/test_planner_connector.py`
* `tests/test_appdb_store.py` — the SQL-speaker guard gains its one named
  exception: the planning connector writes the store from its own process
  (spec §9.2 calls this a deliberate widening). Update the guard and its
  docstring reason, do not weaken the rest of it.

## Must not break

* `test_the_store_module_is_the_only_one_that_names_the_file` (above) and
  `test_nothing_else_in_the_app_writes_sql` — the exception is named in the
  guard's allowed set with the reason, not deleted.
* The connector's containment contract: it is one process per workspace,
  launched by the hub, and it must not grow a second authority about which
  folder it is on.
* It must not call the app's HTTP API (spec §7.1 rejects that).
* AGENTS.md: KISS, no probes in the working tree (tests use `tmp_path`), short
  comments, file under 1000 lines (split the tool surface into a second module
  if the reads and writes together pass it).

## Depends on

plan-01, plan-02.

## Done when

`pytest tests/test_planner_connector.py tests/test_appdb_store.py` is green and
proves spec §11 5–7: `~/…`, a relative spelling and an already-canonical one of
one folder resolve to one `workspaces` row (materialised by the first write,
not by these reads); `list_documentations` on a never-planned folder answers
empty and creates no row; a connector bound to folder A cannot read, list or
reach a row written by folder B's connector — every verb that names such a row
answers the refusal, not the row; `current_workspace()` says whether the row
already existed; and the store-refusal family (unopenable file, unknown level)
answers a refusal sentence, never a traceback.
