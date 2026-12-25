# plan-01 — The shared planning rules module

Spec: `docs/specs/planning-store.md` §5 (the DDL and what each constraint is
for), §5.2, §6.1, §6.2, §6.3, §9.3, §9.1 (canonicalisation).

## Deliver

One stdlib-only module, `mcp_connectors/planning_shared.py`, living beside
`path_norm.py` and `policy_shared.py` — **outside `src`** and importing nothing
from `src` — holding the single definition of every rule the store, the app and
the connector must agree on:

* The three `CREATE TABLE` statements (`workspaces`, `documentations`, `tasks`)
  and the two index statements, verbatim from spec §5, as one exported sequence
  plus the named per-table statement, so the store's `SCHEMA_STATEMENTS` and the
  `UPGRADES[2]` entry are the same text object rather than a copy.
* The status vocabularies: `DOCUMENTATION_STATUSES` (`draft`, `ready`,
  `taskified`, `in_progress`, `done`, `archived`) and `TASK_STATES` (`ready`,
  `on_going`, `done`, `failed`) — the words the schema's `CHECK` clauses spell.
* The two transition tables of §6.1 and §6.2 as data, including:
  `ready → ready` (the re-lock, the machine's only self-move), the extra
  condition on `ready → draft` (no tasks), the `taskified → ready` rule (a lot
  discard deletes the tasks in that same act), and the archivable set
  (`draft`/`ready`/`taskified`/`done`, never `in_progress`) with the
  "un-archive returns the state it came from" recorded as a stored prior state
  question for the caller, not invented here.
* The caps of §6.3: `MAX_DOCUMENTATION_BYTES` (64 KiB), `MAX_TASK_BYTES`
  (32 KiB), `MAX_TASKS_PER_LOT` (100), `MAX_TITLE_CHARS` (200),
  `MAX_REMARKS_BYTES` (4 KiB), `MAX_CONVERSATION_HISTORY_BYTES` (1 MiB).
* A workspace-path canonicalisation: `~` expanded then `realpath`, one function
  the connector and the app both call (the same answer `src/core/workspace.py`
  `canonical()` gives today — reuse that behaviour, do not re-spell a second
  rule that could disagree).
* Pure validators returning a *reason*, never raising: non-empty title within
  its cap, a body within its cap, a remark within its cap, a `position` that is
  a non-negative int, and the **lot shape** check (§6.1 `ready → taskified`:
  exactly one big picture, at least one task, at most `MAX_TASKS_PER_LOT`, and a
  big-picture body inside `MAX_DOCUMENTATION_BYTES`) evaluated from a list of
  task rows the caller hands it.
* The state-machine question itself: given a current state and a requested one,
  is the move legal, and if not what two states to name in the refusal.

Also export the session-envelope `format` name and `version` for the capture
(spec §9.3 asks for them on the Python side; `web/src/features/workbench/
composer/session-file.ts` already holds `nojae-chat-session` / `4` — same
value, two languages, which is the app's known shape for a shared constant).

Do **not** add: SQL execution, a connection, refusal sentences assembled from
catalogue keys, or anything that touches the filesystem beyond path text.

## Touches

* New: `mcp_connectors/planning_shared.py`
* New: `tests/test_planning_shared.py`

## Must not break

* AGENTS.md: "Always stick to the KISS principle"; comments short and never
  referencing a plan or task number; file under 1000 lines.
* The module must not import `src` (the stdio connectors cannot) and must not
  import FastAPI — mirror the docstring discipline of `mcp_connectors/policy_shared.py`.
* `tests/test_appdb_store.py::test_nothing_else_in_the_app_writes_sql` must stay
  green: this module holds statement *text*, it runs no SQL.

## Depends on

None. This is the first task of the lot.

## Done when

`pytest tests/test_planning_shared.py` is green and covers, as behavioural
contracts: the vocabularies match the words in the DDL text; every illegal
transition of §6.1/§6.2 is refused naming both states and every legal one is
allowed; the caps hold their §6.3 values; three spellings of one folder
(`~/…`, a relative one, an already-canonical one) canonicalise to one string;
the lot-shape check accepts a well-formed lot and refuses zero tasks, two big
pictures, an over-cap big-picture body and `MAX_TASKS_PER_LOT + 1` tasks.
`pytest tests/test_appdb_store.py tests/test_path_norm.py` unchanged and green.
