"""The Planner screen's two reads, composed from the planning store's accessors.

The tree is the whole screen's answer in one request: every specification of the
folder whatever its status, each with its big picture and its tasks as
**identities only**. No Markdown body travels in it — not even the map's, which
the lot accessor returns and this layer drops — because a lot may hold a hundred
tasks and a click needs one row.

The node read is the other half: one specification's body, or one task's body
with its remarks and the specification it belongs to, which is what the preview
paints. The big picture is read as a task, because that is what it is in the
store.

Both take the folder the seam resolved and never a path a caller typed, so
nothing can reach another project's rows. ``PlannerReadError`` is the module's
one refusal, and it carries the store's own key and parameters: the sentence the
user sees is the store's.
"""

from typing import Any

from src.core import appdb
from src.core import workspace as workspace_seam
from src.core.messages import Refusal, render

#: The two kinds a node of the tree is, which is how the preview head names it.
DOCUMENTATION = "documentation"
TASK = "task"


class PlannerReadError(Exception):
    """A planner read that must be refused, carrying the refusal to answer with.

    The refusal is a :class:`~src.core.messages.Refusal` — a code and its
    parameters, never an assembled sentence — which the route renders in the
    request's language. ``args[0]`` is that sentence (English), so ``str(exc)``
    still reads for a log.
    """

    def __init__(self, status_code: int, refusal: Refusal) -> None:
        super().__init__(render(refusal.key, refusal.params, None))
        self.status_code = status_code
        self.refusal = refusal
        self.detail = self.args[0]


def _store_refusal(exc: appdb.AppStoreError) -> PlannerReadError:
    """A store refusal as this module's own, carrying the store's key and params."""
    refusal = exc.refusal or Refusal("refusal.unnamed", {})
    return PlannerReadError(422, refusal)


# -- the two reads ---------------------------------------------------------------


def planner_tree(folder: str) -> dict[str, Any]:
    """Every specification of ``folder``, with its map and its tasks, no body.

    One request for the whole tree: the listing is read once and each
    specification's lot is read beside it, so the browser never fans out over the
    rows it is about to draw. Every status is listed — un-narrowed, the store
    already answers all six — and a folder nobody has planned in answers an empty
    list, which creates no row.

    Newest first by last update, ties falling back to the store's creation order
    (the id), because the specification being worked on is the one to sit at the
    top. Tasks come in run order, never by date: the position is the only order
    that carries meaning in a lot.
    """
    try:
        specifications = [
            _specification(folder, row)
            for row in appdb.planning_documentations(folder)
        ]
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc
    # Two stable passes: the ids first, then the stamp reversed, so a tie keeps
    # the creation order the first pass left.
    specifications.sort(key=lambda row: row["id"])
    specifications.sort(key=lambda row: row["updatedAt"], reverse=True)
    return {"workspace": workspace_seam.canonical(folder), "specifications": specifications}


def planner_node(folder: str, kind: str, node_id: Any) -> dict[str, Any]:
    """One node's body: a specification, or a task with its remarks.

    The body is read here rather than shipped with the tree, and a task's answer
    names the specification it belongs to — the preview head shows a task's place
    in the plan, so the owner travels with it. A row of another project, or an id
    held by no row at all, is the store's refusal.
    """
    try:
        if kind == DOCUMENTATION:
            return _documentation_node(folder, node_id)
        return _task_node(folder, node_id)
    except appdb.AppStoreError as exc:
        raise _store_refusal(exc) from exc


def _specification(folder: str, row: dict[str, Any]) -> dict[str, Any]:
    """One listing row with its map and its tasks, bodies left behind.

    The lot carries the map's body, which is dropped here: the tree names rows,
    and a body arrives only with the read of the row the user selected.
    """
    lot = appdb.planning_task_lot(folder, row["id"])
    picture = lot["bigPicture"]
    return {
        "id": row["id"],
        "title": row["title"],
        "status": row["status"],
        "updatedAt": row["updatedAt"],
        "contentSize": row["contentSize"],
        "taskCount": row["taskCount"],
        "bigPicture": None
        if picture is None
        else {
            "id": picture["id"],
            "title": picture["title"],
            "state": picture["state"],
        },
        "tasks": [
            {
                "id": task["id"],
                "position": task["position"],
                "title": task["title"],
                "state": task["state"],
                "contentSize": task["contentSize"],
            }
            for task in sorted(lot["tasks"], key=lambda task: task["position"])
        ],
    }


def _documentation_node(folder: str, node_id: Any) -> dict[str, Any]:
    """A specification's body and both its stamps."""
    document = appdb.planning_documentation(folder, node_id)
    return {
        "kind": DOCUMENTATION,
        "id": document["id"],
        "title": document["title"],
        "status": document["status"],
        "createdAt": document["createdAt"],
        "updatedAt": document["updatedAt"],
        "content": document["content"],
    }


def _task_node(folder: str, node_id: Any) -> dict[str, Any]:
    """A task's body and remarks, with the specification that owns it.

    The map is answered by this read too, and says so through ``isBigPicture``:
    it is a task row like any other, and the tree reads it as the parent of the
    lot's tasks rather than as a fourth kind.
    """
    task = appdb.planning_task(folder, node_id)
    owner = appdb.planning_documentation(folder, task["documentationId"])
    return {
        "kind": TASK,
        "id": task["id"],
        "title": task["title"],
        "state": task["state"],
        "position": task["position"],
        "isBigPicture": task["isBigPicture"],
        "createdAt": task["createdAt"],
        "updatedAt": task["updatedAt"],
        "content": task["content"],
        "remarks": task["remarks"],
        "documentationId": owner["id"],
        "documentationTitle": owner["title"],
        "documentationStatus": owner["status"],
    }
