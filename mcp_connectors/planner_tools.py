"""The planning connector's write verbs: the rules, and the row work each does.

Every rule here is read from :mod:`mcp_connectors.planning_shared` — the two
state machines, the caps, the validations, the lot shape — because the app
enforces the same ones on the same rows, and two copies of a rule is how one of
them starts lying. What lives here is only what a connector adds: the guarded
``UPDATE``, the row resolution scoped to its one workspace, and the refusal
sentence a model reads when a rule says no.

Three things a later contributor must not lose:

* **Validation happens before a row is touched.** A refused verb raises, so the
  caller rolls its transaction back and nothing is written at all — not even the
  workspace row that ``create_documentation`` is the first write to make.
* **A position is never renumbered.** Two tasks at one position are a lottery at
  launch, so a create or a reposition that would collide is a refusal naming the
  row that already holds the place.
* **``conversation_history`` is invisible here.** No verb takes it and none
  returns it: the app is its only writer, and the lock is its only trigger.

These are the verbs' bodies, not the verbs: :mod:`mcp_connectors.planner_mcp`
owns the server, the handle and the one ``BEGIN IMMEDIATE`` a write is, and it
calls one body per call and answers the row that body wrote.
"""

import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol

try:  # imported as part of the package (tests, `python -m mcp_connectors...`)
    from . import planning_shared as shared
except ImportError:  # run as a plain script path, as the declaration does
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import planning_shared as shared  # type: ignore[no-redef]


class Connection(Protocol):
    """The one ability these verbs need from a handle: running a statement.

    Named structurally rather than as ``sqlite3.Connection`` because the store's
    own module is the app's only SQL importer — the connector process opens the
    handle there and passes it in, so the verbs never name the driver.
    """

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> Any:
        """Run one statement, answering the cursor it made."""


def _now() -> str:
    """The stamp a row here is written with: UTC, ISO-8601, the app's own form."""
    return datetime.now(UTC).isoformat(timespec="seconds")


def _size(text: str | None) -> int:
    """A body's size in bytes — the unit every cap of the shared module speaks."""
    return len((text or "").encode("utf-8"))


def _refuse(template: str, **params: Any) -> shared.PlanningRefusal:
    """One refusal sentence, built from the shared module's wording."""
    return shared.PlanningRefusal(shared.store_refusal(template, **params))


def _folder_name(workspace: str) -> str:
    """The label a workspace row starts with: its folder's name, never an id."""
    cleaned = workspace.replace("\\", "/").rstrip("/")
    return cleaned.rsplit("/", 1)[-1] or cleaned


#: Why a move was refused, in the words a model can act on: the shared module
#: answers a code, and a refusal that only echoed the code would speak the
#: machine's vocabulary instead of the rule it enforces.
_MOVE_REASONS: dict[str, str] = {
    shared.REASON_UNKNOWN_STATE: "one of the two states is not a state of this row",
    shared.REASON_NOT_ALLOWED: "the state machine has no such move",
    shared.REASON_HAS_TASKS: "a document that already has tasks cannot go back to draft",
    shared.REASON_PRIOR_STATE_REQUIRED: "it is archived, and the user decides where it returns",
    shared.REASON_RUNNER_ONLY: "that state belongs to the lot runner",
}


def _reason(code: str) -> str:
    """A move's refusal code as the clause a sentence interpolates."""
    return _MOVE_REASONS.get(code, code)


# -- resolving a row inside the caller's transaction ---------------------------

_DOCUMENTATION_COLUMNS: tuple[str, ...] = (
    "id",
    "title",
    "status",
    "content",
    "updated_at",
)

_TASK_COLUMNS: tuple[str, ...] = (
    "id",
    "documentation_id",
    "title",
    "content",
    "position",
    "is_big_picture",
    "state",
    "remarks",
)


def _record(names: tuple[str, ...], values: tuple[Any, ...]) -> dict[str, Any]:
    """One row as a mapping, the column names being the vocabulary."""
    return dict(zip(names, values, strict=True))


def _task_row(values: tuple[Any, ...]) -> dict[str, Any]:
    """One task row, its flag turned back into a bool for the model."""
    row = _record(_TASK_COLUMNS, values)
    row["is_big_picture"] = bool(row["is_big_picture"])
    return row


def _documentation(
    conn: Connection, workspace: str, documentation_id: Any
) -> dict[str, Any]:
    """One documentation of ``workspace``, or the refusal saying it has none."""
    found = conn.execute(
        "SELECT d.id, d.title, d.status, d.content, d.updated_at"
        " FROM documentations d JOIN workspaces w ON w.id = d.workspace_id"
        " WHERE d.id = ? AND w.path = ?",
        (documentation_id, workspace),
    ).fetchone()
    if found is None:
        raise _refuse(
            shared.REFUSAL_ROW_UNKNOWN,
            what=f"documentation with id {documentation_id}",
            folder=workspace,
        )
    return _record(_DOCUMENTATION_COLUMNS, found)


def _task(conn: Connection, workspace: str, task_id: Any) -> dict[str, Any]:
    """One task of ``workspace``, or the refusal saying it has none."""
    found = conn.execute(
        "SELECT t.id, t.documentation_id, t.title, t.content, t.position,"
        " t.is_big_picture, t.state, t.remarks"
        " FROM tasks t JOIN documentations d ON d.id = t.documentation_id"
        " JOIN workspaces w ON w.id = d.workspace_id"
        " WHERE t.id = ? AND w.path = ?",
        (task_id, workspace),
    ).fetchone()
    if found is None:
        raise _refuse(
            shared.REFUSAL_ROW_UNKNOWN, what=f"task with id {task_id}", folder=workspace
        )
    return _task_row(found)


def _position_holder(
    conn: Connection,
    documentation_id: Any,
    position: int,
    exclude: Any = None,
) -> str | None:
    """The title of the row holding ``position`` in this lot, its own id excluded."""
    for row_id, title in conn.execute(
        "SELECT id, title FROM tasks WHERE documentation_id = ? AND position = ?",
        (documentation_id, position),
    ).fetchall():
        if exclude is None or int(row_id) != int(exclude):
            return str(title)
    return None


# -- the checks a write passes before it touches a row -------------------------


def _writable(documentation: dict[str, Any], what: str) -> None:
    """Refuse a body or a lot written on a document past its writable states."""
    if documentation["status"] not in shared.CONTENT_WRITABLE_STATUSES:
        raise _refuse(shared.REFUSAL_FROZEN, status=documentation["status"], what=what)


def _checked_title(
    conn: Connection, workspace: str, title: str | None, own: Any = None
) -> str:
    """A title that is present, within its cap, and not another document's."""
    wanted = (title or "").strip()
    problem = shared.validate_title(wanted)
    if problem is not None:
        raise _refuse(
            shared.REFUSAL_TITLE_INVALID, reason=problem, cap=shared.MAX_TITLE_CHARS
        )
    found = conn.execute(
        "SELECT d.id FROM documentations d JOIN workspaces w ON w.id = d.workspace_id"
        " WHERE w.path = ? AND d.title = ?",
        (workspace, wanted),
    ).fetchone()
    if found is not None and (own is None or int(found[0]) != int(own)):
        raise _refuse(shared.REFUSAL_TITLE_TAKEN, folder=workspace, title=wanted)
    return wanted


def _checked_body(content: str) -> None:
    """A documentation body (a big picture's included) inside its own cap."""
    if shared.validate_documentation_body(content) is not None:
        raise _refuse(
            shared.REFUSAL_BODY_TOO_LARGE,
            what="documentation body",
            size=_size(content),
            cap=shared.MAX_DOCUMENTATION_BYTES,
        )


def _checked_task_body(content: str) -> None:
    """A task body inside its own, smaller cap."""
    if shared.validate_task_body(content) is not None:
        raise _refuse(
            shared.REFUSAL_BODY_TOO_LARGE,
            what="task body",
            size=_size(content),
            cap=shared.MAX_TASK_BYTES,
        )


def _checked_position(position: Any) -> int:
    """A position a task row may take: whole, non-negative, and not the map's 0."""
    problem = shared.validate_position(position)
    if problem is not None:
        raise _refuse(shared.REFUSAL_POSITION_INVALID, position=position)
    if position == 0:
        raise _refuse(shared.REFUSAL_POSITION_RESERVED)
    return int(position)


def _checked_position_free(
    conn: Connection,
    documentation_id: Any,
    position: int,
    exclude: Any = None,
) -> None:
    """Refuse a position another row holds — never renumber that row away."""
    holder = _position_holder(conn, documentation_id, position, exclude=exclude)
    if holder is not None:
        raise _refuse(shared.REFUSAL_POSITION_TAKEN, position=position, title=holder)


def _guarded_update(
    conn: Connection, sql: str, params: tuple[Any, ...], what: str
) -> None:
    """Run the one ``UPDATE`` a verb makes, refusing when it matched no row."""
    if conn.execute(sql, params).rowcount == 0:
        raise _refuse(shared.REFUSAL_ROW_MOVED, what=what)


def _lot_problem(conn: Connection, documentation_id: Any) -> str | None:
    """The lot-shape verdict of one documentation's rows."""
    rows = [
        shared.TaskRow(is_big_picture=bool(values[0]), content=values[1])
        for values in conn.execute(
            "SELECT is_big_picture, content FROM tasks WHERE documentation_id = ?",
            (documentation_id,),
        ).fetchall()
    ]
    return shared.validate_lot_shape(rows)


# -- the verbs ------------------------------------------------------------------


def create_documentation(
    conn: Connection, workspace: str, title: str, content: str = ""
) -> dict[str, Any]:
    """Insert one documentation as ``draft``, materialising the workspace row.

    Never ``ready``: a document that was never locked was never captured, and the
    lock is the app's moment to save the thread that drafted it. This is the
    connector's first write, so it is what makes the workspace row exist.
    """
    wanted = _checked_title(conn, workspace, title)
    _checked_body(content)
    stamp = _now()
    conn.execute(
        "INSERT INTO workspaces (path, label, created_at, last_seen_at)"
        " VALUES (?, ?, ?, ?) ON CONFLICT(path) DO NOTHING",
        (workspace, _folder_name(workspace), stamp, stamp),
    )
    workspace_id = conn.execute(
        "SELECT id FROM workspaces WHERE path = ?", (workspace,)
    ).fetchone()[0]
    created = conn.execute(
        "INSERT INTO documentations (workspace_id, title, content, status,"
        " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (workspace_id, wanted, content, shared.DRAFT, stamp, stamp),
    ).lastrowid
    return _documentation(conn, workspace, created)


def update_documentation(
    conn: Connection,
    workspace: str,
    documentation_id: Any,
    title: str | None = None,
    content: str | None = None,
) -> dict[str, Any]:
    """Replace a document's title, its whole body, or both.

    ``content`` is always the whole markdown, never a patch, and both fields are
    refused from ``taskified`` onwards: editing the map under its own tasks is
    exactly what the ``taskified -> ready`` discard exists to prevent.
    """
    if title is None and content is None:
        raise _refuse(shared.REFUSAL_NOTHING_TO_WRITE)
    documentation = _documentation(conn, workspace, documentation_id)
    _writable(documentation, "body")
    fields: dict[str, Any] = {}
    if title is not None:
        fields["title"] = _checked_title(conn, workspace, title, own=documentation["id"])
    if content is not None:
        _checked_body(content)
        fields["content"] = content
    assignments = ", ".join(f"{column} = ?" for column in (*fields, "updated_at"))
    _guarded_update(
        conn,
        f"UPDATE documentations SET {assignments} WHERE id = ? AND status = ?",
        (*fields.values(), _now(), documentation["id"], documentation["status"]),
        f"documentation {documentation['id']}",
    )
    return _documentation(conn, workspace, documentation["id"])


def set_documentation_status(
    conn: Connection, workspace: str, documentation_id: Any, status: str
) -> dict[str, Any]:
    """Move a documentation through ``documentations.status``, §6.1.

    ``in_progress`` and ``done`` are refused whatever the table says: they belong
    to the lot run, so an agent that could reach them could fake a finished lot.
    ``taskified -> ready`` is refused too, because only a lot discard makes it.

    The answer carries ``locked``: a move **to** ``ready`` is the lock, and the
    app's capture rides on seeing this verb answer one.
    """
    if status in shared.RUNNER_ONLY_STATUSES:
        raise _refuse(shared.REFUSAL_RUNNER_ONLY, requested=status)
    if status not in shared.DOCUMENTATION_STATUSES:
        raise _refuse(
            shared.REFUSAL_STATUS_UNKNOWN,
            status=status,
            expected=", ".join(shared.DOCUMENTATION_STATUSES),
        )
    documentation = _documentation(conn, workspace, documentation_id)
    current = documentation["status"]
    # Named before the machine is asked, so a taskified lot always gets the same
    # answer: the way back is a discard, not a status move.
    if current == shared.TASKIFIED and status == shared.READY:
        raise _refuse(shared.REFUSAL_DISCARD_ONLY)
    has_tasks = (
        conn.execute(
            "SELECT 1 FROM tasks WHERE documentation_id = ? LIMIT 1",
            (documentation["id"],),
        ).fetchone()
        is not None
    )
    move = shared.documentation_move(current, status, has_tasks=has_tasks)
    if move.reason is not None:
        raise _refuse(
            shared.REFUSAL_MOVE,
            current=current,
            requested=status,
            reason=_reason(move.reason),
        )
    if status == shared.TASKIFIED:
        problem = _lot_problem(conn, documentation["id"])
        if problem is not None:
            raise _refuse(
                shared.REFUSAL_LOT_SHAPE,
                reason=problem,
                cap=shared.MAX_TASKS_PER_LOT,
                body_cap=shared.MAX_DOCUMENTATION_BYTES,
            )
    _guarded_update(
        conn,
        "UPDATE documentations SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
        (status, _now(), documentation["id"], current),
        f"documentation {documentation['id']}",
    )
    moved = _documentation(conn, workspace, documentation["id"])
    moved["locked"] = status == shared.READY
    return moved


def create_task(
    conn: Connection,
    workspace: str,
    documentation_id: Any,
    position: int,
    title: str,
    content: str = "",
) -> dict[str, Any]:
    """Insert one task at ``position`` (1 onwards), ``position`` being run order."""
    documentation = _documentation(conn, workspace, documentation_id)
    _writable(documentation, "task lot")
    wanted_position = _checked_position(position)
    wanted_title = _checked_title(conn, workspace, title)
    _checked_task_body(content)
    _checked_position_free(conn, documentation["id"], wanted_position)
    stamp = _now()
    created = conn.execute(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
        (
            documentation["id"],
            wanted_title,
            content,
            wanted_position,
            shared.TASK_READY,
            stamp,
            stamp,
        ),
    ).lastrowid
    return _task(conn, workspace, created)


def set_big_picture(
    conn: Connection,
    workspace: str,
    documentation_id: Any,
    content: str,
    title: str | None = None,
) -> dict[str, Any]:
    """Create or replace the lot's one ``is_big_picture`` row, at position 0.

    The map is never run, so its state is ``ready`` and its body is held to
    :data:`MAX_DOCUMENTATION_BYTES` — the cap the taskification checks again. A
    title omitted on a replace keeps the one the map has; omitted on a create, it
    is the documentation's own, which is what the run is about.
    """
    documentation = _documentation(conn, workspace, documentation_id)
    _writable(documentation, "task lot")
    _checked_body(content)
    existing = conn.execute(
        "SELECT id, title FROM tasks WHERE documentation_id = ? AND is_big_picture = 1",
        (documentation["id"],),
    ).fetchone()
    stamp = _now()
    if existing is not None:
        wanted = existing[1] if title is None else _checked_title(conn, workspace, title)
        _guarded_update(
            conn,
            "UPDATE tasks SET title = ?, content = ?, updated_at = ? WHERE id = ?",
            (wanted, content, stamp, existing[0]),
            f"task {existing[0]}",
        )
        return _task(conn, workspace, existing[0])
    wanted = (
        documentation["title"]
        if title is None
        else _checked_title(conn, workspace, title)
    )
    _checked_position_free(conn, documentation["id"], 0)
    created = conn.execute(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, 0, 1, ?, ?, ?)",
        (documentation["id"], wanted, content, shared.TASK_READY, stamp, stamp),
    ).lastrowid
    return _task(conn, workspace, created)


def update_task(
    conn: Connection,
    workspace: str,
    task_id: Any,
    title: str | None = None,
    content: str | None = None,
    position: int | None = None,
) -> dict[str, Any]:
    """Replace a task's title, body or position, refusing a colliding position."""
    if title is None and content is None and position is None:
        raise _refuse(shared.REFUSAL_NOTHING_TO_WRITE)
    task = _task(conn, workspace, task_id)
    if task["is_big_picture"]:
        raise _refuse(shared.REFUSAL_MAP_OWN_VERB)
    _writable(_documentation(conn, workspace, task["documentation_id"]), "task lot")
    fields: dict[str, Any] = {}
    if title is not None:
        fields["title"] = _checked_title(conn, workspace, title)
    if content is not None:
        _checked_task_body(content)
        fields["content"] = content
    if position is not None:
        wanted_position = _checked_position(position)
        _checked_position_free(
            conn, task["documentation_id"], wanted_position, exclude=task["id"]
        )
        fields["position"] = wanted_position
    assignments = ", ".join(f"{column} = ?" for column in (*fields, "updated_at"))
    _guarded_update(
        conn,
        f"UPDATE tasks SET {assignments} WHERE id = ?",
        (*fields.values(), _now(), task["id"]),
        f"task {task['id']}",
    )
    return _task(conn, workspace, task["id"])


def set_task_state(
    conn: Connection, workspace: str, task_id: Any, state: str
) -> dict[str, Any]:
    """Move a task through ``tasks.state``, §6.2.

    ``on_going -> done`` is the task-runner agent's declaration and the only
    completion evidence the run accepts; ``failed -> ready`` is the user's lever
    for one task. The map row's state belongs to the lot run, so no agent moves
    it through this verb.
    """
    if state not in shared.TASK_STATES:
        raise _refuse(
            shared.REFUSAL_TASK_STATE_UNKNOWN,
            state=state,
            expected=", ".join(shared.TASK_STATES),
        )
    task = _task(conn, workspace, task_id)
    if task["is_big_picture"]:
        raise _refuse(shared.REFUSAL_MAP_NOT_RUN)
    current = task["state"]
    move = shared.task_move(current, state)
    if move.reason is not None:
        raise _refuse(
            shared.REFUSAL_TASK_MOVE,
            current=current,
            requested=state,
            reason=_reason(move.reason),
        )
    _guarded_update(
        conn,
        "UPDATE tasks SET state = ?, updated_at = ? WHERE id = ? AND state = ?",
        (state, _now(), task["id"], current),
        f"task {task['id']}",
    )
    return _task(conn, workspace, task["id"])


def append_task_remark(
    conn: Connection, workspace: str, task_id: Any, text: str
) -> dict[str, Any]:
    """Append one dated bullet to a task's remarks.

    Two appends leave both bullets, in order, while the cap is a refusal and
    never a truncation: a runner that could not say why in one line says it in
    the next call.
    """
    said = (text or "").strip()
    if not said:
        raise _refuse(shared.REFUSAL_EMPTY_REMARK)
    task = _task(conn, workspace, task_id)
    stamp = _now()
    bullet = f"- {stamp} {said}"
    remarks = f"{task['remarks']}\n{bullet}" if task["remarks"] else bullet
    if shared.validate_remarks(remarks) is not None:
        raise _refuse(
            shared.REFUSAL_REMARKS_TOO_LARGE,
            size=_size(remarks),
            cap=shared.MAX_REMARKS_BYTES,
        )
    _guarded_update(
        conn,
        "UPDATE tasks SET remarks = ?, updated_at = ? WHERE id = ?",
        (remarks, stamp, task["id"]),
        f"task {task['id']}",
    )
    return _task(conn, workspace, task["id"])


def delete_task(
    conn: Connection, workspace: str, documentation_id: Any, task_id: Any
) -> dict[str, Any]:
    """Delete one task of a lot, refusing one that belongs to another lot."""
    documentation = _documentation(conn, workspace, documentation_id)
    task = _task(conn, workspace, task_id)
    if int(task["documentation_id"]) != int(documentation["id"]):
        raise _refuse(
            shared.REFUSAL_ROW_UNKNOWN,
            what=f"task with id {task_id} in documentation {documentation['id']}",
            folder=workspace,
        )
    _writable(documentation, "task lot")
    _guarded_update(
        conn, "DELETE FROM tasks WHERE id = ?", (task["id"],), f"task {task['id']}"
    )
    deleted = dict(task)
    deleted["deleted"] = True
    return deleted


def discard_task_lot(
    conn: Connection, workspace: str, documentation_id: Any
) -> dict[str, Any]:
    """``taskified -> ready``: delete the lot and move the document, together.

    The one way back for a lot nobody has run, and the reason
    ``set_documentation_status`` refuses that move: a document left ``taskified``
    with no tasks would be a lot the runner refuses at launch.
    """
    documentation = _documentation(conn, workspace, documentation_id)
    current = documentation["status"]
    if current != shared.TASKIFIED:
        raise _refuse(shared.REFUSAL_DISCARD_STATUS, status=current)
    removed = conn.execute(
        "DELETE FROM tasks WHERE documentation_id = ?", (documentation["id"],)
    ).rowcount
    _guarded_update(
        conn,
        "UPDATE documentations SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
        (shared.READY, _now(), documentation["id"], current),
        f"documentation {documentation['id']}",
    )
    moved = _documentation(conn, workspace, documentation["id"])
    moved["discarded_tasks"] = int(removed)
    moved["locked"] = False
    return moved


def delete_documentation(
    conn: Connection, workspace: str, documentation_id: Any
) -> dict[str, Any]:
    """Delete one documentation; the task lot built from it goes with it.

    No status guards this: a document is deleted from whatever state it is in.
    The tasks are not deleted by hand — ``tasks.documentation_id`` is
    ``ON DELETE CASCADE`` and the connector's handle turns foreign keys on, so
    the store takes them with the document. Their count is answered, because a
    cascade the caller cannot see is a cascade it cannot report.
    """
    documentation = _documentation(conn, workspace, documentation_id)
    went_with = conn.execute(
        "SELECT count(*) FROM tasks WHERE documentation_id = ?",
        (documentation["id"],),
    ).fetchone()[0]
    _guarded_update(
        conn,
        "DELETE FROM documentations WHERE id = ?",
        (documentation["id"],),
        f"documentation {documentation['id']}",
    )
    deleted = dict(documentation)
    deleted["deleted"] = True
    deleted["deleted_tasks"] = int(went_with)
    return deleted
