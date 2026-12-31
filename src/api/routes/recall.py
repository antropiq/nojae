"""The composer's buffer of sent messages: the one read that hands it over.

Workspace-scoped, like the buffer itself: one folder, one buffer, and a folder
that has gone away has no buffer answered for it. The read is the store's and
nothing else — no cache, no per-tab state, no pushed event — so a tab's view is
its own and a sibling tab's send may be invisible until it asks again.

Nothing here reaches a model: the text is what the user typed, and it is an
input affordance of the composer's field.
"""

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.seam import refusal_detail, require_workspace
from src.config import boot_flags
from src.core import appdb

router = APIRouter()


@router.get("/sent-messages")
def get_sent_messages(request: Request) -> dict[str, Any]:
    """**This request's** workspace's sent messages, oldest first.

    The cap is read here, at request time, so a run booted with a different
    window answers differently without anything being restarted. A cap of ``0``
    is the feature off and answers an empty list **without reading the table** —
    which is how the off switch reaches the browser without a second flag
    travelling anywhere, and why the rows an earlier run wrote are left exactly
    as they are.

    The order is the buffer's own, oldest first: the walk indexes from the end,
    and the wire does not reverse it.
    """
    resolved = require_workspace(request)
    if boot_flags().last_sent_message_buffer <= 0:
        return {"entries": []}
    try:
        return {"entries": appdb.recall_entries(resolved.root)}
    except appdb.AppStoreError as exc:
        # A store that cannot be read is a refusal, in the request's language.
        raise HTTPException(
            status_code=422, detail=refusal_detail(exc.refusal, request)
        ) from exc
