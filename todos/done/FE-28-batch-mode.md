# FE-28 — Batch mode: the lot, the loop, the relaunches, the pinned agent

## Context

Batch mode is one task = one turn, a task is done when its file left the lot
folder, three relaunches with 5 s / 15 s / 30 s waits, the agent pinned at
launch, and the conversation reset between tasks. The loop is deliberately
client-side, which is why a browser reload discards a batch. `useBatch.js`
(863 lines) splits into `store/batch.ts` + `features/workbench/batch/`
(ARCHITECTURE §4).

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (the batch
bullet, verbatim); `docs/frontend/ARCHITECTURE.md` §2 (`store/batch.ts`: lot
state, task list, retries), §3.2 (`registerBatchGuard` /
`registerChatBusyGuard` become `useBatch` selecting `turn` from the chat slice);
`docs/frontend/API-CONTRACT.md` §2 (Batch: `GET /api/batch/tasks`,
`GET /api/batch/prefixes`) and §7 (the batch lot's outcome accounting reads the
turn's normal terminal frame — which is why the browser must not retry);
and the sources: `web/src/composables/useBatch.js` — read the whole header block
(the three invariants) and the constants (`TASK_INSTRUCTION_TEMPLATE`,
`MAX_TASK_RETRIES = 3`, `RELAUNCH_DELAYS_MS = [5000, 15000, 30000]`,
`relaunchDelayMs`) — plus `web/src/components/BatchModeDialog.vue`,
`BatchProgressBar.vue`, and `web/tests/batchRetries.test.js`,
`web/tests/batchPrefixDropdown.test.js`.

## Deliver

* `web-next/src/store/batch.ts` — the lot: the folder, the task list, the
  current task, the retry counts, the outcome, and the loop. The loop reads the
  chat slice through a **selector**, never through a registry.
* `web-next/src/features/workbench/batch/BatchDialog.tsx` — the lot form: the
  folder, the prefix dropdown, the agent pin, Start/Stop.
* `BatchProgressBar.tsx` — the progress and the status the bar keeps on screen
  (the app bar's pill is transient; the bar's status is not — see the comment in
  `web/src/components/AppBar.vue`).
* The reads through Query (`/api/batch/tasks`, `/api/batch/prefixes`) with the
  FE-06 workspace-scoped keys, and a Zod schema for the task listing.
* Ported tests: `batchRetries.test.tsx`, `batchPrefixDropdown.test.tsx`.

## Files touched

`web-next/src/store/batch.ts`, `web-next/src/features/workbench/batch/**`,
`web-next/src/shared/api/schema/batch.ts`,
`web-next/tests/{batchRetries,batchPrefixDropdown}.test.tsx`.

## Rules it must not break

* **The app never reads a task body.** The instruction names the file's path and
  the agent opens it with its own connectors, so the listing endpoint stays the
  only file surface batch mode has.
* A task is finished **only when its file left the lot folder**. A task whose
  file is still there is relaunched with a retry note appended, up to
  `MAX_TASK_RETRIES`, after which the lot aborts.
* The relaunch waits are 5 s / 15 s / 30 s and the reason for the rising
  schedule is in the current comment — keep the numbers and keep the reason
  reachable.
* The conversation is reset between tasks (`useChat`'s reset: stream, reasoning
  panel, occupancy badge and stopwatch), and the lot's big picture rides on every
  request as `batchContext`. Continuity between tasks comes from disk.
* The agent is **pinned at launch**: a lot runs under its own pin whatever the
  composer's dropdown says.
* `TASK_INSTRUCTION_TEMPLATE` is verbatim UI-facing copy and asks for no commit.
  Do not reword it (ground rule 5: a task may not change what a message says).
* The browser adds **no retry** on top of the turn: the lot's outcome accounting
  reads the turn's normal terminal frame (API-CONTRACT §7).
* No file over 1 000 lines.

## Depends on

FE-06, FE-21, FE-23, FE-27.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* A test drives: a task whose file did not move → three relaunches with the
  three delays → the lot aborts. And a task whose file moved → the conversation
  resets before the next turn.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
