# The planning store — the lot's map

Feature spec: `docs/specs/planning-store.md` (read the section each task names).
This file is the map, sent with every task turn. A task that contradicts it is
wrong: the spec and this map, in that order, are the authority.

## What the lot builds

Specifications and task lots stop being files in the project and become rows in
nojae's own store (`<install root>/nojae.db`), with explicit parentage:

```
workspaces  1 ──<  documentations  1 ──<  tasks
```

Agents touch that data only through a third built-in MCP connector,
`planner` (`mcp_connectors/planner_mcp.py`), which is launched bound to one
workspace and never takes a path. The batch engine reads its lots from the
store, injects each task's markdown body into the turn that runs it, and judges
completion by the row's `state`. The drafting thread of a specification is
captured into `documentations.conversation_history` by the **app**, when the
Architect locks a document `ready`. The file-based lot machinery, the `docs/`
writing rule in the personas and the `<prefix><NN>` conventions are retired. No
import of existing `docs/` or `todos/` content: old files stay and are simply
never read again.

## Vocabulary (exact words)

* **workspace** — a project folder, identified by its canonical path
  (`realpath`, `~` expanded), never by a typed name.
* **documentation** — one spec for one workspace: markdown body, one version, a
  `status`.
* **task lot** — the tasks of one documentation, in `position` order, plus the
  **big picture**: the one task row with `is_big_picture = 1` (the descendant of
  the old `NN == 0` file), injected as context on every task turn.
* **lot run** — executing one documentation's `ready` tasks, one per
  conversation turn, under the workspace's single lot claim.
* Document statuses: `draft`, `ready`, `taskified`, `in_progress`, `done`,
  `archived`. Task states: `ready`, `on_going`, `done`, `failed` — **`ready`**,
  not `not_started`.

## Invariants every task must keep

1. **No verb, route or payload takes a path, a workspace id or a workspace
   name** for planning data. The connector resolves its workspace row at boot
   from the folder it was launched on and stamps every write with it. A read
   never creates the row; the first **write** materialises it. (spec §7.2, §9.1)
2. **One source of the rules.** Vocabularies, caps, the two state machines, the
   canonicalisation, the validation and the `CREATE TABLE` text live in one
   stdlib-only module **outside `src`** — `mcp_connectors/planning_shared.py` —
   beside `path_norm.py` and `policy_shared.py`, because the stdio connectors
   cannot `import src`. The app and the connector both read it. (spec §9.3)
3. **Caps, one place** (spec §6.3): `MAX_DOCUMENTATION_BYTES` 64 KiB (also the
   big-picture cap), `MAX_TASK_BYTES` 32 KiB, `MAX_TASKS_PER_LOT` 100,
   `MAX_TITLE_CHARS` 200, `MAX_REMARKS_BYTES` 4 KiB,
   `MAX_CONVERSATION_HISTORY_BYTES` 1 MiB. `MAX_BATCH_LOT_BYTES` and
   `MAX_BATCH_TASKS` in `src/core/batch.py` go away.
4. **Two processes, one file.** WAL, `PRAGMA foreign_keys = ON` per connection,
   the 5 s busy timeout, one `BEGIN IMMEDIATE` per write. A connector that
   cannot get the lock answers a named refusal — never a retry loop, never a
   half transaction, never a traceback. (spec §9.2, §9.4)
5. **`in_progress` and `done` on a documentation belong to the runner only**; no
   connector verb reaches them. `done` on a task is declared by the task-runner
   agent and is the only completion evidence the runner accepts. (spec §6.1, §6.2)
6. **`content` freezes at taskification**, not at the lock. A locked document
   stays correctable and every revision past a lock ends in a **re-lock**
   (`ready → ready`), which refreshes the captured thread. (spec §6.1, §9.6)
7. **The capture is one act of the app.** Its trigger is a successful move to
   `ready` seen at the single MCP tool-call wrapper; it is stamped **at the end
   of the locking turn**; it writes a whole session envelope (text only, image
   parts replaced by a named placeholder, oldest turns dropped over the cap with
   the drop count recorded); no connector verb takes or returns
   `conversation_history`; a failed capture is a log line, never a failed turn.
   (spec §9.6)
8. **No planning artifact is ever written to a file again** — not into the
   project, not into a `todos/` folder. Scratch markdown for a body may sit
   outside the project (system temp, or the project's git-ignored `.tmp`).
9. **Every refusal is a catalogue key plus parameters**, present with the same
   parameters in **all shipped catalogues** (`src/core/messages/catalog_{en,fr,
   de,es}.py`), which `tests/test_messages_guard.py` asserts. Frontend copy goes
   into `web/src/shared/i18n/locales/{en,fr,de,es}.json`.
10. **The decision table stays two implementations that must agree**: the
    frontend's `nextBatchAction` and the backend route's `next_batch_action`.
11. **The prompt quotes constants, never restates them** (the drift-guard rule
    already in `lot_conventions_block`); after this lot the numbers come from
    `planning_shared`, not from `core/batch.py`.
12. Nothing in this lot adds UI beyond the **Batch dialog's data source**: no
    dashboard, no viewer, no editor. (spec §3)

## Task map and order

| # | File | Task | Depends on |
|---|------|------|------------|
| 01 | `plan-01_planning-shared-rules.md` | The shared planning rules module | — |
| 02 | `plan-02_store-schema-level-3.md` | Store schema level 3 (`UPGRADES[2]`, eight tables) | 01 |
| 03 | `plan-03_app-store-accessors.md` | App-side accessors: rows, state moves, lot reads | 01, 02 |
| 04 | `plan-04_planner-connector-reads.md` | The planning connector: process, binding, reads | 01, 02 |
| 05 | `plan-05_planner-connector-writes.md` | The connector's write verbs and lifecycle | 04 |
| 06 | `plan-06_planner-declaration-reassert.md` | Declaring `planner`, re-asserting built-ins | 04 |
| 07 | `plan-07_batch-lot-reads.md` | The batch lot reads from the store | 02, 03 |
| 08 | `plan-08_backend-lot-run.md` | The backend lot run on the store | 07 |
| 09 | `plan-09_frontend-lot-run.md` | The frontend lot run on the store | 08 |
| 10 | `plan-10_batch_dialog_reads_store.md` | The Batch dialog reads the store | 07, 09 |
| 11 | `plan-11_retire_file_lot_machinery.md` | Retire the file-based lot machinery (+ e2e spec) | 08, 09, 10 |
| 12 | `plan-12_personas_conventions_docs.md` | The words: personas, block, user docs | 01, 05, 07 |
| 13 | `plan-13_conversation_capture.md` | The drafting conversation capture | 03, 05 |

04 and 07 are independent of each other; 13 rests on 03 and 05 and **nothing
rests on 13** — if the budget runs long it is the one task to hand to a later
lot, and the lock then exists without the save.

## Where things live (entry points, not a design)

* Store package: `src/core/appdb/` — `constants.py` (schema text, `SCHEMA_VERSION`,
  `UPGRADES`, `TABLE_NAMES`), `gate.py` (the version gate), `handle.py`,
  `rows.py`/`writes.py` (the one read and write seam), domain modules per table
  family, `__init__.py` (the façade that binds the public surface).
* Shared, outside `src`: `mcp_connectors/planning_shared.py` (new), beside
  `path_norm.py`, `policy_shared.py`, `path_policy.py`.
* Connectors: `mcp_connectors/console_mcp.py`, `fedit_mcp.py`, new
  `planner_mcp.py`; the declaration template `mcp_connectors/mcp-settings.default.json`;
  the hub `src/core/mcphub/` (`seed.py`, `discovery.py`, `manager.py`, `constants.py`).
* Batch: `src/core/batch.py`, `src/api/routes/batch.py`, `background.py` (the
  runner and `next_batch_action`), `background_lot.py`, `state.py` (the lot
  claim), `inputs.py` (the bodies), `src/core/background_progress.py`.
* Chat: `src/api/routes/chat.py` and `turn.py` (`_chat_tool_kwargs`, the one
  tool-executor wrapper the capture rides on); `src/core/chat.py`
  (`batch_instructions`).
* Words: `src/core/agent_modes_defaults.py` (personas + `lot_conventions_block`),
  `src/core/messages/`, `web/src/shared/i18n/locales/`, `docs/user/04-mode-lot.md`.
* Frontend: `web/src/shared/api/{keys,queries}.ts`,
  `web/src/shared/api/schema/batch.ts`, `web/src/shared/domain/batch-lot-rules.ts`,
  `web/src/store/{batch,background}.ts`, `web/src/features/workbench/batch/`.

## Project rules this lot is held to (AGENTS.md, quoted)

* "Always stick to the KISS principle." / "Use intuitive names for files and
  folders."
* "Never write probes in the working tree. Use a folder outside the repo like
  /tmp on Linux or in projects root **.tmp** folder witch is git ignored."
* "File size must not exceed 1000 lines except for test files." If a file goes
  over, split it by domain.
* Comments and docstrings: short, only to clarify, **never referencing a plan,
  chapter, task number or dated feature**.
* Tests: behavioural contracts only, never styling or attribute assertions, never
  a hard-coded path location, must run fast, cross-platform consistent.
* "Do not over-test since test are only guards to preventing breaking features."
* "Never run all test suites of the e2e package unless the user asks."
* Dialogs: sized to their content, main container never scrollable, never
  re-sized by an interaction; prefer a disabled component to a hidden one.
* AGENTS.md itself is user-owned: do not edit it.

## How to verify a task

* Backend: `pytest tests/<the files this task owns>` from the repo root.
* Frontend: `cd web && npx vitest run tests/<the files this task owns>`.
* Lint/format where the task touched those trees: `ruff check src mcp_connectors
  tests` and `cd web && npx eslint <touched files>`.
* A task is done when its file has moved into `todos/done/`.
