"""Batch mode's two lot reads and its launch rules, all answered from the store.

The dropdown lists the ``taskified`` documentations of the request's workspace
(id, title, task count); the lot read carries the **big picture's** body -- the
one body a task turn is given as extra context -- plus each task's id,
``position``, title, ``state`` and its markdown body, which is the message the
turn that runs it sends: no file holds a lot any more, so the app hands the row
over. Both take the folder the seam resolved and never a path a caller typed, so
nothing can reach another project's rows.

``BatchListingError`` is the module's one refusal: a status and a
:class:`~src.core.messages.Refusal`, which the route renders in the request's
language.
"""

from typing import Any

from src.config import PROJECT_ROOT
from src.core import appdb
from src.core import workspace as workspace_seam
from src.core.messages import Refusal, render

# ``planning_shared`` lives outside ``src`` so the stdio connectors can read it
# too, so it is imported the way the rest of the app imports it: the project root
# is not always on ``sys.path``. It is pure rules -- no database, no file -- so it
# is bound here at import.
try:
    from mcp_connectors import planning_shared
except ImportError:  # pragma: no cover - depends on how the app is started
    import sys

    if str(PROJECT_ROOT) not in sys.path:
        sys.path.insert(0, str(PROJECT_ROOT))
    from mcp_connectors import planning_shared  # type: ignore[no-redef]


class BatchListingError(Exception):
    """A listing request that must be refused, carrying the refusal to answer with.

    The status belongs to the core because the rules below *are* the endpoint's
    contract, which ``routes`` only re-raises. The refusal is a
    :class:`~src.core.messages.Refusal` — a code and its parameters, never an
    assembled sentence — which ``routes`` renders in the request's language.
    ``args[0]`` is that sentence (English), so ``str(exc)`` still reads for a
    log.
    """

    def __init__(self, status_code: int, refusal: Refusal) -> None:
        super().__init__(render(refusal.key, refusal.params, None))
        self.status_code = status_code
        self.refusal = refusal
        self.detail = self.args[0]


# -- the store-backed reads ------------------------------------------------------
#
# Two reads and one gate, all three answered from the planning store: the dialog's
# dropdown, the lot a turn is launched on, and the launch's own two rules. The
# folder comes from the seam (``require_workspace``), never from a field the
# client types, so a read can only ever reach the request's own project.


def _store_refusal(exc: appdb.AppStoreError) -> BatchListingError:
    """A store refusal as this module's own, carrying the store's key and params."""
    refusal = exc.refusal or Refusal("refusal.unnamed", {})
    return BatchListingError(422, refusal)


def documentations(folder: str) -> dict[str, Any]:
    """The ``taskified`` documentations of ``folder``, with their task count.

    The dropdown's whole source: only a document that already holds a well-formed
    lot is offered, because a lot that cannot run is not an option. A project
    nobody has planned in answers an empty list -- there is no folder to be
    missing any more, so "nothing here yet" is not an error.
    """
    try:
        rows = appdb.planning_documentations(folder, planning_shared.TASKIFIED)
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc
    return {
        "workspace": workspace_seam.canonical(folder),
        "documentations": [
            {"id": row["id"], "title": row["title"], "taskCount": row["taskCount"]}
            for row in rows
        ],
    }


def lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """One documentation's lot: the map's body, and each task with its body.

    Both bodies travel because the run needs both: the map is every turn's extra
    context, and a task's markdown **is** the message its turn sends -- the app
    hands it over because the model can no longer open a file to find it. A
    documentation that is not ``folder``'s is the store's refusal, which names
    what the workspace holds instead.
    """
    try:
        found = appdb.planning_task_lot(folder, documentation_id, with_bodies=True)
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc
    return {"workspace": workspace_seam.canonical(folder), **found}


def taskified_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """The lot of a ``taskified`` documentation, or the refusal naming its status.

    ``taskified`` is the only state a lot may be launched from, and only the Todo
    builder's validated move makes it: anything else answers what the document is
    instead, so the dialog can say what to do next.
    """
    found = lot(folder, documentation_id)
    if found["status"] != planning_shared.TASKIFIED:
        raise BatchListingError(
            422,
            Refusal(
                "batches.documentation_not_taskified",
                {"title": found["title"], "status": found["status"]},
            ),
        )
    return found


def launchable_lot(folder: str, documentation_id: Any) -> dict[str, Any]:
    """The lot a launch may run, or the refusal that says what to do next.

    Two rules, and each refusal names its remedy: the document must be
    ``taskified``, and its lot must still hold at least one ``ready`` task.
    """
    found = taskified_lot(folder, documentation_id)
    if not any(task["state"] == planning_shared.TASK_READY for task in found["tasks"]):
        raise BatchListingError(
            422, Refusal("batches.lot_without_ready_task", {"title": found["title"]})
        )
    return found

