"""``workspaces`` / ``documentations`` / ``tasks``: the planning store, app side.

The app process reads the lots the Batch dialog lists and the body one task turn
carries, and writes what only it may: the runner's two state machines, a
discarded lot's rows, a task's remarks and a captured drafting thread. Agents
reach the same three tables through the planning connector, so every rule both
sides obey — the vocabularies, the two transition tables, the caps and the
canonical form of a folder — is read from :mod:`mcp_connectors.planning_shared`
at call time and never copied here.

Every accessor is scoped by a **folder**, and the folder is canonicalised the
same way the connector and the workspace seam canonicalise it: a row is
reachable only through the workspace the caller named, which is what keeps one
project's lot out of another's reach. A read never creates the workspace row —
"no such workspace" and "nothing written yet" are one state.

Two things no listing answer here ever holds: a task body (only the big
picture's travels, because every task turn is given it as context) and
``conversation_history``, which the app writes through
:func:`planning_save_conversation_history` and which only the two reads below
of the same module answer.
"""

import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import src.core.appdb as appdb
from src.core.messages import Refusal

from .errors import AppStoreError

# ``mcp_connectors`` sits at the project root, outside ``src``, so it is
# importable as a package only when that root is on ``sys.path``: the same
# fallback ``editorfs.constants`` uses, resolved off this file's own checkout.
try:
    from mcp_connectors import planning_shared as shared
except ImportError:  # pragma: no cover - depends on how the app is started
    _root = str(Path(__file__).resolve().parents[3])
    if _root not in sys.path:
        sys.path.insert(0, _root)
    from mcp_connectors import planning_shared as shared  # type: ignore[no-redef]

#: A workspace is named by a **folder**, never by a path to the store: the text
#: form or the ``Path`` the caller already holds, canonicalised here by the
#: shared rule.
type Folder = str | os.PathLike[str]

# -- the row vocabulary ---------------------------------------------------------
#
# The three tables, in schema order, and the browser's names for their columns.
# ``_DOCUMENTATION_COLUMNS`` omits ``conversation_history`` on purpose: a column
# a read cannot name is a column no answer can leak.

_WORKSPACE_COLUMNS: tuple[str, ...] = (
    "id",
    "path",
    "label",
    "created_at",
    "last_seen_at",
)

_DOCUMENTATION_COLUMNS: tuple[str, ...] = (
    "id",
    "workspace_id",
    "title",
    "status",
    "content",
    "created_at",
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
    "created_at",
    "updated_at",
)

_WORKSPACE_JSON: dict[str, str] = {"created_at": "createdAt", "last_seen_at": "lastSeenAt"}

_DOCUMENTATION_JSON: dict[str, str] = {
    "workspace_id": "workspaceId",
    "created_at": "createdAt",
    "updated_at": "updatedAt",
}

_TASK_JSON: dict[str, str] = {
    "documentation_id": "documentationId",
    "is_big_picture": "isBigPicture",
    "created_at": "createdAt",
    "updated_at": "updatedAt",
}

#: The listing's columns: the body is asked for by its **size**, never returned.
_DOCUMENTATION_LIST_COLUMNS: tuple[str, ...] = (
    "id",
    "title",
    "status",
    "updated_at",
    "content_size",
    "task_count",
)

#: The same columns as the expressions the listing selects, in that order. The
#: map is context rather than a step of the run, so it is not counted.
_DOCUMENTATION_LIST_SQL: tuple[str, ...] = (
    "id",
    "title",
    "status",
    "updated_at",
    "length(CAST(content AS BLOB))",
    "(SELECT count(*) FROM tasks t WHERE t.documentation_id = documentations.id"
    " AND t.is_big_picture = 0)",
)

_DOCUMENTATION_LIST_JSON: dict[str, str] = {
    "updated_at": "updatedAt",
    "content_size": "contentSize",
    "task_count": "taskCount",
}

# -- the lot run's half of the two machines -------------------------------------
#
# ``planning_shared`` decides whether a move is legal; these maps say which of the
# legal moves belong to the run, so a caller cannot reach, say, the taskification
# the connector validates the lot shape for. The lot's map row has its own map,
# because the run moves it and nothing else does.

#: ``taskified -> in_progress`` at a launch, ``in_progress -> done``/``taskified``
#: at the end of one.
_RUNNER_DOCUMENTATION_MOVES: dict[str, tuple[str, ...]] = {
    shared.TASKIFIED: (shared.IN_PROGRESS,),
    shared.IN_PROGRESS: (shared.DONE, shared.TASKIFIED),
}

#: ``ready -> on_going`` before a task's turn, ``on_going -> ready`` when a turn
#: ended without ``done``, ``on_going -> failed`` when the budget is spent.
_RUNNER_TASK_MOVES: dict[str, tuple[str, ...]] = {
    shared.TASK_READY: (shared.ON_GOING,),
    shared.ON_GOING: (shared.TASK_READY, shared.FAILED),
}

#: The map row's half of the machine, and the whole of it: the run opens the lot
#: by moving the map ``ready -> on_going``, and closes it by moving it ``done``
#: once no task is left to run. A stopped lot leaves it ``on_going`` -- the lot is
#: not over until a launch finishes it or the user discards the lot -- and a map
#: row never fails, because a failure is about a step.
_RUNNER_MAP_MOVES: dict[str, tuple[str, ...]] = {
    shared.TASK_READY: (shared.ON_GOING,),
    shared.ON_GOING: (shared.TASK_DONE,),
}


# -- the two small helpers every accessor shares --------------------------------


def _now() -> str:
    """The stamp a row here is written with: UTC, ISO-8601."""
    return datetime.now(UTC).isoformat(timespec="seconds")


def _size(text: str | None) -> int:
    """A body's size in bytes — the unit every cap of the shared module speaks."""
    return len((text or "").encode("utf-8"))


def _refused(key: str, params: dict[str, Any]) -> AppStoreError:
    """The store's one failure type, carrying a catalogue key and its parameters."""
    return AppStoreError(Refusal(key, params))


# -- workspaces -----------------------------------------------------------------


def _folder_name(folder: Folder) -> str:
    """The folder as a sentence spells it."""
    return str(folder)


def _workspace_row(folder: Folder) -> dict[str, Any] | None:
    """The workspace row of a folder, or ``None`` — by canonical path, read only."""
    if not _folder_name(folder).strip():
        return None
    canonical = shared.canonical_workspace_path(_folder_name(folder))
    found = appdb._read(
        appdb._select("workspaces", _WORKSPACE_COLUMNS, "path = ?"), (canonical,)
    )
    if not found:
        return None
    return appdb._record(_WORKSPACE_COLUMNS, found[0], _WORKSPACE_JSON)


def _scope(folder: Folder) -> dict[str, Any] | None:
    """The workspace row ``folder`` names, or ``None`` when nobody has planned here.

    A row read answers ``None`` the way it answers a row of another project: the
    row it was asked for is not here. Only a listing names that state itself, and
    a listing asks what is here rather than for one row.
    """
    return _workspace_row(folder)


def _scoped_id(workspace: dict[str, Any] | None) -> int | None:
    """The id a row read scopes itself by; ``None`` matches no row at all.

    ``None`` goes into the ``workspace_id = ?`` of the reads below, and SQL never
    matches a row against it: a folder nobody has planned in holds no
    documentation and no task, which is said in the refusal of the row asked for.
    """
    return None if workspace is None else int(workspace["id"])


def planning_workspace(folder: Folder) -> dict[str, Any] | None:
    """The workspace row of ``folder``, or ``None`` when nobody has planned here.

    **A read never creates the row**: a project nobody has planned in and a
    project with nothing written yet are the same state, and both mean "there is
    nothing to list".
    """
    if not _folder_name(folder).strip():
        return None
    return _workspace_row(folder)


def planning_ensure_workspace(folder: Folder) -> dict[str, Any]:
    """The workspace row of ``folder``, materialised by this first write.

    ``label`` starts as the folder's name and identifies nothing; both stamps are
    the app's, UTC and ISO-8601. Two spellings of one folder reach one row
    because the path is stored in its canonical form. A row another writer
    materialised first is the answer too: a create that lost the race is not a
    failure.
    """
    existing = _workspace_row(folder)
    if existing is not None:
        return existing
    canonical = shared.canonical_workspace_path(_folder_name(folder))
    stamp = _now()
    try:
        appdb._write(
            "INSERT INTO workspaces (path, label, created_at, last_seen_at)"
            " VALUES (?, ?, ?, ?)",
            (canonical, Path(canonical).name or canonical, stamp, stamp),
        )
    except AppStoreError:
        raced = _workspace_row(folder)
        if raced is None:
            raise
        return raced
    materialised = _workspace_row(folder)
    if materialised is None:  # pragma: no cover - the insert above made it
        raise _refused("planning.workspace_unknown", {"folder": _folder_name(folder)})
    return materialised


def planning_add_documentation(
    folder: Folder, title: str, content: str = ""
) -> dict[str, Any]:
    """Create one documentation, as ``draft``, and answer its row.

    The app's first write for a folder, and therefore the act that materialises
    its workspace row. The title is validated before any row is touched, and a
    title the workspace already holds is refused in words — the ``UNIQUE``
    constraint stays the last line for two writers racing, not the message.
    """
    wanted = (title or "").strip()
    title_problem = shared.validate_title(wanted)
    if title_problem == shared.REASON_EMPTY_TITLE:
        raise _refused("planning.title_empty", {})
    if title_problem is not None:
        raise _refused("planning.title_too_long", {"cap": shared.MAX_TITLE_CHARS})
    if shared.validate_documentation_body(content) is not None:
        raise _refused(
            "planning.body_too_large",
            {"size": _size(content), "cap": shared.MAX_DOCUMENTATION_BYTES},
        )
    workspace = planning_ensure_workspace(folder)
    if _documentation_rows(workspace["id"], "title = ?", (wanted,)):
        raise _refused(
            "planning.title_taken", {"title": wanted, "folder": workspace["path"]}
        )
    stamp = _now()
    appdb._write(
        "INSERT INTO documentations (workspace_id, title, content, status,"
        " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (workspace["id"], wanted, content, shared.DRAFT, stamp, stamp),
    )
    return planning_documentation(folder, title=wanted)


# -- documentations, read -------------------------------------------------------


def _available_titles(workspace_id: int | None) -> str:
    """The titles a workspace holds, as one sentence fragment, or ``none``."""
    if workspace_id is None:
        return "none"
    found = appdb._read(
        appdb._select("documentations", ("title",), "workspace_id = ?", order="title"),
        (workspace_id,),
    )
    return ", ".join(row[0] for row in found) or "none"


def _documentation_rows(
    workspace_id: int | None, where: str, params: tuple[Any, ...]
) -> list[dict[str, Any]]:
    """Every documentation of one workspace matching ``where``, body included."""
    found = appdb._read(
        appdb._select(
            "documentations", _DOCUMENTATION_COLUMNS, f"workspace_id = ? AND {where}"
        ),
        (workspace_id, *params),
    )
    return [
        appdb._record(_DOCUMENTATION_COLUMNS, values, _DOCUMENTATION_JSON)
        for values in found
    ]


def planning_documentations(
    folder: Folder, status: str | None = None
) -> list[dict[str, Any]]:
    """The documentations of ``folder``, ordered by title.

    Each answer holds the id, the title, the status, ``updatedAt``, the body's
    byte size and how many tasks the lot has to run (the map excluded) — **never
    the body**, which the lot read is for. ``status`` narrows the list to one
    state. A folder nobody has planned in answers an empty list and creates no
    row.
    """
    if status is not None and status not in shared.DOCUMENTATION_STATUSES:
        raise _refused(
            "planning.status_unknown",
            {"status": status, "expected": ", ".join(shared.DOCUMENTATION_STATUSES)},
        )
    workspace = _workspace_row(folder)
    if workspace is None:
        return []
    narrowed = " AND status = ?" if status is not None else ""
    params: tuple[Any, ...] = (
        (workspace["id"], status) if status is not None else (workspace["id"],)
    )
    found = appdb._read(
        appdb._select(
            "documentations",
            _DOCUMENTATION_LIST_SQL,
            f"workspace_id = ?{narrowed}",
            order="title",
        ),
        params,
    )
    return [
        appdb._record(_DOCUMENTATION_LIST_COLUMNS, values, _DOCUMENTATION_LIST_JSON)
        for values in found
    ]


def planning_documentation(
    folder: Folder, documentation_id: Any = None, *, title: str | None = None
) -> dict[str, Any]:
    """One documentation of ``folder``, by id or by title, body included.

    The id is the tie-breaker: when both are given, the id decides. A title names
    at most one row — a workspace cannot hold two documents of one name — so a
    title that names nothing is a refusal listing the titles the workspace has,
    because a title is how the user addresses a document and a guess is not a
    reference.
    """
    workspace_id = _scoped_id(_scope(folder))
    if documentation_id is not None:
        found = _documentation_rows(workspace_id, "id = ?", (documentation_id,))
        if found:
            return found[0]
        raise _refused(
            "planning.documentation_unknown",
            {
                "what": f"with id {documentation_id}",
                "folder": _folder_name(folder),
                "available": _available_titles(workspace_id),
            },
        )
    wanted = (title or "").strip()
    if not wanted:
        raise _refused(
            "planning.documentation_unknown",
            {
                "what": "named by neither an id nor a title",
                "folder": _folder_name(folder),
                "available": _available_titles(workspace_id),
            },
        )
    found = _documentation_rows(workspace_id, "title = ?", (wanted,))
    if not found:
        raise _refused(
            "planning.documentation_unknown",
            {
                "what": f"titled {wanted!r}",
                "folder": _folder_name(folder),
                "available": _available_titles(workspace_id),
            },
        )
    return found[0]


def planning_documentation_conversation_flags(folder: Folder) -> dict[int, bool]:
    """Which specifications of ``folder`` hold a drafting thread: ``{id: bool}``.

    One statement for the whole workspace, and a **fact** per documentation id —
    never the thread's text, never a turn, never a size. Every documentation of
    the folder is keyed, so a caller never has to tell "no thread" from "no row";
    a folder nobody has planned in answers ``{}`` and creates no row, the way a
    listing answers an empty list.
    """
    found = appdb._read(
        appdb._select(
            "documentations", ("id", "(conversation_history <> '')"), "workspace_id = ?"
        ),
        (_scoped_id(_scope(folder)),),
    )
    return {int(row[0]): bool(row[1]) for row in found}


def planning_documentation_conversation(folder: Folder, documentation_id: Any) -> str:
    """One documentation's drafting thread, whole, as the stored JSON text.

    The row is resolved first, so an id of another workspace, an id no row holds
    and a folder nobody planned in all answer the refusal
    :func:`planning_documentation` would. The text is handed over unparsed:
    ``''`` says nothing was captured, and what the text means belongs to the
    caller.
    """
    documentation = planning_documentation(folder, documentation_id)
    found = appdb._read(
        appdb._select("documentations", ("conversation_history",), "id = ?"),
        (documentation["id"],),
    )
    return found[0][0]


# -- the lot, read --------------------------------------------------------------


def planning_task_lot(
    folder: Folder, documentation_id: Any, *, with_bodies: bool = False
) -> dict[str, Any]:
    """One documentation's lot: the map's body, and each task's identity.

    ``{id, title, status, bigPicture: {id, title, state, content} | None, tasks:
    [{id, position, title, state, contentSize}], taskCount}``, the tasks in
    ``position`` order. The big picture's body travels because every task turn is
    given it as context, and its ``state`` because it is the row that says whether
    the lot itself is in a run; a task's body does **not** by default, because a
    listing is metadata plus the map and the turn that runs one reads it with
    :func:`planning_task`.

    ``with_bodies`` adds each task's ``content``: the browser's loop composes the
    task turn itself, so it reads the bodies with the lot rather than per turn.
    """
    documentation = planning_documentation(folder, documentation_id)
    rows = [
        appdb._record(_TASK_COLUMNS, values, _TASK_JSON)
        for values in appdb._read(
            appdb._select(
                "tasks", _TASK_COLUMNS, "documentation_id = ?", order="position"
            ),
            (documentation["id"],),
        )
    ]
    map_row = next((row for row in rows if row["isBigPicture"]), None)
    tasks = [
        {
            "id": row["id"],
            "position": row["position"],
            "title": row["title"],
            "state": row["state"],
            "contentSize": _size(row["content"]),
            **({"content": row["content"]} if with_bodies else {}),
        }
        for row in rows
        if not row["isBigPicture"]
    ]
    return {
        "id": documentation["id"],
        "title": documentation["title"],
        "status": documentation["status"],
        "bigPicture": None
        if map_row is None
        else {
            "id": map_row["id"],
            "title": map_row["title"],
            "state": map_row["state"],
            "content": map_row["content"],
        },
        "tasks": tasks,
        "taskCount": len(tasks),
    }


def planning_task(folder: Folder, task_id: Any) -> dict[str, Any]:
    """One task of ``folder``, body and remarks included — a turn's own copy.

    The row is reachable only through the workspace its documentation belongs to,
    so a task id from another project answers the refusal, not the row — and so
    does one asked in a folder nobody has planned in, which holds no row at all.
    """
    found = appdb._read(
        appdb._select(
            "tasks",
            _TASK_COLUMNS,
            "id = ? AND documentation_id IN"
            " (SELECT id FROM documentations WHERE workspace_id = ?)",
        ),
        (task_id, _scoped_id(_scope(folder))),
    )
    if not found:
        raise _refused(
            "planning.task_unknown", {"what": f"with id {task_id}", "folder": _folder_name(folder)}
        )
    return appdb._record(_TASK_COLUMNS, found[0], _TASK_JSON)


# -- the lot run's writes -------------------------------------------------------


def planning_set_documentation_status(
    folder: Folder, documentation_id: Any, status: str
) -> dict[str, Any]:
    """Move a documentation through the three moves the lot run owns.

    ``taskified -> in_progress`` when a run starts, ``in_progress -> done`` when
    every task of the run is done, ``in_progress -> taskified`` when a run stops
    first so the lot is launchable again. Anything else is a refusal naming both
    states and writes nothing: the two runner statuses are unreachable from the
    connector, and this is the surface that reaches them.
    """
    documentation = planning_documentation(folder, documentation_id)
    current = documentation["status"]
    move = shared.documentation_move(current, status, runner=True)
    if move.reason is not None or status not in _RUNNER_DOCUMENTATION_MOVES.get(
        current, ()
    ):
        raise _refused(
            "planning.documentation_move_refused",
            {"current": current, "requested": status},
        )
    changed = appdb._write(
        "UPDATE documentations SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
        (status, _now(), documentation["id"], current),
    )
    if not changed:
        raise _refused("planning.row_moved", {"what": f"documentation {documentation['id']}"})
    return planning_documentation(folder, documentation["id"])


def planning_set_task_state(folder: Folder, task_id: Any, state: str) -> dict[str, Any]:
    """Move a task, or the lot's map, through the moves the lot run owns.

    For a step: ``ready -> on_going`` before its turn, ``on_going -> ready`` when
    the turn ended without ``done`` and retries remain, ``on_going -> failed``
    when the budget is spent or the run is aborted. ``on_going -> done`` is the
    task-runner agent's through the connector and ``failed -> ready`` is the
    user's lever, so both are refused here.

    For the map row the run is the **only** writer, and it owns the two moves that
    book a lot as running and as finished: ``ready -> on_going`` when a launch
    takes the lot, ``on_going -> done`` when its last task came back ``done``.
    """
    task = planning_task(folder, task_id)
    current = task["state"]
    moves = _RUNNER_MAP_MOVES if task["isBigPicture"] else _RUNNER_TASK_MOVES
    move = shared.task_move(current, state)
    if move.reason is not None or state not in moves.get(current, ()):
        raise _refused(
            "planning.task_move_refused", {"current": current, "requested": state}
        )
    changed = appdb._write(
        "UPDATE tasks SET state = ?, updated_at = ? WHERE id = ? AND state = ?",
        (state, _now(), task["id"], current),
    )
    if not changed:
        raise _refused("planning.row_moved", {"what": f"task {task['id']}"})
    return planning_task(folder, task["id"])


def planning_reset_stale_tasks(folder: Folder, documentation_id: Any) -> dict[str, Any]:
    """Move every ``on_going`` task of one lot back to ``ready``, in one statement.

    The stale claim of a restart: a turn can end without asking, so a launch on a
    workspace that holds **no** live lot claim clears the rows that say they are
    running. The claim itself is the caller's to check — this module never hears
    of it — and the map is left alone: it is not a step of the run, and its
    ``on_going`` says the lot itself is still open, which is what a relaunch reads.
    """
    documentation = planning_documentation(folder, documentation_id)
    appdb._write(
        "UPDATE tasks SET state = ?, updated_at = ?"
        " WHERE documentation_id = ? AND state = ? AND is_big_picture = 0",
        (shared.TASK_READY, _now(), documentation["id"], shared.ON_GOING),
    )
    return planning_task_lot(folder, documentation["id"])


def planning_delete_tasks(folder: Folder, documentation_id: Any) -> int:
    """Delete one documentation's whole lot, keeping a copy of the store first.

    The row side of a lot discard: the documentation's own status move belongs to
    the caller, its tasks leave in one statement, and the answer is how many rows
    did.
    """
    documentation = planning_documentation(folder, documentation_id)
    present = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ?"),
        (documentation["id"],),
    )
    if not present:
        return 0
    appdb.backup_before_delete()
    return appdb._write(
        "DELETE FROM tasks WHERE documentation_id = ?", (documentation["id"],)
    )


def planning_append_remark(folder: Folder, task_id: Any, text: str) -> dict[str, Any]:
    """Append one dated bullet to a task's remarks, and answer the task.

    Two appends leave both bullets, in order — the column accumulates — while the
    cap is a refusal, never a truncation: a task runner that could not say why in
    one line says it in the next call.
    """
    task = planning_task(folder, task_id)
    stamp = _now()
    bullet = f"- {stamp} {text.strip()}"
    remarks = f"{task['remarks']}\n{bullet}" if task["remarks"] else bullet
    if shared.validate_remarks(remarks) is not None:
        raise _refused(
            "planning.remarks_too_large",
            {"size": _size(remarks), "cap": shared.MAX_REMARKS_BYTES},
        )
    changed = appdb._write(
        "UPDATE tasks SET remarks = ?, updated_at = ? WHERE id = ?",
        (remarks, stamp, task["id"]),
    )
    if not changed:
        raise _refused("planning.row_moved", {"what": f"task {task['id']}"})
    return planning_task(folder, task["id"])


def planning_save_conversation_history(
    folder: Folder, documentation_id: Any, envelope: str
) -> None:
    """Write one drafting thread **whole**: the column is replaced, never merged.

    The app is its only writer, so no connector verb takes it and no read here
    answers it. The cap is re-checked as the store's last line under the builder
    that trims, which lives in the capture module; a thread over it writes
    nothing.
    """
    documentation = planning_documentation(folder, documentation_id)
    if shared.validate_conversation_history(envelope) is not None:
        raise _refused(
            "planning.history_too_large",
            {"size": _size(envelope), "cap": shared.MAX_CONVERSATION_HISTORY_BYTES},
        )
    changed = appdb._write(
        "UPDATE documentations SET conversation_history = ?, updated_at = ? WHERE id = ?",
        (envelope, _now(), documentation["id"]),
    )
    if not changed:
        raise _refused("planning.row_moved", {"what": f"documentation {documentation['id']}"})
