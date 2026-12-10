"""``preferences``: the install's one-row preference block, read and written.

The install-scoped settings that are not servers, models, agents or bullets.
The first one it holds is the **language** — ``"auto"`` (follow the browser)
or a base language code — and the table is a single row (``id = 1``), so every
read is that row and every write rewrites it.

Shared names are read off the façade at call time, so a patch of
``appdb.PROJECT_ROOT`` moves what these accessors answer. The default lives
here rather than in the DDL alone: the read answers it when the row is absent
(a store upgraded from before the table existed, or a row deleted), so "auto"
never depends on a row being there.
"""

import src.core.appdb as appdb

#: The stored value meaning "follow the browser". The default when the user
#: never chose a language.
DEFAULT_LANGUAGE = "auto"

#: The vocabulary the route validates against: the stored value above and the
#: base language codes the app ships. Adding a language is a content change on
#: the frontend's catalogues; this tuple is what the backend may store.
LANGUAGES: tuple[str, ...] = ("auto", "en", "fr", "de", "es")

#: The one row's id, pinned by the table's own ``CHECK (id = 1)``.
PREFERENCE_ROW_ID = 1


def load_language() -> str:
    """The stored language preference; ``"auto"`` when it was never chosen.

    The default is answered by this read, not by the column alone: an upgraded
    store may hold no row yet, and "auto" is the honest answer for it.

    Raises :class:`AppStoreError` like every other reader: an unusable store is
    a named state, never a silent default.
    """
    found = appdb._read(
        appdb._select(
            "preferences", appdb._PREFERENCE_COLUMNS, "id = ?", order="id"
        ),
        (PREFERENCE_ROW_ID,),
    )
    if not found:
        return DEFAULT_LANGUAGE
    row = appdb._record(
        appdb._PREFERENCE_COLUMNS, found[0], {}
    )
    return str(row["language"])


def save_language(language: str) -> str:
    """Write the preference row and answer the value now stored.

    An upsert on the one row: first write inserts, every later one replaces.
    The value is validated by the route before it gets here — a database column
    does not make a bad value less bad.
    """
    appdb._write(
        "INSERT INTO preferences (id, language) VALUES (?, ?) "
        "ON CONFLICT(id) DO UPDATE SET language = excluded.language",
        (PREFERENCE_ROW_ID, language),
    )
    return language