"""The two reads of a task lot, its numbered files and its prefixes, and the
claim a launch takes on its folder."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.seam import refusal_detail, require_workspace
from src.api.routes.state import LotMode, _claim_lot, _release_lot
from src.core import batch as batch_core

router = APIRouter()


@router.get("/batch/tasks")
def get_batch_tasks(
    request: Request, prefix: str = "", dir: str = ""
) -> dict[str, Any]:
    """List the numbered task lot of ``prefix`` in **this request's** ``dir``.

    Names, sizes, the first heading and the big-picture body — never a task
    body: the model opens its task file with the connectors, which is why
    there is no file-read route here. All the rules live in ``core/batch.py``;
    this route only turns a :class:`core.batch.BatchListingError` into its
    HTTP status.

    **The lot is the folder the request names**: ``dir`` stays relative,
    exactly as it is, because the folder travels in the field and never in
    the path. The field is asked for *first*, so a folder that was named and
    refused is a 422 carrying the seam's sentence rather than a listing of
    some other folder.
    """
    require_workspace(request)
    try:
        return batch_core.task_lot(prefix, dir)
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc


@router.get("/batch/prefixes")
def get_batch_prefixes(request: Request, dir: str = "") -> dict[str, Any]:
    """Every task prefix available in **this request's** workspace's ``dir``.

    The batch dialog's dropdown: it lists the lots the folder actually
    holds, so a prefix is chosen rather than typed. One ``scandir`` of the
    same folder the task listing reads, with its same locks and its same
    "is a lot file" rule -- so a prefix is offered exactly when listing it
    would return a non-empty lot. Names only, no file content.

    Same field, same refusal: two tabs on two folders are offered two
    different dropdowns.
    """
    require_workspace(request)
    try:
        return batch_core.task_prefixes(dir)
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code, detail=refusal_detail(exc.refusal, request)
        ) from exc


@router.post("/batch/lot/claim")
def post_batch_lot_claim(request: Request) -> dict[str, Any]:
    """Claim **this request's** workspace for one foreground batch lot.

    The launch's own question, asked while the dialog is still open: two lots on
    one workspace read each other's progress — each judges a task finished by
    its file leaving the lot folder — so the second launch is refused, naming
    the workspace and what holds it. Per workspace, never per tab or per lot
    folder: a lot on A refuses nothing about B.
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
