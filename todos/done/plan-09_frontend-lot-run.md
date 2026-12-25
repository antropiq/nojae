# plan-09 — The frontend lot run: the foreground loop and its decision twin

Spec: `docs/specs/planning-store.md` §8.3 (the frontend twin), §8.4, §11
(Lot run: 14, 15, 17).

## Deliver

The foreground lot loop in `web/src/store/batch.ts` and the pure rules in
`web/src/shared/domain/batch-lot-rules.ts` drive a lot whose completion is a
row:

* `TASK_INSTRUCTION_TEMPLATE` stops naming a file path and stops asking for a
  `mv` into `todos/done`. The instruction names the task (title, position) and
  carries **its body verbatim**, plus the state the runner expects: mark it
  `on_going` if it has not been, mark it `done` when it is finished, and say
  why in a remark when it cannot be. The app already set `on_going`; the agent
  owns the `done`.
* The completion check replaces "re-list the folder and see whether the file
  left it" with the lot re-read: the task row's `state` is `done` or it is not.
  `TaskMoved` / `taskMovedOutOfLot` are renamed to what they now mean, on both
  sides of the decision table, and the table's `moved === null` case ("the check
  could not run") keeps its behaviour — a read that failed is not a failed task.
* `RETRY_NOTE_TEMPLATE` says *has not been marked* **done**; the abort sentence
  and the retry keys follow it.
* `canLaunchOf` reads a chosen documentation with at least one `ready` task.
* `nextBatchAction` keeps its five outcomes and its budget; only the input's
  name and source change. It stays the **frontend twin** of the backend
  `next_batch_action` — the two implementations must answer the same for the
  same input.

## Touches

* `web/src/shared/domain/batch-lot-rules.ts`
* `web/src/store/batch.ts`
* `web/src/shared/api/schema/batch.ts` — this task owns the wire types that
  match plan-07's payloads (the loop reads them before the dialog does), so the
  tree keeps typechecking between the two tasks
* `web/src/shared/i18n/locales/{en,fr,de,es}.json` (retry/abort copy)
* `web/tests/batchRetries.test.tsx`, `web/tests/batchLotWaits.test.tsx`,
  `web/tests/batchContextOverflow.test.tsx`, `web/tests/batchLotPins.test.tsx`

## Must not break

* The retry ladder's shape: `MAX_TASK_RETRIES = 3`, `RELAUNCH_DELAYS_MS`
  `[5000, 15000, 30000]`, the context-overflow retry on a fresh context, the
  stop-outranks-a-retry rule, and the owed-lot-release recovery.
* A relaunched task's first attempt stays byte-identical to a plain attempt
  (no note on attempt 0) — that is what keeps a well-behaved lot's messages
  unchanged.
* The big picture rides through the same `batchContext` field; the per-turn
  conversation is wiped between tasks (`startNextTaskOnCleanSlate`).
* Behavioural contracts only in tests — no styling, no attribute asserting
  (AGENTS.md).
* The parity test with the backend table stays a real parity check: same input,
  same answer, in `web/tests/batchRetries.test.tsx` and
  `tests/test_background_lot_runner.py`.

## Depends on

plan-08.

## Done when

`cd web && npx vitest run tests/batchRetries.test.tsx tests/batchLotWaits.test.tsx tests/batchContextOverflow.test.tsx tests/batchLotPins.test.tsx`
is green and proves spec §11 14, 15 and 17: the instruction a turn carries
contains that task's body and never a path or a `done` folder move; a turn that
ends with the row not `done` is retried on the ladder with the "not marked
done" note up to `MAX_TASK_RETRIES` and then the lot aborts; and the frontend
and backend decision tables answer the same for the same input.
