"""``sent_messages``: the composer's buffer of what a workspace was asked.

One workspace's ordered collection of **distinct** sent messages, oldest first,
bounded to the number of entries this run allows. It is an input affordance and
nothing more: the text is what the user typed, and no answer here ever reaches a
model, a system message or a tool result.

Two functions and nothing else touches the table — :func:`recall_record` is the
one write seam and :func:`recall_entries` the one read seam. Both are scoped by a
**folder**, canonicalised the same way the planning store canonicalises it, so
two spellings of one folder reach one buffer and no accessor takes a path to the
store.

The cap is a **parameter** of the write, never a read of the boot flags: the
store answers about rows and the caller says what this run allows, which is what
lets a run be given a different window without touching what a previous run
wrote. A cap of ``0`` is the feature off — nothing recorded, nothing touched.
"""

import os
import sys
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

import src.core.appdb as appdb

# ``mcp_connectors`` sits at the project root, outside ``src``, so it is
# importable as a package only when that root is on ``sys.path``: the same
# fallback ``planning.py`` uses, resolved off this file's own checkout.
try:
    from mcp_connectors import planning_shared as shared
except ImportError:  # pragma: no cover - depends on how the app is started
    _root = str(Path(__file__).resolve().parents[3])
    if _root not in sys.path:
        sys.path.insert(0, _root)
    from mcp_connectors import planning_shared as shared  # type: ignore[no-redef]

#: A buffer is named by a **folder**, never by a path to the store.
type Folder = str | os.PathLike[str]

#: The largest text an entry may hold. A constant rather than a flag and rather
#: than a ``CHECK`` constraint: an oversized message is a recording that is
#: skipped, never a write that fails and never a text cut in half.
MAX_ENTRY_CHARACTERS = 8000


def _now() -> str:
    """The stamp a row here is written with: UTC, ISO-8601."""
    return datetime.now(UTC).isoformat(timespec="seconds")


def _recordable(text: str) -> bool:
    """Whether a stripped text may become an entry: not empty, not oversized."""
    return bool(text) and len(text) <= MAX_ENTRY_CHARACTERS


def _workspace_id(folder: Folder) -> int | None:
    """The id of the workspace ``folder`` names, or ``None`` when there is none.

    Read only: a read never materialises a row, because "no such workspace" and
    "nothing sent yet" are one state.
    """
    text = str(folder).strip()
    if not text:
        return None
    found = appdb._read(
        appdb._select("workspaces", ("id",), "path = ?"),
        (shared.canonical_workspace_path(text),),
    )
    return None if not found else int(found[0][0])


def recall_record(folder: Folder, texts: Sequence[str], cap: int) -> int:
    """Record one flush of sent messages and answer how many entries arrived.

    ``texts`` is the whole flush in the order it went out, and each text enters
    at the newest end. A text the buffer already holds anywhere is not recorded
    again and the entry it already holds is **not moved**: the table's
    ``UNIQUE (workspace_id, text)`` is what makes that true, so there is no
    "already present" branch here and no pre-check query to race with.

    The buffer is then trimmed to ``cap``, oldest out — and only when something
    arrived, because a send the ``UNIQUE`` refused brought nothing new and must
    not cost an entry. ``cap`` of ``0`` is the feature off: nothing is recorded,
    no workspace row is made, and the rows an earlier call wrote are left exactly
    as they are.
    """
    if cap <= 0:
        return 0
    wanted = [
        stripped
        for stripped in (text.strip() for text in texts)
        if _recordable(stripped)
    ]
    if not wanted:
        return 0
    workspace_id = appdb.planning_ensure_workspace(folder)["id"]
    stamp = _now()
    arrived = 0
    for text in wanted:
        arrived += appdb._write(
            "INSERT OR IGNORE INTO sent_messages (workspace_id, text, created_at)"
            " VALUES (?, ?, ?)",
            (workspace_id, text, stamp),
        )
    if arrived:
        appdb._write(
            "DELETE FROM sent_messages WHERE workspace_id = ? AND id NOT IN"
            " (SELECT id FROM sent_messages WHERE workspace_id = ?"
            " ORDER BY id DESC LIMIT ?)",
            (workspace_id, workspace_id, cap),
        )
    return arrived


def recall_entries(folder: Folder) -> list[str]:
    """The buffer of ``folder``, oldest first.

    A folder nobody has recorded into answers an empty list and gains no
    workspace row.
    """
    workspace_id = _workspace_id(folder)
    if workspace_id is None:
        return []
    found = appdb._read(
        appdb._select("sent_messages", ("text",), "workspace_id = ?", order="id"),
        (workspace_id,),
    )
    return [str(row[0]) for row in found]
