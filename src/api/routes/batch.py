"""The two reads of the planning store's lots, and the claim a launch takes on
its workspace."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.background_lot import REQUIRED_MCP_CONNECTORS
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
    """The ``taskified`` documentations of **this request's** workspace.

    The batch dialog's dropdown: id, title and task count, so a lot is chosen by
    the title the user knows rather than typed. Only a document holding a
    well-formed lot is offered, because a document that cannot run is not an
    option; a project nobody has planned in answers an empty list.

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
