# plan-05 — The connector's write verbs and the lifecycle

Spec: `docs/specs/planning-store.md` §7.3 (the write verbs and the rules that
hold across them), §6.1, §6.2, §6.3, §5.1, §9.2, §9.6 (invisibility of the
column), §11 (Lifecycle: 8–12).

## Deliver

The write half of `mcp_connectors/planner_mcp.py`, each verb one transaction:

* `create_documentation(title, content)` — always `draft`, answers the id. It
  is the first write, so **this is where the workspace row is materialised**
  (§9.1).
* `update_documentation(documentation_id, title?, content?)` — `content` is
  always the whole markdown, never a patch; refused once the document is
  `taskified` or later, naming the status found.
* `set_documentation_status(documentation_id, status)` — the §6.1 machine
  enforced here through `planning_shared`; `ready → taskified` runs the
  lot-shape validation (one big picture, ≥ 1 task, ≤ `MAX_TASKS_PER_LOT`,
  big-picture body inside `MAX_DOCUMENTATION_BYTES`) and refuses over-cap as a
  **validation**, not a silent drop; `archived` refuses from `in_progress`.
  Moving **to** `ready` is the lock, and its answer says so, because plan-13's
  capture rides on that verb's success. `in_progress` and `done` are **not
  reachable**: the answer names the runner as the owner of those two.
* `create_task(documentation_id, position, title, content)`,
  `set_big_picture(documentation_id, content, title?)` (creates or replaces the
  one `is_big_picture` row), `update_task(task_id, title?, content?, position?)`
  (a reposition that would collide is refused, never resolved by renumbering),
  `set_task_state(task_id, state)` honouring §6.2 and never moving a
  big-picture row out of `ready`, `append_task_remark(task_id, text)` (one
  dated bullet; over `MAX_REMARKS_BYTES` is a refusal, not a truncation),
  `delete_task(documentation_id, task_id)`, and
  `discard_task_lot(documentation_id)` — the `taskified → ready` path, which
  deletes the lot in the same action as the status move.
* Title/body/position validation before any row is touched; a validation that
  fails writes nothing at all.
* The refusal sentence set for these moves lands in `planning_shared` (one
  wording), and every **app-side** refusal this task adds goes into the four
  backend catalogues with identical parameters.

## Touches

* `mcp_connectors/planner_mcp.py`
* `mcp_connectors/planning_shared.py` (the refusal wording set)
* `src/core/messages/catalog_{en,fr,de,es}.py` (any app-side keys this task adds)
* `tests/test_planner_connector.py` (extend; keep it fast)

## Must not break

* §7.3: no verb takes `conversation_history`, no read returns it — a test
  asserts the verb list has no such argument.
* `set_documentation_status(..., 'in_progress' | 'done')` is refused, which is
  also the answer to "can an agent fake a finished lot".
* One write, one transaction; a busy store answers one named refusal, no retry
  loop, no half transaction.
* The schema `CHECK`s stay the net under the verbs — do not delete them because
  the verbs now check.
* `tests/test_messages_guard.py` and `tests/test_backend_messages.py` stay green
  (every new key in all shipped catalogues, same parameters).
* AGENTS.md: KISS, short comments, file under 1000 lines — if the connector
  passes it, split the write surface into `mcp_connectors/planner_tools.py`
  registered from `planner_mcp.py`.

## Depends on

plan-04.

## Done when

`pytest tests/test_planner_connector.py tests/test_messages_guard.py` is green
and proves spec §11 8–11: every legal move of §6.1/§6.2 lands and every
illegal one is a refusal naming the state found and the state asked for, with
the row untouched; a lot cannot become `taskified` with zero tasks, two big
pictures, 101 tasks or an over-cap big-picture body; `content` of a `taskified`
document is refused; a lot cannot be discarded while its document is
`in_progress`; no connector verb sets `in_progress` or `done`; a duplicate
`(documentation_id, position)` and a colliding reposition are refused; and a
remark over the cap is refused rather than truncated.
