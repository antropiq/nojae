"""The tab's session: the mint, the header's one spelling, the format check."""

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, Request

router = APIRouter()

#: The header a tab names itself in, and the one place it is spelled. It names a
#: caller, never a location, so it is not a second workspace field.
SESSION_HEADER = "nojae-session-id"

#: What a reader answers when the header names no UUID. The header's name is the
#: subject, because a client that forgot or garbled it has to be told which.
_SESSION_ID_REFUSAL = (
    f"{SESSION_HEADER}: a request must name the tab's session as a UUID — read "
    "one from GET /api/session"
)


def require_session_id(raw: str | None) -> str:
    """``raw`` as canonical UUID text, or 422 naming the header.

    The one check both header readers share (the chat POST and the Pause POST),
    so the two cannot judge the same value differently. The header is
    **required**: absent and garbled are refused in the same sentence.
    """
    try:
        return str(uuid.UUID((raw or "").strip()))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=_SESSION_ID_REFUSAL) from exc


def session_of(request: Request) -> str:
    """The tab's session named by ``request``, or 422 naming the header.

    A request that names no tab is refused rather than served under a wider
    rule: one addressing rule, and a client that forgot the header is visible
    as a bug.
    """
    return require_session_id(request.headers.get(SESSION_HEADER))


@router.get("/session")
def get_session() -> dict[str, Any]:
    """Mint one tab session id: ``{"id": "<uuid4>"}``.

    A **generator, not a registry**: nothing is recorded, read or written, so a
    page that mints an id and never sends it leaves nothing behind to reap. Every
    call answers a fresh value, which is what makes two tabs two sessions by
    construction.

    Installation-scoped (no workspace field): a tab asks at page load, before it
    may know which folder it is on, and must still be able to ask when that
    folder has gone.
    """
    return {"id": str(uuid.uuid4())}
