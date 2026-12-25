#!/usr/bin/env python3
"""Planner MCP Server - the planning store, from the process of one workspace.

The specifications and the task lots of **one project folder** are rows in
nojae's store. This connector is that data's agent surface: it is launched with
``--root-dir`` naming the project and ``--store`` naming the store file, and it
answers about those rows only.

Two rules shape everything below:

* **No verb takes a path, a workspace id or a workspace name.** The workspace is
  resolved once, at boot, from the folder the connector was launched on, and
  every read is scoped by it. Nothing a model types can reach another project's
  rows, and a read never creates the workspace row — a project nobody has
  planned in and a project with nothing written answer the same empty.
* **A refusal is one sentence, never a traceback.** The store's own wording
  cannot be imported here (``src`` is not importable from a stdio connector), so
  the sentences come from :mod:`mcp_connectors.planning_shared`, the one module
  both this process and the app read.

This file holds the process, the store handle and the read verbs; the write verbs
live in :mod:`mcp_connectors.planner_tools` and are published from here, because
they are one surface to the model and two modules is how each stays readable.

The connector opens its own SQLite connection — WAL, foreign keys on, the busy
timeout — because it runs in its own process beside the app, and it refuses a
store whose schema level it does not understand rather than reading rows with
rules that may not hold.

Usage:
    python -m mcp_connectors.planner_mcp --root-dir /path/to/project \\
        --store /path/to/store --transport stdio
"""

import argparse
import contextlib
import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer

try:  # imported as part of the package (tests, `python -m mcp_connectors...`)
    from . import planning_shared as shared
except ImportError:  # run as a plain script path, as the declaration does
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import planning_shared as shared  # type: ignore[no-redef]

try:  # imported as part of the package (tests, `python -m mcp_connectors...`)
    from . import planner_tools
except ImportError:  # run as a plain script path, as the declaration does
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import planner_tools  # type: ignore[no-redef]

DEFAULT_PORT = 8947

# The folder this process serves, in its canonical form; set by bind().
WORKSPACE: str | None = None

# The store file, given at startup: this module never spells its name.
STORE_PATH: str | None = None

# One sentence when the store cannot serve this process, else None. Every verb
# answers it as it is, so an unusable store stays a named state.
STORE_PROBLEM: str | None = None


#: The refusal a verb raises: one sentence, and nothing was changed. Defined in
#: the shared module because the write verbs are their own module and both sides
#: have to raise and catch the same type.
PlannerRefusal = shared.PlanningRefusal


# -- the store -----------------------------------------------------------------


def _refuse(template: str, **params: Any) -> PlannerRefusal:
    """One refusal sentence built from the shared module's wording."""
    return PlannerRefusal(shared.store_refusal(template, **params))


def store_error(exc: sqlite3.Error, target: str) -> PlannerRefusal:
    """The refusal for a driver failure: a busy store is not an unusable one.

    A lock another writer holds is the one case a caller can act on — wait and
    ask again — so it gets its own sentence. Nothing here retries on its own: a
    retry loop inside a connector is how one slow write becomes a storm.
    """
    detail = str(exc).lower()
    if "locked" in detail or "busy" in detail:
        return _refuse(shared.REFUSAL_STORE_BUSY, path=target, error=exc)
    return _refuse(shared.REFUSAL_STORE_UNUSABLE, path=target, error=exc)


def open_store(target: str) -> sqlite3.Connection:
    """Open the store read-write, or raise the sentence saying why not.

    ``mode=rw`` so an open never creates the file: a store that is not there is a
    named state, never an empty database invented beside the project. Foreign
    keys are per connection and off by default, so every handle turns them on —
    a handle that forgot would let a row reach a table that is not there.
    """
    try:
        conn = sqlite3.connect(
            f"{Path(target).as_uri()}?mode=rw",
            uri=True,
            timeout=shared.BUSY_TIMEOUT_MS / 1000.0,
            isolation_level=None,
        )
    except (sqlite3.Error, ValueError) as exc:
        raise _refuse(shared.REFUSAL_STORE, path=target, error=exc) from exc
    try:
        conn.execute("PRAGMA foreign_keys = ON")
    except sqlite3.Error as exc:
        conn.close()
        raise store_error(exc, target) from exc
    return conn


def require_wal(conn: sqlite3.Connection, target: str) -> None:
    """Refuse a file that will not take write-ahead logging.

    ``journal_mode`` is a property of the *file*, so asking once at boot is the
    whole check: every later handle inherits it. WAL is why a reader and a writer
    coexist, so a filesystem that would not take it (a network share) must not be
    run on quietly with the rollback rules that produce "database is locked".
    """
    try:
        mode = conn.execute("PRAGMA journal_mode = WAL").fetchone()
    except sqlite3.Error as exc:
        raise store_error(exc, target) from exc
    if not mode or str(mode[0]).lower() != "wal":
        answered = None if not mode else mode[0]
        raise _refuse(
            shared.REFUSAL_STORE_UNUSABLE,
            path=target,
            error=f"write-ahead logging is unavailable (answered {answered!r})",
        )


def store_level(conn: sqlite3.Connection, target: str) -> int:
    """The schema level recorded in the file, or the sentence saying it has none."""
    try:
        row = conn.execute("PRAGMA user_version").fetchone()
    except sqlite3.Error as exc:
        raise _refuse(shared.REFUSAL_STORE_UNUSABLE, path=target, error=exc) from exc
    return int(row[0]) if row else 0


def close() -> None:
    """Forget the workspace and the store this process was bound to."""
    global WORKSPACE, STORE_PATH, STORE_PROBLEM
    WORKSPACE = None
    STORE_PATH = None
    STORE_PROBLEM = None


def _store_file(text: str) -> str:
    """The store file's one spelling: ``~`` expanded, then ``realpath``.

    Blank stays blank so the refusal names the empty argument the launch actually
    passed, rather than the working directory ``realpath("")`` would invent.
    """
    cleaned = (text or "").strip()
    return "" if not cleaned else os.path.realpath(os.path.expanduser(cleaned))


def bind(root_dir: str, store_path: str) -> dict[str, Any]:
    """Bind this process to the workspace ``root_dir`` and the store it serves.

    The folder is canonicalised by the shared rule — ``~`` expanded, then
    ``realpath`` — so two spellings of one project are one workspace, exactly as
    the app's own seam answers. A store that cannot be opened, or whose schema
    level this connector does not understand, becomes **one sentence** rather
    than an exception: every verb answers it, and boot refuses to serve on it.
    """
    global WORKSPACE, STORE_PATH, STORE_PROBLEM
    close()
    WORKSPACE = shared.canonical_workspace_path(root_dir)
    STORE_PATH = _store_file(store_path)
    if not os.path.isdir(WORKSPACE):
        STORE_PROBLEM = shared.store_refusal(shared.REFUSAL_NOT_A_FOLDER, path=WORKSPACE)
        return bound_state()
    if not STORE_PATH:
        STORE_PROBLEM = shared.store_refusal(
            shared.REFUSAL_STORE, path="(none given)", error="no store file was named"
        )
        return bound_state()
    try:
        with closing(open_store(STORE_PATH)) as conn:
            require_wal(conn, STORE_PATH)
            level = store_level(conn, STORE_PATH)
        if level != shared.SCHEMA_LEVEL:
            raise _refuse(
                shared.REFUSAL_STORE_LEVEL,
                path=STORE_PATH,
                found=level,
                known=shared.SCHEMA_LEVEL,
            )
    except PlannerRefusal as exc:
        STORE_PROBLEM = str(exc)
    return bound_state()


def bound_state() -> dict[str, Any]:
    """What this process is bound to — the facts the banner and a test both read."""
    return {"workspace": WORKSPACE, "store": STORE_PATH, "problem": STORE_PROBLEM}


def _read(sql: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    """Run one read on a handle of this call's own, answering the rows.

    A connection per call, because a tool body runs on a worker thread and a
    ``sqlite3`` handle belongs to the thread that opened it.
    """
    if STORE_PROBLEM is not None:
        raise PlannerRefusal(STORE_PROBLEM)
    if WORKSPACE is None or STORE_PATH is None:
        raise PlannerRefusal(shared.REFUSAL_UNBOUND)
    try:
        with closing(open_store(STORE_PATH)) as conn:
            return conn.execute(sql, params).fetchall()
    except PlannerRefusal:
        raise
    except sqlite3.Error as exc:
        raise store_error(exc, STORE_PATH) from exc


def _write(body: Any) -> Any:
    """Run one write verb's body in a transaction of its own, answering what it wrote.

    ``BEGIN IMMEDIATE`` rather than a bare statement: the handle is in autocommit,
    so SQLite would otherwise take the write lock only at the first ``INSERT`` —
    and two writers could both read, both decide, and the loser fail on the
    statement instead of waiting out the busy timeout.

    A refusal rolls the whole transaction back, which is why a validation is worth
    running before the first row: a refused verb leaves nothing behind, not even
    the workspace row a create makes. Nothing here retries — a retry loop inside
    a connector is how one slow write becomes a storm — and a driver failure is
    the same named refusal a read answers.
    """
    if STORE_PROBLEM is not None:
        raise PlannerRefusal(STORE_PROBLEM)
    if WORKSPACE is None or STORE_PATH is None:
        raise PlannerRefusal(shared.REFUSAL_UNBOUND)
    try:
        with closing(open_store(STORE_PATH)) as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                answer = body(conn)
                conn.execute("COMMIT")
            except BaseException:
                with contextlib.suppress(sqlite3.Error):
                    conn.execute("ROLLBACK")
                raise
    except PlannerRefusal:
        raise
    except sqlite3.IntegrityError as exc:
        raise _refuse(shared.REFUSAL_WRITE_CONFLICT, error=exc) from exc
    except sqlite3.Error as exc:
        raise store_error(exc, STORE_PATH) from exc
    return answer


# -- the shapes ----------------------------------------------------------------


def _record(names: tuple[str, ...], values: tuple[Any, ...]) -> dict[str, Any]:
    """One row as a mapping, the column names being the vocabulary."""
    return dict(zip(names, values, strict=True))


def _answer(payload: Any) -> str:
    """A structured answer as the text a model reads."""
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _refused(exc: PlannerRefusal) -> str:
    """A refusal as the tool's answer, marked so it is not read as data."""
    return f"Error: {exc}"


def _workspace_row() -> dict[str, Any] | None:
    """The bound workspace's row, or ``None`` — a read never creates it."""
    if WORKSPACE is None:
        raise PlannerRefusal(shared.REFUSAL_UNBOUND)
    found = _read(
        "SELECT id, path, label FROM workspaces WHERE path = ?", (WORKSPACE,)
    )
    if not found:
        return None
    return _record(("id", "path", "label"), found[0])


def _workspace_id() -> int | None:
    """The bound workspace's id, or ``None`` when nothing was written here yet."""
    row = _workspace_row()
    return None if row is None else int(row["id"])


def _folder() -> str:
    return WORKSPACE or ""


def _available_titles(workspace_id: int) -> str:
    """The titles this workspace holds, as one sentence fragment, or ``none``."""
    found = _read(
        "SELECT title FROM documentations WHERE workspace_id = ? ORDER BY title",
        (workspace_id,),
    )
    return ", ".join(row[0] for row in found) or "none"


#: A documentation's columns, in the order every read of one selects them.
_DOCUMENTATION_COLUMNS: tuple[str, ...] = (
    "id",
    "title",
    "status",
    "content",
    "updated_at",
)


def _documentation_rows(
    workspace_id: int, where: str, params: tuple[Any, ...]
) -> list[dict[str, Any]]:
    """Every documentation of this workspace matching ``where``, body included."""
    found = _read(
        "SELECT id, title, status, content, updated_at FROM documentations"
        f" WHERE workspace_id = ? AND {where}",
        (workspace_id, *params),
    )
    return [_record(_DOCUMENTATION_COLUMNS, values) for values in found]


def _unknown_row(what: str) -> PlannerRefusal:
    """The one refusal a row of another workspace, or no row at all, answers."""
    return _refuse(shared.REFUSAL_ROW_UNKNOWN, what=what, folder=_folder())


def _resolve_documentation(
    documentation_id: Any = None, title: str | None = None
) -> dict[str, Any]:
    """The documentation an id or a title names, within this workspace.

    The id is the tie-breaker: when both are given, the id decides. A title that
    names nothing is a refusal listing the titles the workspace has, because a
    title is how the user addresses a document and a guess is not a reference.
    """
    workspace_id = _workspace_id()
    if workspace_id is None:
        raise _unknown_row("documentation")
    if documentation_id is not None:
        found = _documentation_rows(workspace_id, "id = ?", (documentation_id,))
        if not found:
            raise _unknown_row(f"documentation with id {documentation_id}")
        return found[0]
    wanted = (title or "").strip()
    found = (
        _documentation_rows(workspace_id, "title = ?", (wanted,)) if wanted else []
    )
    if not found:
        raise _refuse(
            shared.REFUSAL_TITLE_UNKNOWN,
            title=wanted,
            folder=_folder(),
            available=_available_titles(workspace_id),
        )
    if len(found) > 1:
        raise _refuse(
            shared.REFUSAL_TITLE_AMBIGUOUS,
            title=wanted,
            count=len(found),
            folder=_folder(),
            candidates=", ".join(f"{row['id']} {row['title']!r}" for row in found),
        )
    return found[0]


# -- the tools -----------------------------------------------------------------


server = MCPServer(
    name="planner-mcp",
    instructions="A server that reads a project's planning store: its "
                 "specifications (documentations) and the task lots built from "
                 "them. It is bound at startup to one project folder (--root-dir) "
                 "and one store file (--store), and NO tool takes a path, a "
                 "workspace id or a workspace name -- every answer is about the "
                 "folder this server was launched on. A project nobody has "
                 "planned in answers empty; a row of another project answers a "
                 "refusal, never the row. Start from current_workspace(), then "
                 "list_documentations(), read_documentation(), list_task_lot() "
                 "and read_task(). A listing never carries a body: read the "
                 "document or the task for that.",
)


@server.tool()
def current_workspace() -> str:
    """The workspace this server serves: its id, canonical path and label.

    ``exists`` is False for a project nobody has planned in yet — the row is
    created by the first write, never by a read, so this is the honest way to
    ask "has anything been written here".

    Returns:
        JSON with id, path, label and exists
    """
    try:
        row = _workspace_row()
    except PlannerRefusal as exc:
        return _refused(exc)
    return _answer(
        {
            "id": None if row is None else row["id"],
            "path": _folder(),
            "label": Path(_folder()).name if row is None else row["label"],
            "exists": row is not None,
        }
    )


@server.tool()
def list_documentations(status: str | None = None) -> str:
    """List this workspace's specifications: id, title, status, size.

    Never the body — read_documentation() is what returns that.

    Args:
        status: One of draft, ready, taskified, in_progress, done, archived;
            omit it to list them all

    Returns:
        JSON array, ordered by title
    """
    try:
        if status is not None and status not in shared.DOCUMENTATION_STATUSES:
            raise _refuse(
                shared.REFUSAL_STATUS_UNKNOWN,
                status=status,
                expected=", ".join(shared.DOCUMENTATION_STATUSES),
            )
        workspace_id = _workspace_id()
        if workspace_id is None:
            return _answer([])
        narrowed = " AND status = ?" if status is not None else ""
        params: tuple[Any, ...] = (
            (workspace_id, status) if status is not None else (workspace_id,)
        )
        found = _read(
            "SELECT id, title, status, updated_at, length(CAST(content AS BLOB))"
            f" FROM documentations WHERE workspace_id = ?{narrowed} ORDER BY title",
            params,
        )
        return _answer(
            [
                _record(
                    ("id", "title", "status", "updated_at", "content_size"), values
                )
                for values in found
            ]
        )
    except PlannerRefusal as exc:
        return _refused(exc)


@server.tool()
def read_documentation(
    documentation_id: int | None = None, title: str | None = None
) -> str:
    """Read one specification of this workspace, body included.

    Give an id, or a title. A title that names nothing is a refusal listing the
    titles this workspace has.

    Args:
        documentation_id: The documentation's id (wins over a title)
        title: The documentation's exact title

    Returns:
        JSON with id, title, status, content and updated_at
    """
    try:
        row = _resolve_documentation(documentation_id, title)
    except PlannerRefusal as exc:
        return _refused(exc)
    return _answer(
        {
            "id": row["id"],
            "title": row["title"],
            "status": row["status"],
            "updated_at": row["updated_at"],
            "content": row["content"],
        }
    )


@server.tool()
def list_task_lot(documentation_id: int) -> str:
    """List one specification's task lot: the map, and each task's identity.

    The big picture is the lot's map — its title is what the run is about; its
    body is read with read_task(). No task body travels here.

    Args:
        documentation_id: The documentation whose lot to list

    Returns:
        JSON with the documentation, its big picture and its tasks in order
    """
    try:
        documentation = _resolve_documentation(documentation_id)
        found = _read(
            "SELECT id, title, position, is_big_picture, state,"
            " length(CAST(content AS BLOB)) FROM tasks"
            " WHERE documentation_id = ? ORDER BY position",
            (documentation["id"],),
        )
    except PlannerRefusal as exc:
        return _refused(exc)
    rows = [
        _record(
            ("id", "title", "position", "is_big_picture", "state", "content_size"),
            values,
        )
        for values in found
    ]
    picture = next((row for row in rows if row["is_big_picture"]), None)
    tasks = [
        {
            "id": row["id"],
            "position": row["position"],
            "title": row["title"],
            "state": row["state"],
            "content_size": row["content_size"],
        }
        for row in rows
        if not row["is_big_picture"]
    ]
    return _answer(
        {
            "documentation": {
                "id": documentation["id"],
                "title": documentation["title"],
                "status": documentation["status"],
            },
            "big_picture": None
            if picture is None
            else {
                "id": picture["id"],
                "title": picture["title"],
                "content_size": picture["content_size"],
            },
            "tasks": tasks,
            "task_count": len(tasks),
        }
    )


@server.tool()
def read_task(task_id: int) -> str:
    """Read one task of this workspace, body and remarks included.

    A task id of another project's lot answers a refusal, not the row.

    Args:
        task_id: The task's id

    Returns:
        JSON with id, documentation_id, title, position, state, content, remarks
    """
    try:
        workspace_id = _workspace_id()
        if workspace_id is None:
            raise _unknown_row(f"task with id {task_id}")
        found = _read(
            "SELECT id, documentation_id, title, position, is_big_picture, state,"
            " content, remarks FROM tasks WHERE id = ? AND documentation_id IN"
            " (SELECT id FROM documentations WHERE workspace_id = ?)",
            (task_id, workspace_id),
        )
    except PlannerRefusal as exc:
        return _refused(exc)
    if not found:
        return _refused(_unknown_row(f"task with id {task_id}"))
    row = _record(
        (
            "id",
            "documentation_id",
            "title",
            "position",
            "is_big_picture",
            "state",
            "content",
            "remarks",
        ),
        found[0],
    )
    row["is_big_picture"] = bool(row["is_big_picture"])
    return _answer(row)


# -- the write verbs ------------------------------------------------------------
#
# The bodies live in ``planner_tools`` because the write half is its own subject;
# what stays here is the part that is per-process state: the bound workspace, the
# handle, the transaction and the sentence a refusal becomes.


def _run(body: Any, *args: Any) -> str:
    """Run one write verb and answer it the way a model reads a tool's reply."""
    try:
        return _answer(_write(lambda conn: body(conn, _folder(), *args)))
    except PlannerRefusal as exc:
        return _refused(exc)


@server.tool()
def create_documentation(title: str, content: str = "") -> str:
    """Create a specification in this workspace as a draft; answers its id.

    A new document is always `draft`. It becomes `ready` only through
    set_documentation_status, and that move is the lock.

    Args:
        title: The document's title, unique in this workspace
        content: Its whole markdown body

    Returns:
        JSON with the document as written
    """
    return _run(planner_tools.create_documentation, title, content)


@server.tool()
def update_documentation(
    documentation_id: int,
    title: str | None = None,
    content: str | None = None,
) -> str:
    """Replace a specification's title, its whole body, or both.

    `content` is always the whole markdown, never a patch. Both fields are refused
    once the document is taskified: its lot must be discarded first.

    Args:
        documentation_id: The documentation's id
        title: The new title, if it changes
        content: The new whole markdown body, if it changes

    Returns:
        JSON with the document as it now stands
    """
    return _run(planner_tools.update_documentation, documentation_id, title, content)


@server.tool()
def set_documentation_status(documentation_id: int, status: str) -> str:
    """Move a specification through its lifecycle; moving to `ready` locks it.

    draft <-> ready, ready -> taskified (the lot is validated at that moment),
    archived, and ready -> ready as a re-lock. `in_progress` and `done` belong to
    the lot runner and are refused here; `taskified -> ready` is
    discard_task_lot's alone.

    Args:
        documentation_id: The documentation's id
        status: draft, ready, taskified or archived

    Returns:
        JSON with the document, and `locked` true when this move was the lock
    """
    return _run(
        planner_tools.set_documentation_status, documentation_id, status
    )


@server.tool()
def create_task(
    documentation_id: int, position: int, title: str, content: str = ""
) -> str:
    """Add one task to a lot: `position` is the order the run executes it in.

    Positions start at 1 — position 0 is the lot's big picture, written by
    set_big_picture. A position another task already holds is refused.

    Args:
        documentation_id: The lot's documentation id
        position: Its place in the run order, 1 or more
        title: The task's title
        content: Its whole markdown body

    Returns:
        JSON with the task as written
    """
    return _run(
        planner_tools.create_task, documentation_id, position, title, content
    )


@server.tool()
def set_big_picture(
    documentation_id: int, content: str, title: str | None = None
) -> str:
    """Write the lot's big picture — the map every task turn is given as context.

    Creates the one big-picture row or replaces its body. Its position is always
    0 and its state stays `ready`: it is the map, not a step of the run.

    Args:
        documentation_id: The lot's documentation id
        content: The whole markdown map
        title: The map's title; omit it to keep the one it already has

    Returns:
        JSON with the big-picture row as written
    """
    return _run(planner_tools.set_big_picture, documentation_id, content, title)


@server.tool()
def update_task(
    task_id: int,
    title: str | None = None,
    content: str | None = None,
    position: int | None = None,
) -> str:
    """Replace a task's title, body or position.

    A reposition that would land on a position another task holds is refused, and
    the other task is never renumbered to make room.

    Args:
        task_id: The task's id
        title: The new title, if it changes
        content: The new whole markdown body, if it changes
        position: The new run-order position, if it changes

    Returns:
        JSON with the task as it now stands
    """
    return _run(planner_tools.update_task, task_id, title, content, position)


@server.tool()
def set_task_state(task_id: int, state: str) -> str:
    """Move a task through its states: ready, on_going, done, failed.

    Mark your own task `done` once the work is really finished: that row is the
    only completion evidence the lot run accepts.

    Args:
        task_id: The task's id
        state: ready, on_going, done or failed

    Returns:
        JSON with the task as it now stands
    """
    return _run(planner_tools.set_task_state, task_id, state)


@server.tool()
def append_task_remark(task_id: int, text: str) -> str:
    """Append one dated bullet to a task's remarks.

    Over the remarks cap is a refusal, never a truncation: say it in fewer words,
    or in another call.

    Args:
        task_id: The task's id
        text: The line to append

    Returns:
        JSON with the task, remarks included
    """
    return _run(planner_tools.append_task_remark, task_id, text)


@server.tool()
def delete_task(documentation_id: int, task_id: int) -> str:
    """Delete one task from a lot.

    Args:
        documentation_id: The lot's documentation id
        task_id: The task's id, which must belong to that lot

    Returns:
        JSON with the deleted task's last row
    """
    return _run(planner_tools.delete_task, documentation_id, task_id)


@server.tool()
def discard_task_lot(documentation_id: int) -> str:
    """Throw a document's lot away and take it from `taskified` back to `ready`.

    Both happen in one action: the task rows are deleted and the status returns to
    ready, so the specification can be corrected and locked again.

    Args:
        documentation_id: The documentation whose lot to discard

    Returns:
        JSON with the document, and how many task rows went with it
    """
    return _run(planner_tools.discard_task_lot, documentation_id)


@server.tool()
def delete_documentation(documentation_id: int) -> str:
    """Delete one specification, and the task lot built from it.

    The document's tasks go with it: ``tasks.documentation_id`` cascades, so no
    lot is ever left behind. No status guards the deletion — a document is
    deleted from whatever state it is in.

    Args:
        documentation_id: The documentation's id

    Returns:
        JSON with the deleted document, and how many task rows went with it
    """
    return _run(planner_tools.delete_documentation, documentation_id)


# -- the process ---------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Planner MCP Server - a project's planning store, via MCP"
    )
    parser.add_argument(
        "--port", "-p",
        type=int,
        default=DEFAULT_PORT,
        help=f"Port to listen on (default: {DEFAULT_PORT})"
    )
    parser.add_argument(
        "--host",
        type=str,
        default="127.0.0.1",
        help="Host to bind to (default: 127.0.0.1)"
    )
    parser.add_argument(
        "--root-dir",
        type=str,
        required=True,
        help="The project folder this connector serves (required). It is the "
             "workspace: no tool takes a path, a workspace id or a name."
    )
    parser.add_argument(
        "--store",
        type=str,
        required=True,
        help="The planning store file to open (required). The connector never "
             "guesses it: the app's declaration passes it."
    )
    parser.add_argument(
        "--transport", "-t",
        type=str,
        choices=("stdio", "streamable-http"),
        default="streamable-http",
        help="Transport to serve on (default: streamable-http)"
    )
    parser.add_argument(
        "--debug", "-d",
        action="store_true",
        help="Enable debug mode"
    )
    args = parser.parse_args(argv)

    if args.debug:
        server.settings.log_level = "DEBUG"

    # stdio mode carries JSON-RPC on stdout: keep the banner off it.
    banner = sys.stderr if args.transport == "stdio" else sys.stdout
    bound = bind(args.root_dir, args.store)
    print("🚀 Planner MCP Server starting...", file=banner)
    if args.transport == "stdio":
        print("   Transport: stdio", file=banner)
    else:
        print(f"   Endpoint : http://{args.host}:{args.port}/mcp", file=banner)
    print(f"   Workspace: {bound['workspace']}", file=banner)
    print(f"   Store    : {bound['store']}", file=banner)
    if bound["problem"] is not None:
        # An unusable store is a named state: refuse to serve, in one sentence.
        print(f"   Refused  : {bound['problem']}", file=banner)
        return 1

    try:
        if args.transport == "stdio":
            server.run(transport="stdio")
        else:
            server.run(
                transport="streamable-http",
                host=args.host,
                port=args.port,
            )
    except (KeyboardInterrupt, SystemExit):
        print("\nPlanner MCP Server stopped.", file=banner)
    finally:
        close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
