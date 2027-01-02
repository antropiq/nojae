"""The Planner screen's two reads of the planning store, for this request's workspace."""

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.seam import refusal_detail, require_workspace
from src.core import planner_read

router = APIRouter()


@router.get("/planner/tree")
def get_planner_tree(request: Request) -> dict[str, Any]:
    """The whole planning tree of **this request's** workspace, in one request.

    Every specification whatever its status — ``archived`` included, because a
    finished or set-aside plan is still a plan to read — each with its big picture
    and its tasks as identities: id, title, status/state, position and body size,
    plus the fact of whether a drafting thread was captured — never the thread.
    **No Markdown body travels here**, not even the map's; a body arrives with the
    read of the node the user selects. One request for the whole tree, so the
    browser never fans out over the rows it draws, and a workspace nobody has
    planned in answers an empty list rather than an error.
    """
    resolved = require_workspace(request)
    try:
        return planner_read.planner_tree(resolved.root)
    except planner_read.PlannerReadError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc


@router.get("/planner/node")
def get_planner_node(
    request: Request, kind: Literal["documentation", "task", "conversation"], id: int
) -> dict[str, Any]:
    """One node's body: a specification, a task with its remarks, or a thread.

    The big picture is asked for as a ``task``, which is what it is in the store,
    and says so through ``isBigPicture``. A task's answer names the specification
    that owns it, so the preview head can show a task's place in the plan without
    a second read. A ``conversation`` is a specification's drafting thread, asked
    by the specification's id, and the sentence refusing a column that cannot be
    read is rendered in this request's language by the ``refusal_detail`` seam.
    An id of another workspace — or of no row at all — answers the store's own
    sentence, which is never painted as an empty node.
    """
    resolved = require_workspace(request)
    try:
        return planner_read.planner_node(resolved.root, kind, id)
    except planner_read.PlannerReadError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc
