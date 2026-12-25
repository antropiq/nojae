"""Seeding of the workspace's MCP declaration file.

``<working location>/.nojae/mcp-settings.json`` is the one source of MCP
connectors (see :mod:`mcphub.constants`). It joins the reserved folder's
family — ``read-write-policy.json`` — and arrives by the same rule: **seeded by
exclusive create when a folder is admitted as a workspace, never overwritten**.

The seeded bytes are the committed template
(``mcp_connectors/mcp-settings.default.json``) copied verbatim: its
``${NOJAE_PYTHON_ROOT}``, ``${PROJECT_ROOT}`` and ``${NOJAE_PATH_LOCATION}``
references resolve on *every read* (:func:`mcphub.validation.expand_env`), so
one seeded file stays correct after a workspace switch and on a different
machine. The copy is made **as bytes** because a text-mode write on Windows
turns every ``\n`` of the template into ``\r\n``, and the copy would no longer
be the template's bytes.

Because a file is seeded once and never rewritten, a connector the app started
shipping later would never reach a workspace admitted before it. So every seed
also **re-asserts** the built-in entries of
:data:`mcphub.constants.BUILTIN_CONNECTOR_IDS`: one that is absent is taken from
the template and added, one that is present is left exactly as the operator
wrote it — a disabled connector stays disabled, a hand-edited command line stays
hand-edited. It is the same shape as the boot re-asserting the app-owned agent
row, and one mechanism for all three names.

Unlike the policy and the modes there is **no cache to invalidate**: the hub
re-scans the declaration file on every load.

The seeder lives in the hub package (the ``constants``/``discovery``/
``manager`` mirror) because a seeder has to write exactly the bytes its loader
reads, and this loader is the hub's own.
"""

import contextlib
import json
import os
import stat as stat_module
from typing import Any

from . import constants


def _state_dict(state: str, path: Any, error: Any = None) -> dict[str, Any]:
    """The one payload shape the two state readers and the seeder answer with."""
    return {"state": state, "path": str(path), "error": error}


def _seed_dict(
    state: str, path: Any, added: list[str], error: Any = None
) -> dict[str, Any]:
    """A seed's answer: the state, plus **which built-in entries it had to add**."""
    return {**_state_dict(state, path, error), "added": list(added)}


def _is_regular_file(path: str) -> bool:
    try:
        return stat_module.S_ISREG(os.stat(path).st_mode)
    except OSError:
        return False


def _discard_seeded_file(path: str) -> None:
    """Remove a file this call created but could not finish writing.

    Absence is the state the loader reads as "no connectors declared"; a
    half-written file would be a finding of its own. The failure the caller
    reports is the write error, not this cleanup's.
    """
    with contextlib.suppress(OSError):
        os.remove(path)


def mcp_settings_file_path(root: str) -> str:
    """Where the declaration file goes under ``root`` — one level of the reserved folder.

    ``constants.mcp_settings_path()`` is the *active* root; this takes the root
    explicitly, because the workspace switch seeds the folder it is moving to
    before that folder is the workspace the rest of the app sees.
    """
    return os.path.join(root, constants.POLICY_DIRNAME, constants.MCP_SETTINGS_FILENAME)


def default_mcp_settings_bytes() -> bytes:
    """The template's bytes, read fresh through the hub's ``constants``.

    The one place that touches the template, read at call time (no cache, no
    copy at import) so a patched ``MCP_SETTINGS_TEMPLATE`` moves the lookup like
    every other hub path.
    """
    template = constants.MCP_SETTINGS_TEMPLATE
    return template.read_bytes()


def ensure_mcp_settings_file(root: str) -> dict[str, Any]:
    """Create ``<root>/.nojae/mcp-settings.json`` from the template if absent.

    Never overwrites: an existing file is **re-asserted**, so every built-in entry
    that is absent is added from the template while what is already written stays
    as it is — an entry the operator edited or disabled survives every later seed
    byte for byte. A workspace declared before the app shipped a connector gains
    it, and a connector they disabled stays disabled.

    Returns ``{"state": "created" | "existing" | "failed", "path": str,
    "error": Optional[str], "added": [str]}`` — ``added`` names the built-in
    entries this call had to write, so "the file was already there" never reads
    as "nothing happened". The whole function is one ``try``/``except``: a seed
    that cannot happen (read-only mount, a root owned by someone else, no disk,
    missing template, an unreadable declaration) is a **NOTE** for the UI, never
    a reason to refuse opening a project — the workspace still chats, with no
    MCP connectors.
    """
    try:
        return _ensure_mcp_settings(root)
    except Exception as exc:  # noqa: BLE001 — a seed is a note, never a failure
        return _seed_dict("failed", mcp_settings_file_path(root), [],
                          f"{type(exc).__name__}: {exc}")


def _ensure_mcp_settings(root: str) -> dict[str, Any]:
    # The template first, the destination second: a template that cannot be
    # read must leave no half-seeded file behind at the workspace.
    try:
        template_bytes = default_mcp_settings_bytes()
    except OSError as exc:
        return _seed_dict(
            "failed", constants.MCP_SETTINGS_TEMPLATE, [],
            f"the MCP settings template is not readable: {exc.strerror or exc}",
        )

    path = mcp_settings_file_path(root)
    folder = os.path.dirname(path)
    try:
        os.mkdir(folder, mode=0o755)
    except FileExistsError:
        pass
    except OSError as exc:
        return _seed_dict("failed", path, [], exc.strerror or str(exc))

    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        if not _is_regular_file(path):
            # The loader reads a folder at this path as its own failure; the
            # seeder says the same thing rather than claiming a declaration
            # file the loader would reject.
            return _seed_dict(
                "failed", path, [],
                "a folder stands where the MCP settings file belongs",
            )
        return _reassert_builtins(path)
    except PermissionError:
        # Which error a **folder** at that path answers with is the platform's
        # choice: ``EEXIST`` on POSIX, ``EACCES`` on Windows. Same condition,
        # same sentence, so the seeder says what stands there rather than
        # quoting an errno.
        if not _is_regular_file(path):
            return _seed_dict(
                "failed", path, [],
                "a folder stands where the MCP settings file belongs",
            )
        return _seed_dict(
            "failed", path, [], "the MCP settings path cannot be written"
        )
    except OSError as exc:
        return _seed_dict("failed", path, [], exc.strerror or str(exc))

    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(template_bytes)
    except OSError as exc:
        _discard_seeded_file(path)
        return _seed_dict("failed", path, [], exc.strerror or str(exc))

    return _seed_dict("created", path, [])


def _template_entries() -> dict[str, Any]:
    """The template decoded — the definition a re-asserted entry is added from."""
    entries = json.loads(default_mcp_settings_bytes().decode("utf-8"))
    if not isinstance(entries, dict):
        raise ValueError("the template does not hold an object of connectors")
    return entries


def _reassert_builtins(path: str) -> dict[str, Any]:
    """Add the built-in entries ``path`` is missing, and touch nothing else.

    The file is read as JSON to learn which ids it already declares, and only
    the **missing** built-ins are rendered from the template and spliced in as
    text. What the operator wrote — a changed command, a renamed description, an
    entry they disabled — is therefore never re-serialised: their entry keeps its
    own bytes, and a file that already holds all three is not written at all.
    """
    try:
        raw = _read_text(path)
    except OSError as exc:
        return _seed_dict("failed", path, [], exc.strerror or str(exc))
    try:
        data = json.loads(raw)
    except ValueError as exc:
        # Never rebuilt from partial knowledge: a declaration this seeder cannot
        # read is left as it is and reported, not replaced.
        return _seed_dict(
            "failed", path, [],
            f"the MCP settings file is not readable JSON: {exc}",
        )
    if not isinstance(data, dict):
        return _seed_dict(
            "failed", path, [],
            "the MCP settings file must contain an object of connectors keyed by id",
        )

    try:
        template = _template_entries()
    except (OSError, ValueError) as exc:
        return _seed_dict(
            "failed", path, [],
            f"the MCP settings template cannot be read: {exc}",
        )

    added = [
        connector_id
        for connector_id in constants.BUILTIN_CONNECTOR_IDS
        if connector_id not in data and connector_id in template
    ]
    if not added:
        return _seed_dict("existing", path, [])
    try:
        _write_text(
            path,
            _with_entries(raw, {cid: template[cid] for cid in added}),
        )
    except OSError as exc:
        return _seed_dict("failed", path, [], exc.strerror or str(exc))
    return _seed_dict("existing", path, added)


def _with_entries(raw: str, entries: dict[str, Any]) -> str:
    """``raw`` with ``entries`` spliced in as new members of its top object.

    Only the new entries are rendered; the text already there is copied through
    verbatim, because JSON's one insertion point is before the closing brace and
    re-encoding the rest would rewrite bytes this seeder was told not to touch.
    ``raw`` has already been parsed, so its last ``}`` is the top-level close.
    """
    close = raw.rfind("}")
    rendered = json.dumps(entries, indent=2, ensure_ascii=False)
    body = "\n".join(rendered.splitlines()[1:-1])
    head = raw[:close].rstrip()
    if not head.endswith("{"):
        head += ","
    return f"{head}\n{body}\n{raw[close:]}"


def _read_text(path: str) -> str:
    """The file's bytes as text — never through a newline-translating read."""
    with open(path, "rb") as handle:
        return handle.read().decode("utf-8")


def _write_text(path: str, text: str) -> None:
    """Replace ``path``'s content, in bytes, through one rename.

    Bytes because a text-mode write on Windows turns every ``\n`` into
    ``\r\n``; a rename because the file being replaced holds the operator's own
    entries, and a half-written one would be worse than none.
    """
    temp = f"{path}.seeding"
    try:
        with open(temp, "wb") as handle:
            handle.write(text.encode("utf-8"))
        os.replace(temp, path)
    except OSError:
        with contextlib.suppress(OSError):
            os.remove(temp)
        raise


def mcp_settings_file_state(root: str) -> dict[str, Any]:
    """What a **reader** may say about the declaration file, writing nothing.

    ``GET /api/workspace`` asks this instead of
    :func:`ensure_mcp_settings_file` — a workspace is read far more often than
    it is admitted, and a read that leaves a folder in someone's project is the
    mistake the seeding rules forbid. ``absent`` is a normal answer here: the
    workspace simply has no MCP connectors.
    """
    path = mcp_settings_file_path(root)
    try:
        info = os.stat(path)
    except FileNotFoundError:
        return _state_dict("absent", path)
    except OSError as exc:
        return _state_dict("failed", path, exc.strerror or str(exc))
    if not stat_module.S_ISREG(info.st_mode):
        return _state_dict("failed", path, "the MCP settings path is a folder, not a file")
    return _state_dict("existing", path)
