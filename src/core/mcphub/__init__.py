"""MCP connector discovery, tool formatting, and lifecycle management.

Core-only: no FastAPI or browser concerns. Answers "this workspace's
connectors" in two halves: the rows Nojaé itself brings — their definition
produced from the running process (:mod:`mcphub.builtins`) — and the entries
the user declared in ``.nojae/mcp-settings.json`` (kilo.json-style
``remote``/``local`` entries with an ``enable`` flag). That file declares the
**user's** connectors and records every connector's switch; the app's own
connectors are defined in code. Connects one persistent MCP client per enabled
connector for the whole lifetime of the app, on a dedicated asyncio thread, so
synchronous callers (chat worker threads) can bridge onto it with
:meth:`McpManager.call_tool_sync`.

Layout — one concern per file, mirroring ``core/lsphub``:

* :mod:`mcphub.constants` paths (including the workspace declaration
  resolver), retry/timeout policy
* :mod:`mcphub.builtins` the app-owned rows, from the running process
* :mod:`mcphub.validation` shared ``headers``/``env`` and command shapes
* :mod:`mcphub.discovery` assembling, reading and writing the workspace
  declaration
* :mod:`mcphub.formatting` MCP tool/result objects -> OpenAI/plain text
* :mod:`mcphub.process` the subprocess environment helper (shared with lsphub)
* :mod:`mcphub.manager` ``McpManager``: lifecycle, hot toggles, sync bridge

The heavy ``mcp`` package is imported lazily so discovery and formatting
keep working when the optional ``[mcp]`` extra is not installed.
"""

from typing import TYPE_CHECKING, Any

from . import builtins, constants
from .discovery import (
    load_externals,
    mcp_installed,
    mcp_reach_is_refused,
    mcp_settings_file_state,
    set_externals_enabled,
)
from .formatting import extract_tool_result_text, tools_to_openai_format
from .manager import McpManager
from .process import connector_environment
from .validation import argv_from_command, str_map

# Make the names re-exported through ``__getattr__`` visible to type checkers.
# Never executed at runtime, so they are still resolved dynamically by
# ``__getattr__`` and stay patchable on their own module.
if TYPE_CHECKING:
    from .builtins import (
        APP_OWNED_CONNECTOR_IDS,
        APP_OWNED_FILE_MISSING,
        APP_OWNED_INTERPRETER_MISSING,
        app_owned_connectors,
    )
    from .constants import (
        CONNECT_INTERVAL,
        CONNECT_RETRIES,
        CONNECTORS_MISSING_HINT,
        EXTERNAL_CONNECT_RETRIES,
        MCP_CONNECTORS_DIR,
        MCP_SETTINGS_FILENAME,
        MCP_SETTINGS_PATH,
        PROJECT_ROOT,
        STOP_GRACE_SECONDS,
        mcp_settings_path,
    )

_MISSING = object()

#: The modules a hub attribute may live in. ``constants`` first, so a name that
#: exists in both keeps answering from there.
_RE_EXPORTING = (constants, builtins)


def __getattr__(name: str) -> Any:  # PEP 562
    """Resolve a hub attribute from its own module at lookup time.

    Deliberately not a plain ``from .constants import …``: the connector
    directory and the workspace declaration location are module attributes
    precisely so they can be redirected (the tests do), and the code reads
    them through this module. A copy bound here would go stale under a patch
    and make the redirect silently stop working. The app-owned rows answer the
    same way, so a patched ``builtins`` attribute is seen immediately.
    """
    for module in _RE_EXPORTING:
        value = getattr(module, name, _MISSING)
        if value is not _MISSING:
            return value
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = [
    "APP_OWNED_CONNECTOR_IDS",
    "APP_OWNED_FILE_MISSING",
    "APP_OWNED_INTERPRETER_MISSING",
    "CONNECTORS_MISSING_HINT",
    "CONNECT_INTERVAL",
    "CONNECT_RETRIES",
    "EXTERNAL_CONNECT_RETRIES",
    "MCP_CONNECTORS_DIR",
    "MCP_SETTINGS_FILENAME",
    "MCP_SETTINGS_PATH",
    "PROJECT_ROOT",
    "STOP_GRACE_SECONDS",
    "McpManager",
    "app_owned_connectors",
    "argv_from_command",
    "connector_environment",
    "extract_tool_result_text",
    "load_externals",
    "mcp_installed",
    "mcp_reach_is_refused",
    "mcp_settings_file_state",
    "mcp_settings_path",
    "set_externals_enabled",
    "str_map",
    "tools_to_openai_format",
]
