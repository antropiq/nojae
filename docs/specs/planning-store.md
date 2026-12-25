# Planning store — specification

Status: draft for review (round 3 — capture is a lock-time act, requested by the agent) ·
Scope: one lot · Owner: (unassigned)

## 1. Why

Nojaé's planning artifacts live **inside the project today**, and that creates five
problems:

| # | Problem | Today's mechanism |
|---|---------|-------------------|
| P1 | A specification is a file in the project, so it enters the git lifecycle (dirty tree, accidental commits, review noise, merge conflicts on a document nobody reviews as code). | the Architect writes `docs/<name>.md` with the file connectors |
| P2 | A task lot is a folder of files, so the same applies to every task, and "done" is expressed by *moving a file* into `todos/done/`. | `core/batch.py` lists `todos/`; the runner never reads bodies |
| P3 | The link spec → tasks is **implicit**: it lives in file naming (`<prefix><NN>-<slug>.md`) and in document titles and prose. | the `<prefix>` convention plus human reading |
| P4 | The link tasks → execution is also implicit: a folder scan at launch time, and completion is "the file is no longer in that folder". | `task_lot()` listing + the `mv` ritual |
| P5 | The conversation that produced a specification is **kept nowhere**: the reasoning behind a decision leaves the app as soon as the tab closes. | a *Save conversation* button the user has to remember to press |

The feature: **planning data becomes nojaé's own data.** Specifications and the
tasks derived from them are stored in the install's `nojae.db`, with their own
lifecycle, and with explicit parentage instead of a naming convention. The project
folder keeps only project-owned files.

## 2. What changes, in one table

| Concern | Before | After |
|---------|--------|-------|
| Where a spec lives | `docs/…md` in the project | `documentations` row in `nojae.db` |
| Where a task lives | `todos/<prefix><NN>-<slug>.md` | `tasks` row in `nojae.db` |
| Spec ↔ tasks link | filename prefix + titles | `tasks.documentation_id` foreign key |
| Lot ↔ project link | which folder was scanned | `documentations.workspace_id` foreign key |
| Lifecycle of a spec | none (a file is a file) | `documentations.status` column |
| Lifecycle of a task | file present / file moved | `tasks.state` column |
| How an agent writes one | `fedit` / `console` on project files | the **planning** connector, no file at all |
| What the batch runner reads | a folder listing, bodies never | the lot's rows, bodies included |
| What the runner sends the model | "open this path, then move it" | the task's own markdown, injected |
| How the runner knows a task is done | the file left the folder | the row says `done` |
| The conversation that produced a spec | nowhere — unless the user saved a JSON file by hand | `documentations.conversation_history`, stamped by the app when the Architect locks the document `ready` |

## 3. Scope

**In scope**

1. Three tables — `workspaces`, `documentations`, `tasks` — with the constraints and
   the status vocabularies of §5 and §6.
2. A **planning connector**: the only hand that an agent puts on this data, bound to
   one workspace, never taking a path.
3. The batch engine reading its lots from the store: listing `taskified`
   documents, launching one, running its tasks in `position` order, and judging
   completion from the row state.
4. The retirement of the file-based lot machinery and of the `docs/` writing rule in
   the Architect, Todo builder and task-runner personas.
5. Schema level `2 → 3` with an `UPGRADES` entry, and the connector declaration
   reaching existing workspaces.
6. The **conversation capture**: the thread that drafted a documentation travels in
   the documentation's own row, stamped when the Architect locks it `ready` (§9.6).

**Out of scope (deliberately, later lots)**

* Any **UI** for these objects: no dashboard, no third page, no viewer, no editor.
  The user reads and edits the rows through the store itself; the only UI touched is
  the existing Batch dialog's data source (§8.1).
* **Revision history**: one `content` column, updated in place, plus `updated_at`.
* **Any use** of a captured conversation: no replay, no "continue this spec", no
  per-task capture. This lot stores the thread and spends nothing on it (§9.6).
* **Import** of existing `docs/` files or `todos/` lots. Old files stay where they
  are and are simply no longer read.
* Project management notions: task dependencies as data, tags, assignees, estimates,
  due dates, cross-workspace links, moving a workspace row to a new path.
* A **planning MCP tool for the `Chat` agent** (it carries no MCP tools at all today,
  which stays true).

## 4. Vocabulary

* **workspace** — one project folder the user has worked in, identified by its
  canonical path, not by a name the user types.
* **documentation** — one specification document for one workspace. Markdown body,
  one version, a status.
* **task lot** — the set of tasks derived from one documentation, in `position`
  order, plus its **big picture** (one task row flagged `is_big_picture`, the lot's
  map, injected as context on every task turn — the descendant of the `NN == 0` file).
* **task** — one unit of work small enough for one agent session.
* **lot run** — executing one documentation's `ready` tasks, one per conversation
  turn, under the workspace's single lot claim.

## 5. Data model

One store, one file: `<install root>/nojae.db`. Because it is an **install** fact and
planning data is a **project** fact, the hierarchy is explicit:

```
workspaces  1 ──<  documentations  1 ──<  tasks
```

No table below `workspaces` carries a workspace column of its own: a task's workspace
is its documentation's workspace. That is what makes "an agent can never write into
another project's rows" a structural fact (§7.2) rather than a check.

```sql
CREATE TABLE workspaces (
  id           INTEGER PRIMARY KEY,
  path         TEXT    NOT NULL UNIQUE,  -- canonical: realpath, ~ expanded
  label        TEXT    NOT NULL DEFAULT '',
  created_at   TEXT    NOT NULL,         -- UTC, ISO-8601, written by the app
  last_seen_at TEXT    NOT NULL
);

CREATE TABLE documentations (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title        TEXT    NOT NULL,
  content      TEXT    NOT NULL DEFAULT '',   -- markdown, single version
  status       TEXT    NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','ready','taskified',
                                 'in_progress','done','archived')),
  -- JSON session envelope, written by the app only (§9.6); '' = nothing captured
  conversation_history TEXT NOT NULL DEFAULT '',
  created_at   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL,
  UNIQUE (workspace_id, title)
);

CREATE TABLE tasks (
  id               INTEGER PRIMARY KEY,
  documentation_id INTEGER NOT NULL REFERENCES documentations(id) ON DELETE CASCADE,
  title            TEXT    NOT NULL,
  content          TEXT    NOT NULL DEFAULT '',  -- markdown
  position         INTEGER NOT NULL,             -- 0 = big picture, >= 1 run order
  is_big_picture   INTEGER NOT NULL DEFAULT 0,
  state            TEXT    NOT NULL DEFAULT 'ready'
                   CHECK (state IN ('ready','on_going','done','failed')),
  remarks          TEXT    NOT NULL DEFAULT '',
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL,
  UNIQUE (documentation_id, position),
  CHECK (is_big_picture = 0 OR state = 'ready')
);

CREATE UNIQUE INDEX ux_tasks_one_big_picture
  ON tasks(documentation_id) WHERE is_big_picture = 1;
CREATE INDEX ix_documentations_workspace_status
  ON documentations(workspace_id, status);
```

### 5.1 What each constraint is for

Each one is a rule the rest of the feature leans on, not decoration:

* `workspaces.path` UNIQUE on the **canonical** form — two spellings of one folder
  (`./x`, `/abs/x`, `~/dev/x`) must not become two projects with two sets of specs.
* `documentations` UNIQUE per `(workspace_id, title)` — the user names a document by
  its **title** and may supply an id only as a tie-breaker. Uniqueness is what makes
  "the user gives the title" a resolvable reference instead of a guess. A duplicate
  title is refused, never silently renumbered.
* `documentations.conversation_history` `NOT NULL DEFAULT ''` — the empty string is
  "nothing captured yet", and every capture writes a **whole** envelope, never a
  merge into what is already there. A column, not a side table, because it is read
  with the document and never on its own (§9.6).
* `documentations.workspace_id` `ON DELETE CASCADE` — a document of a project that is
  gone from the store is meaningless. (Nothing in this lot deletes a workspace row;
  the rule states the shape for the lot that will.)
* `tasks.documentation_id` `ON DELETE CASCADE` — tasks with no parent document cannot
  be launched by anything, and a lot the UI cannot render is a lot that cannot be run.
* `tasks` UNIQUE per `(documentation_id, position)` — `position` **is** the execution
  order, so two tasks at one position are a bug the store refuses rather than a
  lottery at launch.
* the partial unique index on `is_big_picture` — **exactly one** big picture per lot,
  because it is injected into every task turn and two of them is two maps.
* `CHECK (is_big_picture = 0 OR state = 'ready')` — the big picture is never run, and
  a big picture marked `done` would be a row the runner has to explain.
* the two `CHECK`ed status columns — an unknown status is a typo in a verb, and a
  typo that lands in a row decides whether a lot launches.

### 5.2 Deliberately not modelled

* **`tasks.big_picture_id`** — dropped. It is derivable ("the row of this
  documentation with `is_big_picture = 1`") and a stored copy of a derivable link is
  a second authority that can disagree with the first. If a later lot lets one
  documentation hold several lots, the lot becomes its own table and that is the
  moment a per-lot big picture earns its column.
* `spec_id` on tasks — same link, one level up; the chain covers it.
* **Provenance columns**: no `chat_session_id`, no author. Which agent drafted the
  thread is already a key **inside** `conversation_history`'s envelope, and if a later
  lot wants the tab that ran it, the envelope gains a key — a session-file reader
  ignores unknown keys by design — rather than the schema gaining a column.
* `depends_on`, tags, estimates on tasks.

## 6. Lifecycles

Two state machines, small on purpose: every state is a UI, a refusal and a test.

### 6.1 `documentations.status`

| State | Means | Runnable lot? |
|-------|-------|---------------|
| `draft` | created, still being written | no |
| `ready` | the Architect **locked** the spec as final — the act that also saves the drafting thread (§9.6); waiting to be taskified | no |
| `taskified` | it has a well-formed lot; a human can launch it | **yes** |
| `in_progress` | a lot run has started on it and has not ended | held by the run |
| `done` | every task of the lot is `done` | nothing left to run |
| `archived` | out of every list, reversible | no |

Allowed moves, and who makes them:

| From → to | Who | Rule |
|-----------|-----|------|
| `draft → ready` | the Architect (or the user) | the spec is final |
| `ready → draft` | the Architect (or the user) | only while the document has **no** tasks |
| `ready → ready` | the Architect (or the user) | a **re-lock**: writes no content, refreshes the captured thread (§9.6). The machine's only self-move |
| `ready → taskified` | the Todo builder (or the user) | validated at the moment of the move: exactly one big picture, at least one task, at most `MAX_TASKS_PER_LOT` |
| `taskified → ready` | the user | only through an explicit **discard of the lot**; the tasks are deleted by that same action |
| `taskified → in_progress` | **the runner only**, at launch | takes the workspace's lot claim; an agent cannot ask for this move |
| `in_progress → done` | the runner, at the end of a run whose tasks are all `done` | |
| `in_progress → taskified` | the runner, at the end of a run that left tasks `ready` or `failed` | a stopped or aborted lot is launchable again |
| any of `draft`/`ready`/`taskified`/`done` → `archived` | the user | never from `in_progress`: a running lot is not archivable |
| `archived →` the state it came from | the user | |

`content` is writable while the document is `draft` or `ready`, and refused from
`taskified` onwards. Once a lot exists, editing the spec under its own tasks would
silently separate the map from the territory; the way to change it is
`taskified → ready` (which discards the lot).

The freeze therefore starts at **taskification**, not at the lock. A locked document
stays correctable while its open questions are being answered, and each correction ends
in a re-lock — which is what makes the lock the right moment to save the thread.

### 6.2 `tasks.state`

The user's `not_started` and `ready` name the same thing; the spec keeps **`ready`**,
which is the word already used by the connector verbs and the lot gate.

| State | Means |
|-------|-------|
| `ready` | written, waiting for its turn |
| `on_going` | a turn is running it right now |
| `done` | the task-runner agent declared it finished; this is the **only** evidence the runner accepts |
| `failed` | the retry budget was spent, or the lot was aborted mid-task |

| From → to | Who |
|-----------|-----|
| `ready → on_going` | the runner, just before the task's turn |
| `on_going → done` | the task-runner agent, through the connector |
| `on_going → ready` | the runner, when a turn ended without `done` and retries remain |
| `on_going → failed` | the runner, when the budget is spent or the run is aborted |
| `failed → ready` | the user, to relaunch one task with a new lot launch |

**Stale `on_going` rule.** `on_going` claims "a turn is running this now", and a
restart can end that turn without asking. So a launch on a documentation whose
workspace holds **no** lot claim first moves every `on_going` task of that
documentation back to `ready`. A launch that would collide with a live claim is
refused by the claim itself (unchanged behaviour), so the reset can never step on a
running turn.

### 6.3 Caps (named constants, one place)

| Constant | Value | Replaces |
|----------|-------|----------|
| `MAX_DOCUMENTATION_BYTES` | 64 KiB | `MAX_BATCH_LOT_BYTES` (also the cap for a big-picture body) |
| `MAX_TASK_BYTES` | 32 KiB | — |
| `MAX_TASKS_PER_LOT` | 100 | `MAX_BATCH_TASKS` |
| `MAX_TITLE_CHARS` | 200 | — |
| `MAX_REMARKS_BYTES` | 4 KiB | — |
| `MAX_CONVERSATION_HISTORY_BYTES` | 1 MiB | — (§9.6: a captured thread is text only) |

Today, an oversized big picture is silently dropped at listing time and the lot
still runs. With a store, the cap becomes a **validation**: a lot whose big picture
is over the cap cannot become `taskified`. A rule enforced at write time is worth
more than a note at read time.

## 7. The agent surface: the planning connector

Agents reach this data through a third built-in connector beside `console` and
`fedit`, declared in `mcp_connectors/mcp-settings.default.json` and launched as
`mcp_connectors/planner_mcp.py`.

### 7.1 Why a connector

* There is no other tool channel today: every model-facing verb in the app is an MCP
  tool served by a stdio connector. Inventing an app-native tool surface would be new
  machinery for one feature.
* A connector inherits the app's containment model — it is launched with
  `--root-dir ${NOJAE_PATH_LOCATION}` and is one process per workspace, so "which
  project owns these rows" is answered by the launch, not by the model.
* Rejected: the connector calling the app's own HTTP API. It would need the TLS and
  sign-in plumbing inside a child process, and it makes a task turn call back into
  the server that is running it, next to the very lot claims that exist to serialise
  that server's work.

### 7.2 The binding rule (the load-bearing one)

**No verb takes a path, a workspace id or a workspace name.** The connector is
started with the workspace it belongs to and the store file it writes to
(`${PROJECT_ROOT}/nojae.db`), resolves the workspace row from the first at boot of
the connector process, and stamps every write with it. Consequences:

* the Architect's "identify the workspace, create it if absent" is not the agent's
  job — the connector's first write materialises the row (§9.1). Nothing an agent
  types can misfile a document into another project;
* a read against a project nobody has planned in yet answers *empty*, and **a read
  never creates the row** — "no such workspace" and "nothing written yet" are the
  same state here, and both mean "there is nothing to list";
* a workspace folder that was renamed or moved is a *different* workspace row, and
  its old rows are unreachable. Reporting that is a later lot; what this lot owes is
  the rule, stated once, so no one invents a fuzzy match.

### 7.3 The verbs

Reads:

| Verb | Answers |
|------|---------|
| `current_workspace()` | the bound workspace: id, canonical path, label, whether it already existed |
| `list_documentations(status?)` | id, title, status, `updated_at`, content size — **never the body** |
| `read_documentation(id?, title?)` | one document, body included. A title that matches nothing or several is a refusal naming the candidates |
| `list_task_lot(documentation_id)` | the big picture's title plus each task's id, position, title, state, content size — never a body |
| `read_task(task_id)` | one task, body and remarks included |

Writes:

| Verb | Notes |
|------|-------|
| `create_documentation(title, content)` | inserts as `draft`, answers the id — never as `ready` directly, so no document can be locked without being stamped (§9.6) |
| `update_documentation(documentation_id, title?, content?)` | `content` is always the **whole** markdown, never a patch; refused from `taskified` |
| `set_documentation_status(documentation_id, status)` | the state machine of §6.1, enforced here; moving to `ready` **is the lock**, and a lock that succeeded asks the app for the capture (§9.6) |
| `create_task(documentation_id, position, title, content)` | `position = 0` with the big-picture flag is the lot's map |
| `set_big_picture(documentation_id, content, title?)` | creates or replaces the one `is_big_picture` row |
| `update_task(task_id, title?, content?, position?)` | repositioning that would collide is refused |
| `set_task_state(task_id, state)` | `ready`/`on_going`/`done`/`failed`, honouring §6.2 |
| `append_task_remark(task_id, text)` | one dated bullet appended to `remarks`; over the cap is a refusal, not a truncation |
| `delete_task(documentation_id, task_id)` | |
| `discard_task_lot(documentation_id)` | the `taskified → ready` path of §6.1: deletes the lot in one action |

Rules that hold across them:

* **One write, one transaction**, like the store's own write seam; a validation that
  fails writes nothing at all.
* `content` and `title` are validated before the row is touched: non-empty title
  within its cap, body within its cap, a body that is markdown (it is not parsed —
  it is stored as written and rendered by whoever reads it).
* the state machine is enforced by the **verbs**, and the schema's `CHECK` is the
  net under it. An illegal move is a refusal naming the state found and the state
  asked for.
* `set_documentation_status(..., 'in_progress')` and `'done'` are **not** reachable
  from a connector at all: those two belong to the runner. A model that tries gets a
  refusal saying so, which is also the answer to "can an agent fake a finished lot".
* **`conversation_history` is invisible to this connector**: no verb takes it, no read
  returns it (§9.6). A row's thread must never ride back into the context of the
  session that wrote it, and a model must not be able to invent its own provenance.
  The **lock is the only trigger and the app is the only writer**: an agent can *ask*
  for the save by locking a document, and has no other way to get one.

### 7.4 Scratch files

Agents may still prepare markdown as a file before inserting it — in a scratch
folder **outside** the project (the system temp folder, or the project's own
git-ignored `.tmp`), which is what the `console` connector reaches when a path lies
outside the root. Two facts to keep straight:

* the planning connector never touches a file, and never reads a scratch file — the
  agent supplies the body;
* no planning artifact is ever written **into** the project again. `docs/` and
  `todos/` become ordinary project files, owned by the project.

### 7.5 Personas and the generated block

The three personas change, and the Todo builder's generated block changes with them:

* **Architect**: writes the specification through the planning tools into the store,
  and no longer mentions a `docs/` folder or creates one. Its **last act is the lock**:
  once every open question has an answer and the document is final, it moves the
  document to `ready` — that is what saves the drafting conversation (§9.6). Any
  revision past a lock ends in a re-lock.
* **Todo builder**: writes the lot through the planning tools, never a file; and the
  generated block that today spells the `<prefix><NN>` file conventions is replaced
  by a **lot conventions block rendered from the live constants of the shared module**
  (positions, caps, states, "done is the row saying done"). The drift-guard rule
  stands: the prompt quotes constants, it does not restate them.
* **Task runner**: marks its task `on_going`, works, marks it `done` (and says why in
  a remark when it cannot), and no longer moves any file.

## 8. The batch engine

### 8.1 The dialog, and the two reads

The Batch dialog keeps its shape; what it lists changes:

| Route | Now | After |
|-------|-----|-------|
| `GET /batch/prefixes` | every file prefix in a folder | `GET /batch/documentations` — the **`taskified`** documents of the current workspace, with their task count |
| `GET /batch/tasks?prefix=&dir=` | the numbered files, the big-picture body | `GET /batch/tasks?documentation=<id>` — the lot: big-picture body, and each task's id, position, title, state |
| `POST /batch/lot/claim` / `release` | unchanged | unchanged |

The folder field leaves the dialog (there is no folder); the dropdown's entries read
by title with a task count. An empty dropdown keeps its message, re-pointed at the
Architect and the Todo builder instead of at the file conventions. The claim stays
**per workspace**: two lots on one project still refuse each other, because each
still judges a task by a state another run is writing.

### 8.2 A launch

1. The documentation must be `taskified` for this workspace: anything else is a
   refusal that names the status found.
2. The workspace's claim is taken (unchanged).
3. Stale `on_going` rows are reset (§6.2).
4. A lot with no `ready` task is refused — the descendant of "batch mode refuses an
   empty lot".
5. The documentation goes `in_progress`. What the run is about is **pinned at
   launch**, exactly as the background lot pins its workspace, agent and connection:
   the documentation id, its big-picture body and the list of task ids and positions
   it intends to run. A re-taskification or an edit landing mid-run reaches no task of
   the run.

### 8.3 One task turn

* set the task `on_going` **before** the turn;
* the user message carries the task's identity and **its body, verbatim** — this is
  the inversion of the old rule ("task bodies are never read here"): the app reads
  the row because the model can no longer open a file to find it;
* the big picture still arrives as extra system context on every turn, through the
  same `batchContext` field;
* after the turn, completion is the row: `done` → next task; not `done` → the retry
  path.

The retry machinery is unchanged in shape — `MAX_TASK_RETRIES = 3`, the same
5 s/15 s/30 s ladder, the same context-overflow variant — and its wording changes from
"has not been moved to `todos/done`" to "has not been **marked** `done`". The
decision table remains **two implementations that must agree**: the frontend's
`nextBatchAction` and the backend route's `next_batch_action`.

### 8.4 The end of a run

* all tasks `done` → documentation `done`;
* stopped, aborted, or retries spent → documentation back to `taskified`, the
  unfinished tasks `ready` or `failed`. It is launchable again, and `failed → ready`
  is the user's lever for one task.

## 9. Cross-cutting rules

### 9.1 The workspace row appears on the first write

The row is materialised by the **planning connector's first write** in that
workspace (the Architect is normally the first), using the same canonicalisation the
app's workspace seam already uses: `realpath`, `~` expanded. `label` starts as the
folder's name and is not used to identify anything. A read never creates a row.

### 9.2 Two processes, one file

The app process and each planner connector process open the same store. That is a
deliberate widening of the "one package owns this file" invariant, and it is paid for
with what the store already requires: WAL, `PRAGMA foreign_keys = ON` per connection,
the 5 s busy timeout, and one `BEGIN IMMEDIATE` per write. A connector whose write
cannot get the lock answers a named refusal; it never retries in a loop and never
leaves a half transaction.

### 9.3 One source of the rules

The status vocabularies, the caps, the canonicalisation and the validation are
**one module that both sides import**, following the existing precedent of
`mcp_connectors/path_norm.py` and `policy_shared.py` — modules kept outside `src`
precisely so the stdio connectors and the app read one definition. The `CREATE TABLE`
text is likewise one definition, used by the store's `SCHEMA_STATEMENTS` and by the
level-`3` entry of `UPGRADES`.

The session envelope's `format` name and `version` (§9.6) join that list on the Python
side. They also exist in the frontend's session-file module, and this is the app's known
shape for a shared constant — Python and TypeScript holding one value each, like the
lot's decision table already does in `nextBatchAction` and `next_batch_action`. What
keeps the two honest is criterion 29: a captured envelope is validated by the same
reader rules the Save button uses.

### 9.4 An unusable store stays a named state

The store's boot already answers a state dict instead of raising, and the app bar
shows it. The planning connector reports the same family of facts: a store that
cannot be opened, a schema level the connector does not understand, a write that
could not take the lock. Each is one refusal sentence; none is a traceback, and none
of them takes the app down.

### 9.5 Language

Every refusal this feature adds goes through the message mechanism — a key plus
parameters — and is present in **all shipped catalogues** with the same parameters,
which the existing messages guard asserts.

### 9.6 The drafting conversation travels with the document

A specification without the reasoning that produced it is a document whose *why* is
already lost by the time anyone asks. So each `documentations` row carries the thread
that drafted it. **In this lot the field is written and never read**: it is the raw
material a later lot will use (replay, "continue this spec", decision archaeology), and
storing it now is what keeps that later lot from having to re-ask the question.

**The shape is the session file's shape.** The column holds a JSON document in the very
envelope the workbench's *Save conversation* writes today: a `format` name, a `version`,
the `agentMode` that produced the thread, and a `messages` list of `{role, content}`
turns — `user` and `assistant` only, no `tool_calls`. One shape for both paths, so a
downloaded session file and this column are readable by the same code. The version rides
**inside** the JSON, so a stored thread keeps declaring which shape it is after the app
has moved on — the same trick the session file uses for its own v1→v4 history.

**The app writes it; no agent verb touches it.** Not a preference, a consequence:

* the model does not hold that envelope. Asking it to re-type a thread into a tool
  argument would pay for the thread twice in context and guarantee a lossy copy — the
  browser's own save path deliberately refuses to write tool-loop turns back, because it
  holds preview-capped summaries rather than full ones;
* a field an agent can write is a field an agent can invent, and provenance that a
  model authored is not provenance.

So `create_documentation`, `update_documentation`, `read_documentation` and
`list_documentations` all ignore the column: never an argument, never in an answer
(§7.3). The mechanism is the one that already exists: the app wraps every MCP tool call
at a single site (`_chat_tool_kwargs`'s executor), so it sees a lock the moment the
connector reports one succeeded — no second lookup, no guess from titles.

**When it is captured: at the lock, on request.**

The moment is **a successful move to `ready`** (§6.1) — the Architect's own declaration
that the document is final. Not every turn that touched the row: a thread is saved when
the specification is ready to be locked, which is the point at which the thread means
anything. In practice the agent asks for the save by locking; the app does the saving.

* **Stamped at the end of the locking turn**, not inside the tool call: the model is
  still mid-turn when the lock answers, and the message it writes after the lock — the
  one that says what was decided — is part of the thread worth keeping.
* **A re-lock refreshes.** Revising a locked document and locking it again replaces the
  capture (`ready → ready`, §6.1). One thread per document, as of its most recent lock:
  a document's history is its current thread, not a transcript of every session that
  ever edited it — the append problem, if a later lot wants it, is an envelope problem,
  not a column problem.
* **Nothing is stamped without a lock.** Writing content, creating a document, listing,
  taskifying, and every turn of a lot run leave the column untouched. Since a document
  cannot be created as `ready` and cannot be taskified before it is `ready`, every lot
  that ever runs descends from a document that was locked — and, bar a logged capture
  failure, stamped.
* **One site: the chat turn.** That covers the workbench **and** a lot run, because a
  lot's task turns are posted through the same route — but a task turn can only write
  *tasks* and can never move a document to `ready`, so a run stamps nothing in practice.
* **Past taskification there is no lock to stamp.** Its content is frozen (§6.1), so the
  stored thread is the one that drafted the document — which is exactly the record worth
  having beside a lot that has already run.

**Text only.** An `image_url` part becomes a one-line placeholder naming the image. A
thread is a record of what was *said*, and two screenshots would drop tens of megabytes
of base64 into the install's one shared store, next to the rows every boot reads.

**Bounded.** Over `MAX_CONVERSATION_HISTORY_BYTES`, the **oldest** turns are dropped
until the envelope fits, and the envelope records how many were dropped — an extra key,
which a session-file reader ignores by design. The newest turns are the ones that
explain the document.

**Best-effort.** A capture never fails the turn it belongs to and never leaves a document
half-written: it rides after the document write, in its own transaction, and a failure is
a note in the log. The document is the artifact; the thread is a copy of one. That also
keeps the coupling between the turn and the connector soft: a turn whose writes the app
could not attribute to a document **captures nothing** rather than guessing at a row from
a title, and nothing else about the turn is affected.

**What the server actually holds.** The stored thread is the conversation as the app saw
it: the turns the browser posts (`role` + `content`, already sanitised of control-token
runs by the input model) plus the reply that turn streamed. Two things the UI's own save
file can carry are **not** in it — the reasoning flows, which the browser never posts
back, and the tool-loop turns, which the save path drops anyway. Both are envelope
questions for a later lot (§13.1.14), not reasons to hold this one up.

## 10. Migration and retirement

1. **Schema**: `SCHEMA_VERSION 2 → 3`, with the three tables appended to
   `SCHEMA_STATEMENTS` and an `UPGRADES[2]` entry holding the same statements. The
   store's table vocabulary grows from five to eight names. A file at level 3 with an
   older app still refuses to open it — that rule is untouched.
   `conversation_history` lands with its table, so the capture needs **no migration of
   its own**: there is no level-2 row to retrofit a thread onto.
2. **No data import.** An upgrade adds three empty tables. Old `docs/` files and old
   `todos/` folders stay on disk, unowned and unread.
3. **The connector reaches existing workspaces.** A workspace declaration file is
   seeded once and never overwritten, so a project admitted before this feature has
   no `planner` entry. The built-in connector entries are therefore **re-asserted**
   at the existing seed step: an entry that is absent is added, an entry that exists
   is left byte for byte, mirroring how the boot re-asserts the app-owned agent row.
   `console` and `fedit` follow the same rule, which makes one mechanism for three.
4. **Delete the file-based lot rules**: the prefix pattern, the task-number parser,
   the "why is this not a task" reasoner, the heading scan, the done-folder
   observation, the three folder locks. `core/batch.py` becomes the store-backed lot
   reads of §8.1 — which means the file locks and the deny-list import it carried
   leave with them.
5. **Update the user documentation**: `docs/user/04-mode-lot.md` describes a folder,
   a naming convention and a `done` subfolder that no longer exist.

## 11. Acceptance criteria

Behavioural contracts only — no styling, no attribute asserting.

**Store**

1. A fresh store boots at level 3 with eight tables; a level-2 store boots at level 3
   and keeps every existing row.
2. A level-3 file opened by an app that knows only level 2 is refused, naming the level.
3. Re-opening a level-3 store changes nothing (the upgrade steps run once).
4. The lot invariants hold at the schema level: two tasks at one position, two big
   pictures in one lot, an orphan task, an unknown status, a big picture marked
   `on_going` — all refused.

**Workspace identity**

5. Two spellings of one folder (`~`-prefixed, relative, already-canonical) resolve to
   **one** `workspaces` row.
6. Listing documentations of a project that has never been planned in answers empty
   and creates no row.
7. Rows written from the connector of workspace A are invisible to the connector of
   workspace B, and unreachable by any verb.

**Lifecycle**

8. The two state machines allow exactly the moves of §6.1 and §6.2; every other move
   is a refusal naming both states, and leaves the row untouched.
9. A lot becomes `taskified` only when it has exactly one big picture, at least one
   task, and no more than `MAX_TASKS_PER_LOT`; an over-cap big picture cannot be
   taskified.
10. `content` of a `taskified` document is refused; a lot cannot be discarded while
    its document is `in_progress`.
11. No connector verb can set `in_progress` or `done` on a documentation.
12. A launch on a documentation with no lot claim resets `on_going` tasks to `ready`;
    a launch while the workspace is claimed is refused and changes no row.

**Lot run**

13. The launch's task list is pinned: re-taskifying mid-run changes no task of the
    run.
14. A task turn's message contains that task's body verbatim, and every turn of the
    run carries the lot's big picture as context.
15. A turn that ends with the row not `done` is retried with the ladder and the
    "not marked done" note, up to `MAX_TASK_RETRIES`; then the task is `failed` and
    the documentation is `taskified` again.
16. A run whose tasks are all `done` leaves the documentation `done`.
17. The frontend and backend decision tables answer the same for the same input.
18. Launching a documentation that is not `taskified`, or that has no `ready` task,
    is refused with a message that says what to do next.

**Agent surface**

19. The three personas and the Todo builder's generated block name no file, folder,
    prefix or `done` move; the block's numbers are the live constants (patching a
    constant moves the text); the Architect's instructions end drafting with a lock, and
    with a re-lock after any revision past one.
20. Existing workspaces gain the `planner` entry; a hand-edited declaration keeps its
    own bytes; a connector the user disabled stays disabled.

**Conversation capture**

21. Locking a documentation `ready` leaves its row holding a JSON envelope with the
    session `format` name, a `version`, the `agentMode`, and that thread's
    `user`/`assistant` turns — text the user actually typed and text the model actually
    answered with, **including the message the model produced after the lock** in that
    same turn.
22. No connector verb accepts `conversation_history`, and no read returns it: the body
    a model can see never contains the thread it is standing in.
23. Content written **without** a lock captures nothing, and `create_documentation` never
    yields a `ready` row — so no document reaches a lot without having been locked.
24. A re-lock **replaces** the capture. Two documents locked in one turn both get that
    thread; a document locked in an earlier session keeps its own.
25. An image part in the thread is stored as a named placeholder, and the row grows by
    the placeholder's length, not by the image's.
26. A thread over `MAX_CONVERSATION_HISTORY_BYTES` is stored within the cap with its
    oldest turns dropped and the drop count recorded; nothing about the turn changes.
27. A capture that fails leaves the lock committed and the turn completed.
28. A lot run stamps nothing: task turns write tasks, and no task turn can move a
    documentation to `ready`.
29. The envelope a turn produces validates against the session-file reader the workbench
    already uses — one shape, no second dialect.

## 12. Seams a lot can be cut along

For the Todo builder: these are the natural cohesion boundaries, not an ordering.

1. **The store**: three tables, the shared rules module, level 3 + `UPGRADES`, the
   accessor verbs. Everything else rests here.
2. **The connector**: the planning MCP server, its binding, its tool surface, its
   refusals, the declaration template and the re-assertion step.
3. **The reads**: the batch routes and their payloads; the dialog's dropdown.
4. **The run**: both twins of the loop — the instruction text, the completion check,
   the state writes, the run-end rules.
5. **The words**: the three personas, the generated lot conventions block, the
   catalogues, `docs/user/04-mode-lot.md`.
6. **The capture**: the envelope builder, the lock trigger at the tool-call wrapper, the
   caps and the drop-oldest rule.

4 and 5 depend on 1–3; 2 and 3 are independent of each other. 6 rests on 1 (the column)
and on 2 (the lock being a verb whose success the wrapper can see), and **nothing rests
on it** — the lock itself exists with or without it, only the save is missing. That is
what makes it the one seam that can be deferred to the next lot without stalling this
one, if the Todo builder's budget runs long.

## 13. Decisions

### 13.1 Confirmed

1. **Drop `tasks.big_picture_id`** in favour of "the row with `is_big_picture = 1`"
   (§5.2).
2. **`ready`, not `not_started`**, for a task awaiting its turn.
3. **`in_progress` for a document whose lot is running** — the run state, distinct
   from `taskified`; the document vocabulary therefore has no `on_going`.
4. **A connector that writes the store directly**, from its own process (§7.1, §9.2).
   No route exposes this data: it is not to be reachable over HTTP at all.
5. **Re-asserting built-in connector entries** in an existing workspace's
   `mcp-settings.json` (§10.3) — the alternative is that every existing project needs
   a hand edit before it can plan.
6. **`in_progress` and `done` on a documentation are the runner's only.** `in_progress`
   is set when the run starts its first task, `done` when it finishes the last one; an
   agent cannot mark a specification finished.
7. **Editing a taskified document's content is refused** until its lot is discarded.
8. `done` on a task is **declared by the task-runner agent**, not inferred from a turn
   ending well — the runner only verifies.
9. **No import** of existing `docs/` and `todos/` content, and `docs/` in a project is
   the project's own business from here on (§3).
10. A **`Code`-agent turn can also write** to the planning store (it has MCP tools);
    restricting tools per agent is a later lot.
11. **No planning artifact is ever written to a file** — not to the project, not to a
    `todos/` folder. A scratch file **outside** the project may be used to prepare a
    `content` body, which is always markdown (§7.4).
12. **The taskification step stays manual**: the user names the document (its title,
    optionally its id) and asks the Todo builder for a lot. Nothing taskifies itself.
13. **The capture is requested, not automatic per turn.** Its trigger is a successful
    move to `ready` — the Architect's own act of locking — and the app performs the save
    at the end of that turn (§9.6). A revision past a lock ends in a re-lock, which
    refreshes the thread; the content freeze starts at taskification, not at the lock.
14. **The producer is the app, not the browser**: no route and no client wiring is added
    for it. Accepted cost: the stored thread carries **no reasoning flows** (§9.6).

### 13.2 Nothing open

Item 14 closes the last question. Its one consequence is worth keeping in view rather
than re-opening: because the browser never posts reasoning back to the server, the stored
thread is the conversation as the app saw it — what the user asked and what the agent
answered. If a later lot decides the reasoning matters, raising the envelope's `version`
and switching the producer to the browser (which already builds that envelope for its
Save button) changes **no column and no row**. That is why the format name and the
version live inside the JSON rather than in the schema.
