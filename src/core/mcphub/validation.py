"""Shape validation of declarative connector entries.

The validators below interpret the JSON shapes shared by
``.nojae/mcp-settings.json`` and ``.nojae/lsp-settings.json`` (a
``headers``/``env`` mapping of scalars, a kilo-style command), so the
two hubs import them from here rather than duplicating the rules.

Environment references are expanded here as well (``expand_env``), by the
two *discovery* modules right after parsing — that way a per-machine path
or an API key can live in the environment instead of in these gitignored
declarations, and the same file works on every checkout. Names the app
computes itself are answered from ``config.provided_env_values`` rather
than from the environment.
"""

import os
import re
import shlex
from collections.abc import Sequence
from typing import Any

from src.config import PROVIDED_ENV_NAMES, provided_env_values

# ``${NAME}``, plus the shell's ``${NAME:-fallback}`` escape hatch. Only a
# braced reference is special, so a bare ``$`` stays literal and npm version
# pins (``pkg@$latest``) or regexes in a ``command`` are never touched.
ENV_REF_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}")


def expand_env(value: str) -> tuple[str, list[str]]:
    """Substitute ``${NAME}`` / ``${NAME:-fallback}`` references in a string.

    Two value sources, and which one a name uses is decided by the **name**, not
    by precedence: the three the app owns (``config.PROVIDED_ENV_NAMES`` —
    ``${PROJECT_ROOT}``, the workspace ``${NOJAE_PATH_LOCATION}`` and the
    interpreter ``${NOJAE_PYTHON_ROOT}``) are answered by
    ``config.provided_env_values`` and by nothing else, and every other name
    reads :data:`os.environ` — so ``${HOME}`` and a project key like
    ``${CONTEXT7_API_KEY}`` are equally available.

    The owned names are not "app value, else environment": for them the
    environment is never consulted, **even when the app has no answer at this
    moment** (the location outside any workspace's scope, an embedding whose
    ``sys.executable`` is empty), because a fallback there would make the
    invariant depend on the machine. Returns the expanded text plus the names
    that resolved to nothing: an unresolved reference is left written as-is
    rather than blanked out, so a typo stays visible in the entry's validation
    note instead of quietly becoming an empty path or an empty API key.
    """
    missing: list[str] = []
    app_values = provided_env_values()

    def replace(match: "re.Match[str]") -> str:
        name, fallback = match.group(1), match.group(2)
        found = app_values.get(name) if name in PROVIDED_ENV_NAMES else os.environ.get(name)
        if found is not None:
            return found
        if fallback is not None:
            return fallback
        missing.append(name)
        return match.group(0)

    return ENV_REF_RE.sub(replace, value), missing


def expand_env_map(value: dict[str, str]) -> tuple[dict[str, str], list[str]]:
    """Expand every value of a ``headers``/``env`` mapping (keys stay literal)."""
    expanded: dict[str, str] = {}
    missing: list[str] = []
    for key, item in value.items():
        expanded[key], names = expand_env(item)
        missing.extend(names)
    return expanded, missing


def expand_env_list(values: Sequence[str]) -> tuple[list[str], list[str]]:
    """Expand an argv list one element at a time.

    Per-element on purpose: unlike a shell, an expansion here never re-splits
    into several arguments, so an expanded value containing spaces stays one
    argument.
    """
    expanded: list[str] = []
    missing: list[str] = []
    for item in values:
        text, names = expand_env(item)
        expanded.append(text)
        missing.extend(names)
    return expanded, missing


def expand_env_json(value: Any) -> tuple[Any, list[str]]:
    """Expand string references anywhere inside a decoded JSON structure.

    Used for the free-form ``initializationOptions``/``settings`` objects,
    which carry server-specific paths (a ``--tsdk``, a ``tsserver.path``) just
    like ``command`` does. Dict keys are never expanded, and non-strings
    (numbers, booleans, ``null``) are returned untouched.
    """
    missing: list[str] = []
    if isinstance(value, str):
        return expand_env(value)
    if isinstance(value, list):
        items: list[Any] = []
        for item in value:
            expanded, names = expand_env_json(item)
            items.append(expanded)
            missing.extend(names)
        return items, missing
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for key, item in value.items():
            expanded, names = expand_env_json(item)
            result[key] = expanded
            missing.extend(names)
        return result, missing
    return value, missing


def unresolved_env_note(prefix: str, missing: Sequence[str]) -> str | None:
    """One validation note for the environment names an entry referenced."""
    if not missing:
        return None
    names = ", ".join(f"${{{name}}}" for name in dict.fromkeys(missing))
    return f"{prefix}: {names} is not set in the environment — left as written"


def str_map(value: Any) -> dict[str, str] | None:
    """Validate a ``headers``/``env`` entry: string keys, scalar values.

    Returns the coerced mapping, ``{}`` for an unset value, or ``None`` when
    the shape is invalid.
    """
    if value is None:
        return {}
    if not isinstance(value, dict):
        return None
    coerced: dict[str, str] = {}
    for key, item in value.items():
        if not isinstance(key, str) or not isinstance(item, (str, int, float, bool)):
            return None
        coerced[key] = str(item)
    return coerced


def argv_from_command(command: Any, args: Any) -> list[str] | None:
    """Normalize a local connector command into an argv list.

    Accepts a kilo-style argv array or a plain command string (shell-quoting
    rules) with an optional ``args`` list appended. ``None`` when invalid.
    """
    argv: list[str]
    if isinstance(command, str):
        try:
            argv = shlex.split(command)
        except ValueError:
            return None
    elif isinstance(command, list) and command and all(
        isinstance(part, str) and part for part in command
    ):
        argv = list(command)
    else:
        return None
    if args is not None:
        if not isinstance(args, list) or not all(isinstance(a, str) for a in args):
            return None
        argv.extend(args)
    return argv or None
