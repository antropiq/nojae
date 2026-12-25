"""Discovery and validation of this workspace's connectors.

Answers "what runs here" in two halves with different owners: the rows Nojaé
itself brings (:mod:`mcphub.builtins`, produced from the running process) and
the entries the user declared in ``<working location>/.nojae/mcp-settings.json``
(kilo.json-style ``remote``/``local`` entries). The file declares the **user's**
connectors and records every connector's switch; the app's own connectors are
defined in code. The file's path is looked up
through ``mcphub.constants.mcp_settings_path()`` *inside* each function call, so
a switched working location moves the read and a patched pin redirects it — one
attribute, not an import dance. The heavy ``mcp`` package is only checked for,
never imported here, so discovery keeps working without the optional extra.
"""

import contextlib
import importlib.util
import json
import os
import stat as stat_module
from pathlib import Path
from typing import Any

from . import builtins as app_owned
from . import constants
from .validation import (
    argv_from_command,
    expand_env,
    expand_env_list,
    expand_env_map,
    str_map,
    unresolved_env_note,
)


def mcp_installed() -> bool:
    """True when the optional ``mcp`` dependency (the ``[mcp]`` extra) is present."""
    return importlib.util.find_spec("mcp") is not None


def mcp_reach_is_refused() -> bool:
    """Must a ``local`` connector be refused here?

    One answer, consulted by :func:`load_externals` (called at boot and on every
    hub reload, so the validation note appears in both) and by ``McpManager``
    (which must not spawn the entry). It is read through this hub's
    ``constants`` — the single named seam — so a test forces it by patching one
    attribute here. The guardrails are the connector prefix lists of
    ``mcp_connectors/path_policy``, so the shape question needs no explicit list.

    Both hubs ask only the *guardrail* half, so their predicates are one shape
    (AGENTS.md — the hubs mirror each other). What a connector's path reach is
    bounded by is those prefix lists, which speak both platforms' path forms;
    its children are short-lived direct children the connector itself kills on
    timeout, on top of the hub's wrapper kill — bounding *path* reach is the
    whole claim a console or fedit makes.
    """
    return not constants.guardrails_speak_here()


def entry_from_declaration(
    name: str,
    connector_id: str,
    entry: Any,
    *,
    refused_local: bool | None = None,
) -> tuple[dict[str, Any] | None, list[str]]:
    """One declaration entry, read and validated — the loader's per-entry rule.

    The **only** place the shape of a connector entry is judged, so the file
    walk (:func:`load_externals`) and the connector wizard's snippet check
    (:mod:`wizard.snippet`) cannot drift: a member the wizard accepts is a
    member this loader accepts, in the same words.

    ``name`` is the declaration file's name, which the sentences begin with, so
    a caller holding a different path (the wizard's) spells its own file and the
    rest of the sentence is unchanged.

    Answers ``(connector, errors)``: an entry that is refused is ``None`` with
    the refusal as the **last** error, and a loaded entry is a dict with the
    notes it earned (an unresolved ``${NAME}``, a refused reach) beside it.
    Entries keep their ``enable`` flag; the caller decides what to do with
    disabled ones.

    ``refused_local`` is the reach answer for the whole scan — a property of the
    deployment, asked once per load so every note in one read agrees. ``None``
    asks the seam here, which is what a caller checking a single entry wants.
    """
    prefix = f"{name}: '{connector_id}'"
    errors: list[str] = []
    if refused_local is None:
        refused_local = mcp_reach_is_refused()
    if not isinstance(entry, dict):
        errors.append(f"{prefix}: entry must be a JSON object — skipped")
        return None, errors
    kind = entry.get("type")
    kind = kind.lower() if isinstance(kind, str) else ""
    if kind not in ("local", "remote"):
        errors.append(f"{prefix}: type must be \"local\" or \"remote\" — skipped")
        return None, errors
    # Every field that may carry a ``${NAME}`` reference is expanded here, in
    # one block, *before* the shape checks below consume it — so a whole ``url``
    # can be an environment reference, and an unresolved name is reported by name
    # before (and thereby explains) the shape error it causes.
    missing: list[str] = []
    headers = str_map(entry.get("headers"))
    env = str_map(entry.get("env"))
    if headers is None or env is None:
        errors.append(
            f"{prefix}: headers/env must be objects of string values — skipped"
        )
        return None, errors
    headers, names = expand_env_map(headers)
    missing.extend(names)
    env, names = expand_env_map(env)
    missing.extend(names)
    endpoint = ""
    command: list[str] | None = None
    if kind == "remote":
        url = entry.get("url")
        if isinstance(url, str):
            url, names = expand_env(url)
            missing.extend(names)
        if not isinstance(url, str) or not url.lower().startswith(
            ("http://", "https://")
        ):
            errors.append(
                f"{prefix}: remote connector needs an http(s) url — skipped"
            )
            return None, errors
        endpoint = url
    else:
        command = argv_from_command(entry.get("command"), entry.get("args"))
        if command is None:
            errors.append(
                f"{prefix}: local connector needs a command — skipped"
            )
            return None, errors
        command, names = expand_env_list(command)
        missing.extend(names)
    note = unresolved_env_note(prefix, missing)
    if note is not None:
        errors.append(note)
    if kind == "local" and refused_local and entry.get("enable", False):
        # A ``local`` entry is a stdio child whose reach is bounded only by the
        # prefixes of ``mcp_connectors/path_policy``. Where those speak nothing
        # the entry is still loaded — a card naming the gap beats a vanished
        # connector — but the hub refuses to start it and marks it ``error`` with
        # the same words. Asked only of an entry that *wants* to run: a disabled
        # one is nobody's missing capability. Remote entries are untouched: they
        # carry no local path reach.
        errors.append(
            f"{prefix}: {constants.LOCAL_REACH_REFUSAL} — not started"
        )
    description = entry.get("description")
    return (
        {
            "id": connector_id,
            "label": connector_id,
            "description": description if isinstance(description, str) else "",
            "endpoint": endpoint,
            "command": command,
            "kind": kind,
            "enable": bool(entry.get("enable", False)),
            "headers": headers or {},
            "env": env or {},
        },
        errors,
    )


def load_externals(
    path: Path | None = None,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Every connector of this workspace: the app's own rows, then the declared ones.

    The app-owned rows always come first and always come back, whatever the file
    holds: a workspace with no declaration file, a damaged one or one that tries
    to define a built-in still runs ``console``, ``fedit`` and ``planner``. Their
    definition is the code's (:mod:`mcphub.builtins`); the file may carry only
    their switch, and that switch is applied here.

    A reserved id in the file is therefore **never loaded** as a connector: an
    entry holding nothing but a switch is the app's own record and earns no note,
    while an entry that tries to define one is ignored with **one** note naming
    that id. Every other entry is walked exactly as before: sorted order, one
    reach answer per scan, one note per refused entry, never raising.

    A missing file yields the app-owned rows and no notes; unreadable/invalid
    JSON (or a folder at that path) yields one file-level error **plus** the
    app-owned rows — damage costs the user connectors and the switches, never
    the app's tools. Entries keep their ``enable`` flag; the caller decides what
    to do with disabled ones.

    ``url``, ``command``/``args``, ``headers`` and ``env`` may reference
    environment variables as ``${NAME}`` (or ``${NAME:-fallback}``): they are
    expanded here, once, so the rest of the package never sees a reference and
    one declaration file works on every machine. An entry that references an
    unset name is still loaded, with a note saying so (see
    :func:`~mcphub.validation.expand_env`).

    Each user entry is judged by :func:`entry_from_declaration`, which this walk
    only calls — the rule has one home, and it judges user entries alone.
    """
    root = path or constants.mcp_settings_path()
    errors: list[str] = []
    data: dict[str, Any] = {}
    damaged = False
    if root.is_file():
        try:
            data = json.loads(root.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            damaged = True
            errors.append(f"{root.name} is not readable JSON: {exc}")
        if not isinstance(data, dict):
            damaged = True
            errors.append(
                f"{root.name} must contain an object of connectors keyed by id"
            )
    elif root.exists():
        # A folder at the declaration's path: damage, not an empty workspace.
        damaged = True
        errors.append(f"{root.name} is a folder, not a declaration file")
    if damaged:
        # The switches live in the file, so damage costs them too — and their
        # default is on, which is the direction this failure has to fall.
        data = {}
    connectors = _app_owned_rows(data, errors)
    if not data:
        return connectors, errors
    # One reach answer per scan, not per entry: the capability is a property of
    # the deployment, and asking once keeps every note in one load consistent.
    refused_local = mcp_reach_is_refused()
    for connector_id in sorted(data):
        if connector_id in app_owned.APP_OWNED_CONNECTOR_IDS:
            # The reserved gate lives here, in the walk: the shape judge below
            # still knows nothing about reserved ids because the wizard calls it
            # for entries the user typed.
            continue
        connector, entry_errors = entry_from_declaration(
            root.name,
            connector_id,
            data[connector_id],
            refused_local=refused_local,
        )
        errors.extend(entry_errors)
        if connector is not None:
            connectors.append(connector)
    return connectors, errors


def _app_owned_rows(data: dict[str, Any], errors: list[str]) -> list[dict[str, Any]]:
    """The app-owned rows, their switches read from ``data``, plus the retired notes.

    The rows themselves are never replaced by the file's data — id, label,
    description and command come from code, always. Only ``enable`` is the
    workspace's to say, and it is honoured whatever else the entry holds: a
    workspace whose retired entry says ``enable: false`` stays switched off. An
    entry that tries to define the connector earns one note naming that id, and
    the app's row stands as it is.
    """
    rows = app_owned.app_owned_connectors()
    for row in rows:
        if row["id"] not in data:
            continue
        entry = data[row["id"]]
        if not isinstance(entry, dict):
            errors.append(_retired_note(row["id"]))
            continue
        if set(entry) - {"enable"}:
            errors.append(_retired_note(row["id"]))
        if "enable" in entry:
            row["enable"] = bool(entry["enable"])
    return rows


def _retired_note(connector_id: str) -> str:
    """One sentence per reserved id: the app starts it, so the entry is not read."""
    return (
        f"'{connector_id}': the app starts this connector itself — this entry "
        "is not read, and may be deleted"
    )


def set_externals_enabled(
    enabled: dict[str, bool], path: Path | None = None
) -> list[str]:
    """Record ``enable`` switches in the declaration file, creating it if needed.

    Only the switch is ever written, for both kinds of row: an entry already
    present keeps every other key and value, and an app-owned id absent from the
    file gets an entry holding its switch and nothing else — a definition there
    would be read back as a retired entry.

    The file comes into being on the first switch that has something to say: an
    app-owned switch that is **on** records nothing, because on is what an absent
    file already means, so a workspace that never expressed a preference keeps
    having no declaration file. A file that cannot be read (unparseable, not an
    object, a folder at that path) is never rebuilt from partial knowledge; it is
    left as it is and reported back as an error list. Ids naming neither a loaded
    row nor an app-owned one are ignored — the caller has already refused them.
    """
    root = path or constants.mcp_settings_path()
    if root.exists() and not root.is_file():
        return [f"Could not update {root.name}: a folder stands at that path"]
    if not root.is_file():
        return _create_settings(root, _new_switches(enabled))
    try:
        data = json.loads(root.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return [f"Could not update {root.name}: {exc}"]
    if not isinstance(data, dict):
        return [f"Could not update {root.name}: top level is not an object"]
    _apply_switches(data, enabled)
    try:
        root.write_text(_settings_text(data), encoding="utf-8")
    except OSError as exc:
        return [f"Could not write {root.name}: {exc}"]
    return []


def _apply_switches(data: dict[str, Any], enabled: dict[str, bool]) -> None:
    """Set the switches of an existing file; add only app-owned switch-only rows."""
    for connector_id, value in enabled.items():
        entry = data.get(connector_id)
        if isinstance(entry, dict):
            entry["enable"] = bool(value)
        elif connector_id not in data and connector_id in app_owned.APP_OWNED_CONNECTOR_IDS:
            # A reserved id holds its switch and nothing else: a definition there
            # would be read back as a retired entry.
            data[connector_id] = {"enable": bool(value)}


def _new_switches(enabled: dict[str, bool]) -> dict[str, Any]:
    """The switch-only entries a file has to be created for: app-owned ones off."""
    return {
        connector_id: {"enable": False}
        for connector_id in app_owned.APP_OWNED_CONNECTOR_IDS
        if not enabled.get(connector_id, True)
    }


def _create_settings(root: Path, entries: dict[str, Any]) -> list[str]:
    """Create the file (and its folder) for a first switch; undo a failed write.

    Absence is the state a reader reports as "nothing declared here", so a first
    write that could not finish removes what it created rather than leaving a
    half-written declaration behind.
    """
    if not entries:
        return []
    made_folder = not root.parent.exists()
    try:
        root.parent.mkdir(parents=True, exist_ok=True)
        root.write_text(_settings_text(entries), encoding="utf-8")
    except OSError as exc:
        with contextlib.suppress(OSError):
            root.unlink()
        if made_folder:
            with contextlib.suppress(OSError):
                root.parent.rmdir()
        return [f"Could not write {root.name}: {exc}"]
    return []


def _settings_text(data: dict[str, Any]) -> str:
    """The declaration's text, in the shape a hand-written file has."""
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def mcp_settings_file_state(root: str) -> dict[str, Any]:
    """What a **reader** may say about the declaration file, writing nothing.

    ``GET /api/workspace`` asks this: a workspace is read far more often than
    anything is written to it, and a read that leaves a folder in someone's
    project is the mistake this reader exists to avoid.

    ``absent`` is a normal answer — the workspace has declared nothing yet —
    and carries no error; ``existing`` is a regular file that parses as a JSON
    object; ``unreadable`` is damage (not JSON, not an object, a folder at that
    path) with a sentence naming what is wrong; ``failed`` is a stat that
    failed for another reason, with the platform's sentence.
    """
    path = os.path.join(root, constants.POLICY_DIRNAME, constants.MCP_SETTINGS_FILENAME)
    name = os.path.basename(path)
    try:
        info = os.stat(path)
    except FileNotFoundError:
        return {"state": "absent", "path": path, "error": None}
    except OSError as exc:
        return {"state": "failed", "path": path, "error": exc.strerror or str(exc)}
    if not stat_module.S_ISREG(info.st_mode):
        return {
            "state": "unreadable",
            "path": path,
            "error": f"{name} is a folder, not a declaration file",
        }
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError as exc:
        return {"state": "unreadable", "path": path, "error": f"{name}: {exc}"}
    try:
        data = json.loads(text)
    except ValueError as exc:
        return {
            "state": "unreadable",
            "path": path,
            "error": f"{name} is not readable JSON: {exc}",
        }
    if not isinstance(data, dict):
        return {
            "state": "unreadable",
            "path": path,
            "error": f"{name} must contain an object of connectors keyed by id",
        }
    return {"state": "existing", "path": path, "error": None}
