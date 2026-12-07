"""The install's language preference: one read, one write.

Install-scoped, like the rest of the settings store: the preference is a habit
of the install rather than of one tree, so no workspace field is needed and the
route keeps answering even while a tab's folder has gone away.
"""

from typing import Any

from fastapi import APIRouter, HTTPException

from src.api.routes.inputs import LanguageIn
from src.core import appdb

router = APIRouter()


@router.get("/preferences/language")
def get_language() -> dict[str, Any]:
    """The stored language preference, and the values it may hold.

    ``{"language": "auto" | base code, "options": [...]}``. The read never
    refuses on a missing row: an install that never chose is answered with the
    default, ``"auto"``. An unusable store is a 422 naming its path, never a
    silent default — the same rule every other store route keeps.
    """
    try:
        language = appdb.load_language()
    except appdb.AppStoreError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"language": language, "options": list(appdb.LANGUAGES)}


@router.put("/preferences/language")
def put_language(body: LanguageIn) -> dict[str, Any]:
    """Write the preference and answer the value now stored.

    The vocabulary is refused by the request model, in a message naming the
    field, before the store is touched.
    """
    try:
        language = appdb.save_language(body.language)
    except appdb.AppStoreError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"language": language, "options": list(appdb.LANGUAGES)}