r"""The planning store's rules, in one definition both sides read.

The store's tables, the two state machines, the caps, the canonical form of a
workspace folder and the validations that guard a write all live here, because
three processes have to agree on them: the app, and the stdio connectors that
run as scripts launched by absolute path and so cannot ``import src``. It is the
same reason :mod:`mcp_connectors.path_norm` and :mod:`mcp_connectors.policy_shared`
sit outside the package: stdlib-only, no FastAPI, no ``src`` import.

Three things a later contributor must not lose:

* **The DDL text is one object.** :data:`PLANNING_SCHEMA_STATEMENTS` is the
  sequence the store appends to its own schema and the same text the level-3
  upgrade step holds, so a create and an upgrade cannot drift apart.
* **The state machines are data, and the question is asked here.**
  :func:`documentation_move` and :func:`task_move` answer with a *reason*, never
  by raising, and a refusal names both states. The schema's ``CHECK`` clauses
  are the net under them, not the rule.
* **Nothing here touches a database or a file.** The canonicalisation is path
  text in, path text out; the validators answer a reason for a caller to turn
  into its own refusal.
"""

import os
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

# -- the schema -----------------------------------------------------------------

#: The three planning tables and the two indexes, in creation order: the text the
#: store creates them from, the text its level-3 upgrade step runs, and the shape
#: the level-4 rebuild copies into.
#:
#: The last ``CHECK`` is the map row's half of the lot run: the big picture is not
#: a step of the run, but it *is* in the run, so it travels ``ready -> on_going ->
#: done`` with its lot and never ``failed``.
PLANNING_SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE workspaces (
      id           INTEGER PRIMARY KEY,
      path         TEXT    NOT NULL UNIQUE,  -- canonical: realpath, ~ expanded
      label        TEXT    NOT NULL DEFAULT '',
      created_at   TEXT    NOT NULL,         -- UTC, ISO-8601, written by the app
      last_seen_at TEXT    NOT NULL
    )
    """,
    """
    CREATE TABLE documentations (
      id           INTEGER PRIMARY KEY,
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title        TEXT    NOT NULL,
      content      TEXT    NOT NULL DEFAULT '',   -- markdown, single version
      status       TEXT    NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','ready','taskified',
                                     'in_progress','done','archived')),
      -- JSON session envelope, written by the app only; '' = nothing captured
      conversation_history TEXT NOT NULL DEFAULT '',
      created_at   TEXT    NOT NULL,
      updated_at   TEXT    NOT NULL,
      UNIQUE (workspace_id, title)
    )
    """,
    """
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
      CHECK (is_big_picture = 0 OR state IN ('ready','on_going','done'))
    )
    """,
    """
    CREATE UNIQUE INDEX ux_tasks_one_big_picture
      ON tasks(documentation_id) WHERE is_big_picture = 1
    """,
    """
    CREATE INDEX ix_documentations_workspace_status
      ON documentations(workspace_id, status)
    """,
)

#: Each table's own ``CREATE TABLE`` text, by name -- the per-table lookup a
#: caller that creates or drops one table at a time asks for.
PLANNING_TABLE_STATEMENTS: dict[str, str] = {
    "workspaces": PLANNING_SCHEMA_STATEMENTS[0],
    "documentations": PLANNING_SCHEMA_STATEMENTS[1],
    "tasks": PLANNING_SCHEMA_STATEMENTS[2],
}

#: The level-4 step: the statements that give an existing ``tasks`` table the
#: current shape. SQLite relaxes no ``CHECK`` in place, so the table is rebuilt
#: beside itself -- created from :data:`PLANNING_TABLE_STATEMENTS` so a create and
#: an upgrade cannot drift apart -- every row copied with its own id, the old
#: table dropped, and the partial unique index (which went with it) recreated.
PLANNING_TASKS_REBUILD: tuple[str, ...] = (
    PLANNING_TABLE_STATEMENTS["tasks"].replace(
        "CREATE TABLE tasks", "CREATE TABLE tasks_level_4", 1
    ),
    "INSERT INTO tasks_level_4 (id, documentation_id, title, content, position,"
    " is_big_picture, state, remarks, created_at, updated_at)"
    " SELECT id, documentation_id, title, content, position, is_big_picture,"
    " state, remarks, created_at, updated_at FROM tasks",
    "DROP TABLE tasks",
    "ALTER TABLE tasks_level_4 RENAME TO tasks",
    "CREATE UNIQUE INDEX ux_tasks_one_big_picture"
    " ON tasks(documentation_id) WHERE is_big_picture = 1",
)

#: The level of the file this connector may serve, recorded in
#: ``PRAGMA user_version``. The app writes it and the connector refuses every
#: other level, so the two processes cannot disagree about which file they may
#: serve.
SCHEMA_LEVEL = 5

#: How long this file's writers wait for the lock before giving up, in
#: milliseconds: the one timeout both processes carry.
BUSY_TIMEOUT_MS = 5000

# -- the vocabularies ----------------------------------------------------------

#: ``documentations.status``, the words the schema's ``CHECK`` spells.
DRAFT = "draft"
READY = "ready"
TASKIFIED = "taskified"
IN_PROGRESS = "in_progress"
DONE = "done"
ARCHIVED = "archived"

DOCUMENTATION_STATUSES: tuple[str, ...] = (
    DRAFT,
    READY,
    TASKIFIED,
    IN_PROGRESS,
    DONE,
    ARCHIVED,
)

#: ``tasks.state``. The user's ``not_started`` and ``ready`` name the same thing;
#: ``ready`` is the word the verbs and the lot gate use.
TASK_READY = "ready"
ON_GOING = "on_going"
TASK_DONE = "done"
FAILED = "failed"

TASK_STATES: tuple[str, ...] = (TASK_READY, ON_GOING, TASK_DONE, FAILED)

#: The two moves a connector may never ask for: they belong to the lot runner.
RUNNER_ONLY_STATUSES: frozenset[str] = frozenset({IN_PROGRESS, DONE})

#: The states a document's body may still be written in. The freeze starts at
#: taskification, not at the lock: a locked document stays correctable, and each
#: correction ends in a re-lock.
CONTENT_WRITABLE_STATUSES: frozenset[str] = frozenset({DRAFT, READY})

#: The states a document may be archived from -- never ``in_progress``, because a
#: running lot is not archivable.
ARCHIVABLE_STATUSES: frozenset[str] = frozenset(
    {DRAFT, READY, TASKIFIED, DONE}
)

# -- the two state machines ----------------------------------------------------

#: Why a move was refused, as a code the caller turns into its own refusal.
REASON_UNKNOWN_STATE = "unknown_state"
REASON_NOT_ALLOWED = "not_allowed"
REASON_RUNNER_ONLY = "runner_only"
REASON_HAS_TASKS = "has_tasks"
REASON_PRIOR_STATE_REQUIRED = "prior_state_required"

#: ``documentations.status``: ``{from: (to, ...)}``. ``ready -> ready`` is the
#: re-lock and the machine's only self-move; ``archived`` is left out as a *from*
#: state because the state a document comes back to is the one it was archived
#: *from*, which the caller holds and :func:`unarchive_target` answers from.
DOCUMENTATION_MOVES: dict[str, tuple[str, ...]] = {
    DRAFT: (READY, ARCHIVED),
    READY: (DRAFT, READY, TASKIFIED, ARCHIVED),
    TASKIFIED: (READY, IN_PROGRESS, ARCHIVED),
    IN_PROGRESS: (DONE, TASKIFIED),
    DONE: (ARCHIVED,),
}

#: ``tasks.state``: ``{from: (to, ...)}``. The map row walks the same machine, but
#: only its run half -- ``ready -> on_going -> done``, never ``failed`` -- which is
#: the lot runner's own rule, spelled where the runner writes.
TASK_MOVES: dict[str, tuple[str, ...]] = {
    TASK_READY: (ON_GOING,),
    ON_GOING: (TASK_DONE, TASK_READY, FAILED),
    FAILED: (TASK_READY,),
}


@dataclass(frozen=True)
class Move:
    """The answer to "may this state become that one".

    ``reason`` is ``None`` for a legal move and a code from the ``REASON_*``
    names otherwise; ``from_state`` and ``to_state`` are always both present,
    because a refusal that does not name the two states is not a refusal.
    """

    from_state: str
    to_state: str
    reason: str | None


def documentation_move(
    current: str,
    requested: str,
    *,
    has_tasks: bool = False,
    runner: bool = False,
) -> Move:
    """Is ``current -> requested`` a legal move of ``documentations.status``?

    Two facts the table cannot hold, both from the caller -- the only side that
    knows them:

    * ``has_tasks``: ``ready -> draft`` is allowed only while the document has
      **no** tasks;
    * ``runner``: ``in_progress`` and ``done`` belong to the lot run, so a caller
      that is not the run is refused the move whatever the table says.
    """
    if current not in DOCUMENTATION_STATUSES or requested not in DOCUMENTATION_STATUSES:
        return Move(current, requested, REASON_UNKNOWN_STATE)
    if requested in RUNNER_ONLY_STATUSES and not runner:
        return Move(current, requested, REASON_RUNNER_ONLY)
    if current == ARCHIVED:
        return Move(current, requested, REASON_PRIOR_STATE_REQUIRED)
    if requested not in DOCUMENTATION_MOVES.get(current, ()):
        return Move(current, requested, REASON_NOT_ALLOWED)
    if current == READY and requested == DRAFT and has_tasks:
        return Move(current, requested, REASON_HAS_TASKS)
    return Move(current, requested, None)


def task_move(current: str, requested: str) -> Move:
    """Is ``current -> requested`` a legal move of ``tasks.state``?"""
    if current not in TASK_STATES or requested not in TASK_STATES:
        return Move(current, requested, REASON_UNKNOWN_STATE)
    if requested not in TASK_MOVES.get(current, ()):
        return Move(current, requested, REASON_NOT_ALLOWED)
    return Move(current, requested, None)


def unarchive_target(current: str, prior_state: str | None) -> Move:
    """Where an ``archived`` document goes back to, and whether that is allowed.

    The prior state is **not** stored here: it is a fact about the row the caller
    holds, so it is asked for rather than invented. A document whose prior state
    is missing or no longer a status cannot be un-archived, and says which of the
    two is wrong.
    """
    if current != ARCHIVED:
        return Move(current, prior_state or "", REASON_NOT_ALLOWED)
    if prior_state is None:
        return Move(current, prior_state or "", REASON_PRIOR_STATE_REQUIRED)
    if prior_state not in DOCUMENTATION_STATUSES:
        return Move(current, prior_state, REASON_UNKNOWN_STATE)
    return Move(current, prior_state, None)


# -- the caps ------------------------------------------------------------------

MAX_DOCUMENTATION_BYTES = 64 * 1024
MAX_TASK_BYTES = 32 * 1024
MAX_TASKS_PER_LOT = 100
MAX_TITLE_CHARS = 200
MAX_REMARKS_BYTES = 4 * 1024
MAX_CONVERSATION_HISTORY_BYTES = 1024 * 1024

# -- the session envelope ------------------------------------------------------

#: The ``format`` name and ``version`` a captured drafting thread declares. The
#: workbench's session-file module holds the same two values in TypeScript; one
#: shape for both paths is what lets a downloaded session file and this column be
#: read by the same code.
SESSION_FORMAT = "nojae-chat-session"
SESSION_VERSION = 4

# -- the workspace's canonical form --------------------------------------------


def canonical_workspace_path(text: str) -> str:
    """One folder, one string: ``~`` expanded then ``realpath``.

    The same answer the app's workspace seam gives, which is the point: two
    spellings of one folder must be one ``workspaces`` row, so the connector and
    the app cannot hold two rules that disagree.
    """
    return os.path.realpath(os.path.expanduser((text or "").strip()))


# -- the validators ------------------------------------------------------------

#: Why a value was refused, as a code the caller turns into its own refusal.
REASON_EMPTY_TITLE = "empty_title"
REASON_TITLE_TOO_LONG = "title_too_long"
REASON_BODY_TOO_LARGE = "body_too_large"
REASON_REMARKS_TOO_LARGE = "remarks_too_large"
REASON_BAD_POSITION = "bad_position"
REASON_NO_BIG_PICTURE = "no_big_picture"
REASON_SEVERAL_BIG_PICTURES = "several_big_pictures"
REASON_EMPTY_LOT = "empty_lot"
REASON_LOT_TOO_LARGE = "lot_too_large"
REASON_BIG_PICTURE_TOO_LARGE = "big_picture_too_large"
REASON_HISTORY_TOO_LARGE = "history_too_large"


def _byte_size(text: str) -> int:
    return len((text or "").encode("utf-8"))


def validate_title(title: str | None) -> str | None:
    """A reason when ``title`` is blank or over :data:`MAX_TITLE_CHARS`."""
    text = (title or "").strip()
    if not text:
        return REASON_EMPTY_TITLE
    if len(text) > MAX_TITLE_CHARS:
        return REASON_TITLE_TOO_LONG
    return None


def validate_documentation_body(content: str | None) -> str | None:
    """A reason when a documentation body is over :data:`MAX_DOCUMENTATION_BYTES`."""
    if _byte_size(content) > MAX_DOCUMENTATION_BYTES:
        return REASON_BODY_TOO_LARGE
    return None


def validate_task_body(content: str | None) -> str | None:
    """A reason when a task body is over :data:`MAX_TASK_BYTES`."""
    if _byte_size(content) > MAX_TASK_BYTES:
        return REASON_BODY_TOO_LARGE
    return None


def validate_remarks(remarks: str | None) -> str | None:
    """A reason when remarks are over :data:`MAX_REMARKS_BYTES`."""
    if _byte_size(remarks) > MAX_REMARKS_BYTES:
        return REASON_REMARKS_TOO_LARGE
    return None


def validate_position(position: object) -> str | None:
    """A reason when ``position`` is not a non-negative integer.

    ``bool`` is refused with the rest: it is an ``int`` in Python and a position
    of ``True`` is a caller that passed the wrong thing.
    """
    if isinstance(position, bool) or not isinstance(position, int):
        return REASON_BAD_POSITION
    if position < 0:
        return REASON_BAD_POSITION
    return None


@dataclass(frozen=True)
class TaskRow:
    """The two fields of a task row the lot-shape check reads."""

    is_big_picture: bool
    content: str = ""


def validate_lot_shape(rows: Iterable[TaskRow]) -> str | None:
    """Is this a lot a document may be ``taskified`` with?

    Four conditions, all of them the ones the ``ready -> taskified`` move is
    validated on: exactly one big picture, at least one task beside the map, no
    more than :data:`MAX_TASKS_PER_LOT` rows, and a big-picture body inside
    :data:`MAX_DOCUMENTATION_BYTES`. The rows are handed in by the caller, which
    is the only side that knows the lot.

    A lot is its map **and** its steps: a map with no step is the shape the
    ``empty_lot`` answer names, which is why the count excludes the big picture.
    """
    tasks = list(rows)
    pictures = [row for row in tasks if row.is_big_picture]
    steps = [row for row in tasks if not row.is_big_picture]
    if not pictures:
        return REASON_NO_BIG_PICTURE
    if len(pictures) > 1:
        return REASON_SEVERAL_BIG_PICTURES
    if not steps:
        return REASON_EMPTY_LOT
    if len(tasks) > MAX_TASKS_PER_LOT:
        return REASON_LOT_TOO_LARGE
    if _byte_size(pictures[0].content) > MAX_DOCUMENTATION_BYTES:
        return REASON_BIG_PICTURE_TOO_LARGE
    return None


def validate_conversation_history(envelope: str | None) -> str | None:
    """A reason when a captured thread is over :data:`MAX_CONVERSATION_HISTORY_BYTES`."""
    if _byte_size(envelope) > MAX_CONVERSATION_HISTORY_BYTES:
        return REASON_HISTORY_TOO_LARGE
    return None


# -- the connector's refusals ---------------------------------------------------
#


class PlanningRefusal(Exception):
    """A refusal the model reads: one sentence, and nothing was changed.

    It lives here rather than in the connector so every module that turns a rule
    into a sentence raises the same type, and a caller catches exactly one.
    """


# The stdio connector cannot import ``src.core.messages``, so its refusal
# sentences are built here instead -- once, the way
# :func:`mcp_connectors.policy_shared.refusal_message` is the single wording the
# Editor pane and both file connectors speak. One rule, one sentence: a model
# that reads two phrasings of one rule starts arguing with them.

#: The store cannot be opened, or is not the file the connector was given.
REFUSAL_STORE = (
    "The planning store at {path} cannot be opened ({error}). Nothing was read "
    "or written; this connector serves one store, given at startup."
)

#: The file is at a schema level this connector does not understand.
REFUSAL_STORE_LEVEL = (
    "The planning store at {path} is at schema level {found}, and this connector "
    "understands level {known}; nothing was read or written."
)

#: The file is not a database at all, or answers nonsense at its first question.
REFUSAL_STORE_UNUSABLE = (
    "The planning store at {path} is not a usable database ({error}). Nothing "
    "was read or written."
)

#: The workspace the connector was launched on is not a folder.
REFUSAL_NOT_A_FOLDER = (
    "{path} is not a folder, so this connector has no workspace to serve. It is "
    "launched on the project folder it belongs to."
)

#: A row that belongs to another workspace, or to no row at all. One sentence for
#: both: telling them apart would describe another project's rows.
REFUSAL_ROW_UNKNOWN = (
    "No {what} in this workspace ({folder}). This connector serves the rows of "
    "the folder it was launched on and nothing else."
)

#: A documentation title that names nothing -- with the titles the workspace has.
REFUSAL_TITLE_UNKNOWN = (
    "No documentation titled {title!r} in this workspace ({folder}). Titles "
    "here: {available}."
)

#: A title that names more than one document, listing what it matched.
REFUSAL_TITLE_AMBIGUOUS = (
    "The title {title!r} matches {count} documentations in this workspace "
    "({folder}): {candidates}. Ask by id."
)

#: A status word that is not one of the six.
REFUSAL_STATUS_UNKNOWN = (
    "{status!r} is not a documentation status; the statuses are {expected}."
)

#: A move one of the two machines does not allow, naming both states and the
#: reason: "never" and "not from this state" are different answers.
REFUSAL_MOVE = (
    "A documentation cannot go from {current} to {requested} ({reason}). The "
    "row is untouched."
)

#: A move only the lot run may make. This is the answer to "can an agent fake a
#: finished lot", so it names the owner of the two states rather than the rule.
REFUSAL_RUNNER_ONLY = (
    "{requested} belongs to the lot runner: no connector verb can move a "
    "documentation there, and nothing was written."
)

#: ``taskified -> ready`` is the machine's, but only the lot discard makes it.
REFUSAL_DISCARD_ONLY = (
    "A taskified documentation goes back to ready only by discarding its lot: "
    "ask for discard_task_lot, which deletes the tasks in the same breath. "
    "Nothing was written."
)

#: A task move ``tasks.state`` does not allow.
REFUSAL_TASK_MOVE = (
    "A task cannot go from {current} to {requested} ({reason}). The row is "
    "untouched."
)

#: The map row's state is the lot run's to write, never the agent's.
REFUSAL_MAP_NOT_RUN = (
    "The big picture is the lot's map: the lot run moves its state, an agent "
    "cannot, and nothing was written."
)

#: A state word that is not one of the four.
REFUSAL_TASK_STATE_UNKNOWN = (
    "{state!r} is not a task state; the states are {expected}."
)

#: The map has its own verb, so ``update_task`` is not how its body changes.
REFUSAL_MAP_OWN_VERB = (
    "That row is the lot's big picture: set_big_picture writes it, and its "
    "position stays 0. Nothing was written."
)

#: An update naming no field would be a write that changes nothing.
REFUSAL_NOTHING_TO_WRITE = (
    "Nothing was asked for: give a title, a content, or both. Nothing was "
    "written."
)

#: An empty remark bullet says nothing, and the column is a record.
REFUSAL_EMPTY_REMARK = "The remark is empty. Nothing was appended."

#: A lot is discarded from ``taskified``, never from a run in flight or a draft.
REFUSAL_DISCARD_STATUS = (
    "There is no taskified lot to discard: this documentation is {status}. "
    "Nothing was written."
)

#: A title that is blank or past its cap -- the validator's own reason travels.
REFUSAL_TITLE_INVALID = (
    "title: {reason} -- a title is not empty and holds at most {cap} characters."
)

#: A body past the cap it is held to. ``what`` names which cap was applied.
REFUSAL_BODY_TOO_LARGE = (
    "content: the {what} is {size} bytes, over the {cap}-byte cap."
)

#: Remarks are appended, never truncated, so this refusal changes nothing.
REFUSAL_REMARKS_TOO_LARGE = (
    "the remark would make this task's remarks {size} bytes, over the {cap}-byte "
    "cap. Nothing was appended: say it in fewer words, or in another call."
)

#: A position that is not a non-negative integer.
REFUSAL_POSITION_INVALID = (
    "position: {position!r} is not a position -- it is a whole number, 1 onwards "
    "for the run order."
)

#: Position 0 is the map's, and the map has its own verb.
REFUSAL_POSITION_RESERVED = (
    "position: 0 is the lot's big picture, which set_big_picture writes; a task "
    "takes a position of 1 or more."
)

#: Two rows at one position are a lottery at launch, so the store refuses it and
#: so does this: ``position`` is the execution order, never resolved by
#: renumbering the other row.
REFUSAL_POSITION_TAKEN = (
    "position {position} in this lot already belongs to {title!r}. A colliding "
    "position is refused, never resolved by renumbering another task."
)

#: A lot the ``ready -> taskified`` move cannot accept, with the reason found.
REFUSAL_LOT_SHAPE = (
    "This lot cannot be taskified ({reason}). It needs exactly one big picture, "
    "at least one task beside it, at most {cap} rows in all, and a big-picture "
    "body inside {body_cap} bytes. The status is unchanged."
)

#: A title the workspace already holds: titles are how a document is addressed.
REFUSAL_TITLE_TAKEN = (
    "title: {folder} already has a documentation titled {title!r}. Titles are how "
    "a document is addressed, so a duplicate is refused, never renumbered."
)

#: A body or a lot written on a document whose state no longer allows it.
REFUSAL_FROZEN = (
    "A documentation that is {status} has a frozen {what}: a body and a lot are "
    "written while the document is draft or ready. Discard the lot to change it."
)

#: The guarded ``UPDATE`` changed no row: another writer moved it mid-flight.
REFUSAL_ROW_MOVED = (
    "A {what} changed while this write was in flight, so nothing was written. "
    "Read it again and repeat the move."
)

#: A ``UNIQUE`` or a ``CHECK`` the verbs' own checks did not see first -- the
#: schema is the net under them, not the rule, and a net still says what it held.
REFUSAL_WRITE_CONFLICT = (
    "The write conflicts with a rule of the store ({error}), so nothing was "
    "written. Read the rows again and repeat the move."
)

#: Another writer held the store's lock for longer than the busy timeout. Named
#: apart from "unusable", because the store is fine and the work can be retried.
REFUSAL_STORE_BUSY = (
    "The planning store at {path} is held by another writer ({error}). Nothing "
    "was read or written; ask again once the other writer has finished."
)

#: No verb was usable at all: the process was never bound to a folder and a store.
REFUSAL_UNBOUND = (
    "This connector is not bound to a workspace and a store. It is launched "
    "with the project folder it serves (--root-dir) and the store file "
    "(--store), and it answers nothing before that."
)


def store_refusal(template: str, **params: Any) -> str:
    """One refusal sentence, built from a template above and its parameters."""
    return template.format(**params)
