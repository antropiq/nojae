"""The tab's session: the mint, the header's one spelling, the format check."""

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes.seam import request_language
from src.core.messages import render

router = APIRouter()

#: The header a tab names itself in, and the one place it is spelled. It names a
#: caller, never a location, so it is not a second workspace field.
SESSION_HEADER = "nojae-session-id"

#: The catalogue key of the refusal a garbled header draws, in the request's
#: language. The header's name is the subject, because a client that forgot or
#: garbled it has to be told which.
_SESSION_ID_KEY = "session.id_required"


def _session_id_refusal(language: str | None) -> str:
    return render(_SESSION_ID_KEY, {"header": SESSION_HEADER}, language)


def require_session_id(raw: str | None, language: str | None = None) -> str:
    """``raw`` as canonical UUID text, or 422 naming the header.

    The one check both header readers share (the chat POST and the Pause POST),
    so the two cannot judge the same value differently. The header is
    **required**: absent and garbled are refused in the same sentence, in the
    request's language.
    """
    try:
        return str(uuid.UUID((raw or "").strip()))
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail=_session_id_refusal(language)
        ) from exc


def session_of(request: Request) -> str:
    """The tab's session named by ``request``, or 422 naming the header.

    A request that names no tab is refused rather than served under a wider
    rule: one addressing rule, and a client that forgot the header is visible
    as a bug.
    """
    return require_session_id(
        request.headers.get(SESSION_HEADER), request_language(request)
    )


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
