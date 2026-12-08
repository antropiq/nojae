"""The install's language preference: one read, one write.

Install-scoped, like the rest of the settings store: the preference is a habit
of the install rather than of one tree, so no workspace field is needed and the
route keeps answering even while a tab's folder has gone away.
"""

from typing import Any, NoReturn

from fastapi import APIRouter, Request

from src.api.routes.inputs import LanguageIn
from src.api.routes.seam import refusal_from
from src.core import appdb
from src.core.messages import Refusal

router = APIRouter()


def _store_unusable(exc: appdb.AppStoreError, request: Request) -> NoReturn:
    """An unusable store as the route's 422 — the store's own sentence, verbatim.

    The sentence names a path and the failure the driver reported; it is a
    named state, not catalogue wording, and it goes through the seam's one
    refusal writer so every store route answers it the same way. The key is
    the sentence itself with the detail interpolated — a key no catalogue
    holds passes through the renderer untouched.
    """
    refusal_from(Refusal("appdb.unusable {detail}", {"detail": str(exc)}), request)
    raise AssertionError("refusal_from always raises")  # pragma: no cover


@router.get("/preferences/language")
def get_language(request: Request) -> dict[str, Any]:
    """The stored language preference, and the values it may hold.

    ``{"language": "auto" | base code, "options": [...]}``. The read never
    refuses on a missing row: an install that never chose is answered with the
    default, ``"auto"``. An unusable store is a 422 naming its path, never a
    silent default — the same rule every other store route keeps.
    """
    try:
        language = appdb.load_language()
    except appdb.AppStoreError as exc:
        _store_unusable(exc, request)
    return {"language": language, "options": list(appdb.LANGUAGES)}


@router.put("/preferences/language")
def put_language(body: LanguageIn, request: Request) -> dict[str, Any]:
    """Write the preference and answer the value now stored.

    The vocabulary is refused by the request model, in a message naming the
    field, before the store is touched.
    """
    try:
        language = appdb.save_language(body.language)
    except appdb.AppStoreError as exc:
        _store_unusable(exc, request)
    return {"language": language, "options": list(appdb.LANGUAGES)}