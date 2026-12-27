"""The two reads of the planning store's lots, and the claim a launch takes on
its workspace."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.background_lot import REQUIRED_MCP_CONNECTORS
from src.api.routes.inputs import BatchLotRunIn
from src.api.routes.seam import refusal_detail, request_language, require_workspace
from src.api.routes.state import LotMode, _claim_lot, _release_lot
from src.core import batch as batch_core
from src.core.messages import render

router = APIRouter()


@router.get("/batch/tasks")
def get_batch_tasks(
    request: Request, documentation: int = 0
) -> dict[str, Any]:
    """One documentation's lot, for **this request's** workspace.

    The big picture's body and each task's id, ``position``, title, ``state`` and
    markdown body: no file holds a lot any more, so the app hands the row over
    and the turn that runs a task sends it verbatim. The documentation is named
    by its id, and the workspace by the request: a row of another project answers
    the store's refusal, which names what this one holds instead.

    The id is asked for **after** the workspace, so a request that names neither
    draws the seam's sentence about the folder rather than a field error: the
    folder is what every read here is about.
    """
    resolved = require_workspace(request)
    if documentation < 1:
        raise HTTPException(
            status_code=422,
            detail=render(
                "batches.documentation_missing", {}, request_language(request)
            ),
        )
    try:
        return batch_core.lot(resolved.root, documentation)
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc


@router.get("/batch/documentations")
def get_batch_documentations(request: Request) -> dict[str, Any]:
    """The launchable documentations of **this request's** workspace.

    The batch dialog's dropdown: id, title and task count, so a lot is chosen by
    the title the user knows rather than typed. The ``taskified`` documents are
    offered, and so are the ``in_progress`` ones — a lot a run left behind, which
    the dialog offers so it can be restarted; a project nobody has planned in
    answers an empty list.

    ``requiredConnectors`` is served beside the list so the dialog's launch guard
    judges the same connectors the launch gate does, in the same order: it is the
    gate's own list, turned into data.
    """
    resolved = require_workspace(request)
    try:
        return {
            **batch_core.documentations(resolved.root),
            "requiredConnectors": [
                {"id": connector_id, "what": what}
                for connector_id, what in REQUIRED_MCP_CONNECTORS
            ],
        }
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc


@router.post("/batch/lot/claim")
def post_batch_lot_claim(request: Request) -> dict[str, Any]:
    """Claim **this request's** workspace for one foreground batch lot.

    The launch's own question, asked while the dialog is still open: two lots on
    one workspace read each other's progress — each judges a task finished by a
    row the other is writing — so the second launch is refused, naming the
    workspace and what holds it. Per workspace, never per tab or per
    documentation: a lot on A refuses nothing about B.
    """
    resolved = require_workspace(request)
    _claim_lot(resolved.root, LotMode.FOREGROUND, request)
    return {"workspace": resolved.root, "claimed": True}


@router.post("/batch/lot/release")
def post_batch_lot_release(request: Request) -> dict[str, Any]:
    """Let go of **this request's** workspace's lot slot.

    Idempotent by design: a lot ends once, but the release reaches here from
    whichever path ended it, so a workspace that holds no claim answers the
    same way and says nothing was released. Only the workspace is named — no
    token, so a claim can never outlive the lot that held it.
    """
    resolved = require_workspace(request)
    return {"workspace": resolved.root, "released": _release_lot(resolved.root)}


def _documentation_or_refusal(body: BatchLotRunIn, request: Request) -> int:
    """The documentation one of the run's writes is about, or the 422 naming it."""
    if body.documentation < 1:
        raise HTTPException(
            status_code=422,
            detail=render("batches.documentation_missing", {}, request_language(request)),
        )
    return body.documentation


@router.post("/batch/lot/open")
def post_batch_lot_open(body: BatchLotRunIn, request: Request) -> dict[str, Any]:
    """Move **this request's** workspace's lot into the run that is starting.

    The foreground loop's counterpart of what the server-side runner does inside
    its own launch: the stale ``on_going`` rows of a lot whose tab died go back to
    ``ready``, the lot's **map** moves ``ready -> on_going`` — the row that says
    the lot itself is running — and the **document** moves
    ``taskified -> in_progress``, which is what takes it out of the dialog's list
    for as long as the run lasts. A lot already ``in_progress`` — the restart
    case — keeps the status it has. The writes are the core's, shared with the
    background run, so the two runners cannot drift about what a launched lot
    looks like in the store.
    """
    resolved = require_workspace(request)
    try:
        lot = batch_core.open_lot(resolved.root, _documentation_or_refusal(body, request))
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc
    return {"workspace": resolved.root, "documentation": lot["id"], "status": lot["status"]}


@router.post("/batch/lot/close")
def post_batch_lot_close(body: BatchLotRunIn, request: Request) -> dict[str, Any]:
    """Settle **this request's** workspace's lot at the end of a run.

    Judged by the task rows and by nothing the client claims: every task ``done``
    closes the lot — its map moves ``on_going -> done`` and its document
    ``in_progress -> done``, so the finished lot is no longer offered for launch.
    Anything else is a lot that stopped short: its document goes back to
    ``taskified`` and its map row stays ``on_going``, which is how the next launch
    and the user both read an unfinished run.
    """
    resolved = require_workspace(request)
    try:
        settled = batch_core.close_lot(
            resolved.root, _documentation_or_refusal(body, request)
        )
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc
    return {
        "workspace": resolved.root,
        "documentation": settled["id"],
        "status": settled["status"],
    }
