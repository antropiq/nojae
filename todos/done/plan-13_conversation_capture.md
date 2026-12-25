# plan-13 — The drafting conversation travels with the document

Spec: `docs/specs/planning-store.md` §9.6 (the whole section), §6.1 (the lock
and the re-lock), §11 (Conversation capture: 21–29).

This task adds no behaviour anything else in the lot depends on: the lock
exists without it, only the save is missing. It is the one task that may be
deferred to a later lot.

## Deliver

A successful move of a documentation to `ready` leaves that document's
drafting thread in its own row, written by the app:

* An **envelope builder** — a new core module (`src/core/conversation_capture.py`)
  — producing the session file's shape: the `format` name and `version` from
  `planning_shared`, the `agentMode` that ran the turn, and `messages` as
  `{role, content}` turns, `user` and `assistant` only, no tool-loop turns.
  * **Text only**: an `image_url` part becomes a one-line placeholder naming the
    image; the row grows by the placeholder's length, not the bytes.
  * **Bounded**: over `MAX_CONVERSATION_HISTORY_BYTES` the **oldest** turns are
    dropped until the envelope fits, and the envelope records how many were
    dropped in an extra key (a session-file reader ignores unknown keys).
  * The envelope the builder produces must validate against the same reader
    rules the workbench's Save conversation uses (acceptance 29) — one shape, no
    second dialect.
* **The trigger is one site**: the MCP tool-call wrapper
  (`_chat_tool_kwargs`'s executor, `src/api/routes/turn.py`) already sees every
  tool call. It learns that a `set_documentation_status` call to `ready`
  **succeeded** and records the documentation id on the turn. A turn whose
  writes the app cannot attribute to a document **captures nothing** — it never
  guesses a row from a title.
* **The stamp is at the end of the locking turn**, not inside the tool call: the
  message the model writes after the lock is part of the thread worth keeping.
  The chat route's worker is where the thread it holds (the turns the browser
  posted, plus the reply it streamed) becomes the envelope, written through
  plan-03's accessor, in its own transaction, after the document write.
* **A re-lock replaces** the capture (`ready → ready` writes no content,
  refreshes the thread). Two documents locked in one turn both get that thread;
  a document locked in an earlier session keeps its own. A lot run stamps
  nothing: task turns write tasks, and no task turn can move a document to
  `ready`.
* **Best-effort**: a capture failure is a note in the log, the lock stays
  committed, the turn completes.
* No connector verb takes `conversation_history` and no read returns it —
  assert it, do not assume it.

## Touches

* New: `src/core/conversation_capture.py`
* `src/api/routes/turn.py` (the wrapper records a lock),
  `src/api/routes/chat.py` (the stamp at the turn's end)
* `src/core/appdb/planning.py` (the whole-envelope write),
  `mcp_connectors/planning_shared.py` (the envelope `format`/`version` if plan-01
  left them out)
* New: `tests/test_conversation_capture.py`; extend
  `tests/test_planner_connector.py` (invisibility) and `tests/chat/` for the
  turn-end stamp

## Must not break

* The tool-call wrapper stays one site and gains no second lookup by title.
* Nothing new is posted by the browser and no client wiring is added: the
  producer is the app (spec §13.1.14). The stored thread carries no reasoning
  flows — that is accepted, not a hole to fix here.
* A capture never fails the turn it belongs to and never leaves a document
  half-written.
* The session-file reader's contract (`web/src/features/workbench/composer/
  session-file.ts`) is not forked: same `format` value, same version integer,
  and the drop-count key must be one a reader ignores.
* `tests/test_session_route.py` and the composer session tests stay green.

## Depends on

plan-03 (the column's accessor), plan-05 (the lock is a verb whose success the
wrapper can see).

## Done when

`pytest tests/test_conversation_capture.py tests/chat tests/test_planner_connector.py`
is green and proves spec §11 21–29: a lock leaves the row holding a JSON
envelope with the format name, a version, the `agentMode` and that thread's
user/assistant turns **including the message the model produced after the
lock**; no verb accepts `conversation_history` and no read returns it; content
written without a lock captures nothing and `create_documentation` never yields
a `ready` row; a re-lock replaces the capture and two documents locked in one
turn both get the thread; an image part is stored as a named placeholder; an
over-cap thread is stored within the cap with its oldest turns dropped and the
count recorded; a failed capture leaves the lock committed and the turn
completed; a lot run stamps nothing; and the produced envelope validates
against the session-file reader's rules.
