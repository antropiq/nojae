# plan-08 — The backend lot run: pins, states and the end of a run

Spec: `docs/specs/planning-store.md` §8.2, §8.3 (the backend twin), §8.4, §6.2
(stale `on_going`), §11 (Lot run: 12–16).

## Deliver

`src/api/routes/background.py` and `background_lot.py` run a lot whose tasks are
rows, not files:

* **The launch**, in order (§8.2): the documentation must be `taskified` for
  this workspace (anything else is a refusal naming the status found); the
  workspace's claim is taken (unchanged); every `on_going` task of that
  documentation is reset to `ready` because no live claim exists (§6.2); a lot
  with no `ready` task is refused; the documentation moves `in_progress`.
* **The pins freeze the run** at launch: workspace, agent, connection, the
  documentation id, the big-picture body, and the list of task ids with their
  positions. Nothing else is re-scanned during the run — a re-taskification or
  an edit landing mid-run reaches no task of the run.
* **One task turn**: set the row `on_going` before the turn; the user message
  carries the task's identity (title, position) and **its body, verbatim** —
  this is the inversion of the old "open the file yourself" instruction, so the
  body is read from the row (plan-03's per-task body read) and never from a
  path; the big picture still rides as `batchContext` system context.
* **Completion is the row**: after the turn, re-read the row; `done` means next
  task, anything else takes the retry path.
* **The retry machinery keeps its shape** — `MAX_TASK_RETRIES = 3`, the
  5 s/15 s/30 s ladder, the context-overflow variant — and its note changes
  words from "has not been moved to `todos/done`" to "has not been **marked**
  `done`". `next_batch_action` stays the backend twin of `nextBatchAction`;
  rename its `moved` parameter to something honest (`marked_done`) **on both
  twins in the same commit sequence** — plan-09 lands the frontend half, and
  the parity test must be updated with them, never left comparing renamed
  copies.
* **The end of the run** (§8.4): all tasks `done` → documentation `done`;
  stopped, aborted or retries spent → documentation back to `taskified` with the
  unfinished tasks `ready` or `failed`.
* `src/core/background_progress.py`: the progress entry names the lot by the
  documentation's title and the task's position/title instead of a prefix and a
  folder path, and the status payload the frontend polls keeps one field per
  idea it still shows.
* `background_lot.py`'s `REQUIRED_MCP_CONNECTORS` pair — "fedit (read and edit
  the task files)" and "console (run mv into todos/done)" — no longer describes
  what a lot needs: a task runner reads a body the app hands it and writes
  state through the planning connector. Re-point the list at what is actually
  required, and keep the frontend's `REQUIRED_MCP_CONNECTORS` in step.

## Touches

* `src/api/routes/background.py`
* `src/api/routes/background_lot.py`
* `src/core/background_progress.py`
* `src/api/routes/inputs.py` (the launch body, if plan-07 left a gap)
* `src/core/messages/catalog_{en,fr,de,es}.py`
* `tests/test_background_lot_runner.py`, `tests/test_background_lot_routes.py`,
  `tests/test_background_lot_guards.py`, `tests/test_background_progress.py`

## Must not break

* The claim is the workspace's, per workspace, taken under its own lock; a
  launch that collides with a live claim is refused and **changes no row**.
* A lot run is one job: a failed turn, a lost sign-in or a Stop ends it, and the
  workspace's slot is released on every path (the existing guard tests pin this).
* The pins are resolved once at launch — no scope read mid-run.
* `tests/test_messages_guard.py` green; new refusal keys in all four catalogues.
* No HTTP route is added that exposes planning rows beyond the two reads of
  plan-07 (spec §13.1.4).

## Depends on

plan-07.

## Done when

`pytest tests/test_background_lot_runner.py tests/test_background_lot_routes.py tests/test_background_progress.py`
is green and proves spec §11 12–16: a launch on a documentation with no live
claim resets `on_going` rows to `ready`, and a launch while the workspace is
claimed changes no row; the run's task list is pinned (re-taskifying mid-run
touches no task of the run); a task turn's message contains that task's body
verbatim and every turn carries the lot's big picture; a turn ending with the
row not `done` retries on the ladder with the "not marked done" note up to
`MAX_TASK_RETRIES`, then the task is `failed` and the documentation is
`taskified` again; and a run whose tasks are all `done` leaves the documentation
`done`.
