"""The row vocabulary: the columns, the browser's names for them, the read seam.

Every read in the package answers a dict built here, from the column lists below,
and every read goes through the one :func:`_read`. The shared names — the path,
the handle, the failure type — are read off the façade at call time, so a patch
of ``appdb.PROJECT_ROOT`` or ``appdb.connection`` moves what a row is read from.
"""

import sqlite3
from typing import Any

import src.core.appdb as appdb
from src.core.messages import Refusal

from .errors import AppStoreError

# -- the read side ------------------------------------------------------------
#
# Everything the rest of the app asks the store for, and the only code in the
# repo that spells a ``SELECT``. The reads are **uncached**: the database is the
# cache, so there is no per-root key here and nothing a working-location switch
# could leave stale.
#
# Rows leave with the **browser's** names, not the columns': the
# ``snake_case`` → ``camelCase`` translation lives in this module and nowhere
# else, because the same table copied into every route is a table that stops
# agreeing with itself. The column lists below are therefore the module's whole
# vocabulary, in schema order, and a row is the same dict whether it was read
# alone or nested inside its server.

#: The columns of each table, in schema order, and the reason no accessor spells
#: a ``SELECT *``: a row then holds exactly the columns this module knows about,
#: whatever a later schema level adds beside them.
_SERVER_COLUMNS: tuple[str, ...] = ("id", "name", "url", "api_key")

_MODEL_COLUMNS: tuple[str, ...] = (
    "id",
    "server_id",
    "name",
    "sys_prompt",
    "temperature",
    "top_p",
    "top_k",
    "min_p",
    "repeat_penalty",
    "presence_penalty",
    "reasoning",
    "supports_vision",
)

_AGENT_COLUMNS: tuple[str, ...] = (
    "id",
    "label",
    "max_tool_iteration",
    "mcp_enable",
    "lsp_enable",
    "system_message",
    "readonly",
    "model_id",
)

_PROMPT_HELPER_COLUMNS: tuple[str, ...] = ("id", "color_code", "content")

_PREFERENCE_COLUMNS: tuple[str, ...] = ("id", "language")

#: Column → the name the browser knows it by. A column not listed keeps its own
#: name (``id``, ``name``, ``url``, ``label``, ``content``, ``reasoning``).
_SERVER_JSON: dict[str, str] = {"api_key": "apiKey"}

_MODEL_JSON: dict[str, str] = {
    "server_id": "serverId",
    "sys_prompt": "sysPrompt",
    "top_p": "topP",
    "top_k": "topK",
    "min_p": "minP",
    "repeat_penalty": "repeatPenalty",
    "presence_penalty": "presencePenalty",
    "supports_vision": "supportsVision",
}

_AGENT_JSON: dict[str, str] = {
    "max_tool_iteration": "maxToolIteration",
    "mcp_enable": "mcpEnable",
    "lsp_enable": "lspEnable",
    "system_message": "systemMessage",
    "model_id": "modelId",
}

#: The helpers' one renamed column. ``color`` rather than ``colorCode`` so the
#: move stays invisible to the bullet row the client already renders.
_PROMPT_HELPER_JSON: dict[str, str] = {"color_code": "color"}

#: Columns that carry a JSON boolean rather than a number. SQLite stores them as
#: integers, so the translation happens here once instead of as a ``v == 1`` in
#: every surface that reads one.
_BOOLEAN_COLUMNS: frozenset[str] = frozenset(
    {"supports_vision", "mcp_enable", "lsp_enable", "readonly", "is_big_picture"}
)

#: The finding kind the read model reports a damaged row with. The browser's
#: modes payload also knows ``note``, for something odd that cost nothing; a row
#: this reader cannot render always costs the agent, so only ``error`` is here.
FINDING_ERROR = "error"


def _kind_of(value: Any) -> str:
    """What to call a stored value in a sentence — the JSON word, not the Python one."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "a boolean"
    if isinstance(value, (int, float)):
        return "a number"
    if isinstance(value, str):
        return "a string"
    return type(value).__name__


def _finding(kind: str, message: str) -> dict[str, str]:
    """One thing the read noticed, in the shape a route passes straight through."""
    return {"kind": kind, "message": message}


def _record(
    columns: tuple[str, ...], values: tuple[Any, ...], mapping: dict[str, str]
) -> dict[str, Any]:
    """One row, as the browser's dict: renamed, and the flags made booleans."""
    record: dict[str, Any] = {}
    for column, value in zip(columns, values, strict=True):
        record[mapping.get(column, column)] = (
            bool(value) if column in _BOOLEAN_COLUMNS else value
        )
    return record


def _select(
    table: str, columns: tuple[str, ...], where: str = "", order: str = ""
) -> str:
    """The one ``SELECT`` builder in the repo.

    ``table`` and ``columns`` are never caller-supplied: every argument is a
    constant above, which is what lets the statement be assembled with no
    placeholder in sight. A **value** always goes through a ``?``.
    """
    clause = f" WHERE {where}" if where else ""
    tail = f" ORDER BY {order}" if order else ""
    return f"SELECT {', '.join(columns)} FROM {table}{clause}{tail}"


def _read(sql: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    """Run one read statement — the only place a read's failure is decided.

    Every accessor here goes through it, so the module answers **one** failure
    type for the read side: a driver error becomes :class:`AppStoreError` naming
    the path, the same sentence an unopenable file gets. :func:`resolve_agents`
    keeps its never-raises promise by catching that one type: a file that opens
    but has no schema (a boot killed between the create and the migration) would
    otherwise escape as a raw ``OperationalError`` and take the dropdown with it.

    A failure on a **cached** handle also drops it: a handle that failed once
    (a file replaced underneath the process, a disrupted WAL) would fail again,
    and the thread would stay poisoned until the process is restarted. Dropped,
    the next read reconnects instead.
    """
    target = appdb.database_path()
    try:
        return list(appdb.connection().execute(sql, params))
    except sqlite3.Error as exc:
        appdb.close_thread_connection()
        raise AppStoreError(
            Refusal("appdb.read_failed", {"path": appdb._describe(target), "error": exc})
        ) from exc
