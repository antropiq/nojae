"""The connectors Nojaé itself brings, resolved from the running process.

Their definition is a fact this process already knows — its interpreter, its
install folder, the workspace in scope and the store it opened — so it is
computed here and never read from a file. A workspace keeps only the on/off
switch, in its declaration file, like every other connector's.
"""

from pathlib import Path
from typing import Any

from src import config
from src.core import appdb, workspace

from . import constants

#: The connectors the app owns that a **script** backs, in the order the hub lists
#: them: the id, the title a panel shows, the one line saying what the tool is
#: for, and whether it also needs the planning store. The id is the contract — a
#: label never renames a connector.
_APP_OWNED: tuple[tuple[str, str, str, bool], ...] = (
    ("console", "Console", "Runs one command in the workspace and returns its output.", False),
    ("fedit", "File editor", "Reads, previews, applies and reverts source files.", False),
    ("planner", "Planner", "Reads and writes the workspace's planning store.", True),
)

#: The app's own question tool: id, title, the one line saying what it is for.
#: No script and no process behind it — this process answers the call — so it is
#: never given an argv and never started.
_IN_PROCESS_OWNED: tuple[str, str, str] = (
    "interaction",
    "Interaction",
    "Asks the user one question with short option labels and waits for their choice.",
)

#: The reserved ids, in that same order.
APP_OWNED_CONNECTOR_IDS: tuple[str, ...] = (
    *(row[0] for row in _APP_OWNED),
    _IN_PROCESS_OWNED[0],
)

#: A damaged installation: the app's own script is not where it starts it from,
#: or the process cannot name the interpreter it runs on. Never "command not
#: found" — there is no field an operator could fix this in.
APP_OWNED_FILE_MISSING = (
    "this installation is damaged: the app's own connector file is missing "
    "({path}) — reinstall or restore it"
)
APP_OWNED_INTERPRETER_MISSING = (
    "this installation is damaged: the app cannot name the interpreter it runs "
    "on, so it cannot start its own file ({path})"
)


def is_in_process(connector: dict[str, Any]) -> bool:
    """Is this row one the app answers itself, with no process behind it?

    Decided by the row's own shape — an app-owned row carrying no argv — so the
    hub's lifecycle needs no list of ids to leave it alone.
    """
    return bool(connector.get("app_owned")) and not connector.get("command")


def app_owned_connectors() -> list[dict[str, Any]]:
    """The app-owned rows, in :data:`APP_OWNED_CONNECTOR_IDS` order.

    Shaped like a declaration row, plus the ``label`` a panel shows, the
    ``app_owned`` mark and the ``install_error`` sentence the hub refuses on.
    Every value is read at call time, so one attribute patch redirects the
    answer like every other hub path. ``enable`` is on: the workspace's switch
    is applied by the declaration reader.
    """
    return [_app_owned_row(*row) for row in _APP_OWNED] + [_in_process_row()]


def _in_process_row() -> dict[str, Any]:
    """The app's own question tool: a row with no command and nothing to start.

    Its ``kind`` is not ``local`` on purpose: a deployment that refuses local
    MCP reach would otherwise mark the app's own feature as a broken connector.
    """
    connector_id, label, description = _IN_PROCESS_OWNED
    return {
        "id": connector_id,
        "label": label,
        "description": description,
        "endpoint": "",
        "command": [],
        "kind": "in-process",
        "enable": True,
        "headers": {},
        "env": {},
        "app_owned": True,
        "install_error": None,
    }


def _app_owned_row(
    connector_id: str, label: str, description: str, needs_store: bool
) -> dict[str, Any]:
    """One row, its argv built from this process and the workspace in scope."""
    script = constants.MCP_CONNECTORS_DIR / f"{connector_id}_mcp.py"
    interpreter = config.python_root()
    argv = [interpreter, str(script), "--root-dir", workspace.current_root()]
    if needs_store:
        # The store this run opened — a throw-away one included — never a path
        # spelled somewhere.
        argv += ["--store", str(appdb.database_path())]
    argv += ["--transport", "stdio"]
    return {
        "id": connector_id,
        "label": label,
        "description": description,
        "endpoint": "",
        "command": argv,
        "kind": "local",
        "enable": True,
        "headers": {},
        "env": {},
        "app_owned": True,
        "install_error": _install_error(script, interpreter),
    }


def _install_error(script: Path, interpreter: str) -> str | None:
    """The sentence naming the app's own missing file, or ``None`` when it can run."""
    if not interpreter:
        return APP_OWNED_INTERPRETER_MISSING.format(path=script)
    if not script.is_file():
        return APP_OWNED_FILE_MISSING.format(path=script)
    return None
