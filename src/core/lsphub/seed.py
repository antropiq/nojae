"""Seeding of the workspace's LSP template file.

``<working location>/.nojae/lsp-settings.json`` is the one source of language
servers, but unlike the MCP declaration it is **never seeded as a working
file**: every server entry names machine-local paths (its ``workspaceRoot``,
its interpreter shim), so a seeded declaration would be a file the app refuses
to start on every machine but one. What the seed leaves behind instead is the
*template* — ``<working location>/.nojae/lsp-settings.template.json``, a
byte-for-byte copy of the committed example — which the operator copies to
``lsp-settings.json`` and adapts.

It joins the reserved folder's family (``read-write-policy.json``,
``mcp-settings.json``) and arrives by the same rule: **seeded by exclusive
create when a folder is admitted as a workspace, never overwritten**, and
created whenever it is absent.

The bytes are the committed example
(``lsp_connectors/lsp_servers.example.json``) copied verbatim, with nothing
substituted on purpose: its ``${NAME}`` references resolve on *every read*
(:func:`mcphub.validation.expand_env`), so one template stays correct after a
workspace switch and on a different machine. The copy is made **as bytes**
because a text-mode write on Windows turns every ``\n`` into ``\r\n``.

There is **no cache to invalidate**: the hub re-scans the declaration file on
every load, and never reads the template at all.

The seeder lives in the hub package because a seeder has to write exactly the
bytes its loader would read, and this loader is the hub's own.
"""

import contextlib
import os
import stat as stat_module
from typing import Any

from . import constants


def _state_dict(state: str, path: Any, error: Any = None) -> dict[str, Any]:
    """The one payload shape the two state readers and the seeder answer with."""
    return {"state": state, "path": str(path), "error": error}


def _is_regular_file(path: str) -> bool:
    try:
        return stat_module.S_ISREG(os.stat(path).st_mode)
    except OSError:
        return False


def _discard_seeded_file(path: str) -> None:
    """Remove a file this call created but could not finish writing.

    Absence is what the operator reads as "no template here yet"; a half-written
    one would be a finding about a mistake this call made. The failure
    reported is the write error, not this cleanup's.
    """
    with contextlib.suppress(OSError):
        os.remove(path)


def lsp_settings_template_file_path(root: str) -> str:
    """Where the template file goes under ``root`` — one level of the reserved folder.

    ``constants.lsp_settings_path()`` is the *active* root (what the loader
    reads); this takes the root explicitly, because a workspace switch seeds
    the folder it moves to before the rest of the app sees it as the workspace.
    """
    return os.path.join(
        root, constants.POLICY_DIRNAME, constants.LSP_SETTINGS_TEMPLATE_FILENAME
    )


def lsp_settings_file_path(root: str) -> str:
    """Where the hand-written declaration goes under ``root`` (never seeded)."""
    return os.path.join(root, constants.POLICY_DIRNAME, constants.LSP_SETTINGS_FILENAME)


def default_lsp_settings_bytes() -> bytes:
    """The example's bytes, read fresh through the hub's ``constants``.

    The one place that touches the example, read at call time so a patched
    ``LSP_SETTINGS_TEMPLATE`` moves the lookup like every other hub path.
    """
    template = constants.LSP_SETTINGS_TEMPLATE
    return template.read_bytes()


def ensure_lsp_settings_template(root: str) -> dict[str, Any]:
    """Create ``<root>/.nojae/lsp-settings.template.json`` from the example if absent.

    Never overwrites: a template someone trimmed, annotated or replaced with
    their own house style survives every later seed byte for byte. The
    declaration file itself is never created here; only the operator writes
    that, from this template.

    Returns ``{"state": "created" | "existing" | "failed", "path": str,
    "error": Optional[str]}``. A seed that cannot happen (read-only mount, a
    root owned by someone else, no disk, missing example) is a **NOTE** for the
    UI, never a reason to refuse opening a project: a workspace with no
    template can still get a declaration, it just loses the copy-me shortcut.
    """
    try:
        return _ensure_lsp_settings_template(root)
    except Exception as exc:  # noqa: BLE001 — a seed is a note, never a failure
        return _state_dict("failed", lsp_settings_template_file_path(root),
                           f"{type(exc).__name__}: {exc}")


def _ensure_lsp_settings_template(root: str) -> dict[str, Any]:
    # Example first: an example that cannot be read must leave no half-seeded
    # file behind at the workspace.
    try:
        data = default_lsp_settings_bytes()
    except OSError as exc:
        return _state_dict(
            "failed", constants.LSP_SETTINGS_TEMPLATE,
            f"the LSP settings example is not readable: {exc.strerror or exc}",
        )

    path = lsp_settings_template_file_path(root)
    folder = os.path.dirname(path)
    try:
        os.mkdir(folder, mode=0o755)
    except FileExistsError:
        pass
    except OSError as exc:
        return _state_dict("failed", path, exc.strerror or str(exc))

    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        if not _is_regular_file(path):
            # Say what stands there rather than claim a file — the same
            # broken shape the MCP seeder reports.
            return _state_dict(
                "failed", path, "a folder stands where the LSP settings template belongs"
            )
        return _state_dict("existing", path)
    except PermissionError:
        # A **folder** at that path answers ``EEXIST`` on POSIX and ``EACCES``
        # on Windows: name what stands there rather than quote an errno.
        if not _is_regular_file(path):
            return _state_dict(
                "failed", path, "a folder stands where the LSP settings template belongs"
            )
        return _state_dict("failed", path, "the LSP settings template path cannot be written")
    except OSError as exc:
        return _state_dict("failed", path, exc.strerror or str(exc))

    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
    except OSError as exc:
        _discard_seeded_file(path)
        return _state_dict("failed", path, exc.strerror or str(exc))

    return _state_dict("created", path)


def lsp_settings_template_state(root: str) -> dict[str, Any]:
    """What a **reader** may say about the template file, writing nothing.

    ``GET /api/workspace`` asks this instead of
    :func:`ensure_lsp_settings_template`: a workspace is read far more often
    than it is admitted, and a read that leaves a folder in someone's project is
    the mistake the seeding rules forbid. ``absent`` is a normal answer — a
    workspace whose seed failed simply has no template.
    """
    path = lsp_settings_template_file_path(root)
    try:
        info = os.stat(path)
    except FileNotFoundError:
        return _state_dict("absent", path)
    except OSError as exc:
        return _state_dict("failed", path, exc.strerror or str(exc))
    if not stat_module.S_ISREG(info.st_mode):
        return _state_dict("failed", path, "the LSP settings template path is a folder, not a file")
    return _state_dict("existing", path)


def lsp_settings_file_state(root: str) -> dict[str, Any]:
    """What a **reader** may say about the declaration file, writing nothing.

    The declaration is hand-written (the app only ever *toggles* it), so this
    is the one report of whether the workspace has servers declared at all;
    ``absent`` is a plain fact, and the panel can point at the seeded template.
    """
    path = lsp_settings_file_path(root)
    try:
        info = os.stat(path)
    except FileNotFoundError:
        return _state_dict("absent", path)
    except OSError as exc:
        return _state_dict("failed", path, exc.strerror or str(exc))
    if not stat_module.S_ISREG(info.st_mode):
        return _state_dict("failed", path, "the LSP settings path is a folder, not a file")
    return _state_dict("existing", path)
