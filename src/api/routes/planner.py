"""The Planner screen's two reads of the planning store and its one write, each
about **this request's** workspace."""

import json
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.hubs import _acquire_hub_set
from src.api.routes.inputs import PlannerArchiveIn
from src.api.routes.seam import (
    refusal_detail,
    refusal_from,
    request_language,
    require_workspace,
)
from src.api.routes.turn import _active_connector_ids
from src.core import planner_read
from src.core.messages import Refusal, render

router = APIRouter()

#: The connector the archive is handed to, and the one verb that moves a status.
CONNECTOR_ID = "planner"
STATUS_VERB = "set_documentation_status"

#: What a refusal looks like as the connector's tool answer (its own marking).
REFUSAL_PREFIX = "Error: "


def _offers_the_verb(manager: Any) -> bool:
    """True when this workspace's hub runs a connector holding the status verb.

    The hub offers the tools of the connectors that are actually running, so an
    entry the declaration switches on but whose process is down is not here.
    """
    _tools, tool_to_server = manager.active_tool_defs([CONNECTOR_ID])
    return STATUS_VERB in tool_to_server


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


@router.post("/planner/archive")
def post_planner_archive(body: PlannerArchiveIn, request: Request) -> dict[str, Any]:
    """Archive one specification, by handing the move to the planner connector.

    The app is not a writer of the status machine: the connector is. So no
    transition is judged here — no row is read, no current status is looked at —
    and whether ``done -> archived`` is legal or ``in_progress -> archived`` is
    refused is the connector's rule. Its refusal is relayed **verbatim**, since
    the connectors have no language; only this route's own three sentences are
    rendered in the request's language.

    A refused write holds nothing and never answers a success the tree would have
    to contradict: a switched-off connector, a hub not running one, a call that
    raises and an answer that is neither the moved document nor a refusal are all
    422.
    """
    require_workspace(request)
    language = request_language(request)
    if body.documentation < 1:
        raise HTTPException(
            status_code=422, detail=render("planner.archive_missing", {}, language)
        )
    # The workspace's hub, admitted; the pool's own refusals are sentences already.
    hub_set, _built = _acquire_hub_set(request)
    if CONNECTOR_ID not in _active_connector_ids():
        raise HTTPException(
            status_code=422,
            detail=render("planner.archive_connector_off", {}, language),
        )
    manager = hub_set.mcp if hub_set is not None else None
    if manager is None or not _offers_the_verb(manager):
        raise HTTPException(
            status_code=422,
            detail=render("planner.archive_connector_unreachable", {}, language),
        )
    try:
        answer = manager.call_tool_sync(
            CONNECTOR_ID,
            STATUS_VERB,
            {"documentation_id": body.documentation, "status": "archived"},
        )
    except Exception:  # noqa: BLE001 — a dead client is a refusal, never a 500
        raise HTTPException(
            status_code=422,
            detail=render("planner.archive_connector_unreachable", {}, language),
        ) from None
    sentence = answer.removeprefix(REFUSAL_PREFIX)
    if sentence != answer:
        # The connector's own words, untouched: an unknown key renders as itself.
        refusal_from(Refusal(sentence, {}), request)  # always raises
    try:
        moved = json.loads(answer)
        return {"documentation": moved["id"], "status": moved["status"]}
    except (LookupError, TypeError, ValueError):
        # Neither a refusal nor the moved document: nothing may be claimed archived.
        raise HTTPException(
            status_code=422,
            detail=render("planner.archive_connector_unreachable", {}, language),
        ) from None
