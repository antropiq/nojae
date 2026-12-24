"""The login shell's ``PATH``, appended to this process's at boot.

A service launch — systemd, launchd, a container entrypoint — runs **no shell**,
so nothing a user's rc files put on ``PATH`` ever reaches the app. The folders
that hold a Volta or Homebrew install are then missing here, and with them from
every child this process spawns: the ``console`` and ``fedit`` connectors, the
language servers and the Editor's terminal, all of which inherit this
environment. The configuration docs promise a connector "inherits your
``PATH``", and that only holds when the app itself was started from a shell.

The answer is one question asked once, at boot, of the account's own login
shell: what would ``PATH`` be in a terminal on this machine? Whatever that shell
adds is **appended**, so the folders the run was booted with keep their priority
and a venv interpreter is never shadowed by an rc file's export.

Nothing is guessed about rc files — the shell is asked, so bash, zsh and fish
each answer in their own syntax and a machine with no rc files answers with the
``PATH`` it was handed. When the question cannot be asked (no usable shell, a
timeout, an empty answer) the environment is left exactly as it was: an app that
cannot learn the extra folders keeps working with the ones it has.
"""

import contextlib
import logging
import os
import subprocess
from collections.abc import MutableMapping
from pathlib import Path

from src.config import env_flag

try:  # the account's own record only exists where there is one
    import pwd
except ImportError:  # pragma: no cover - Windows has no password database
    pwd = None  # type: ignore[assignment]

_log = logging.getLogger("nojae")

#: Seconds the shell is given to answer. An rc file that starts something slow
#: must not hold up the boot, and a boot that waits on a prompt never serves.
SHELL_ANSWER_TIMEOUT_SECONDS = 5

#: The one statement the shell runs. ``printf`` rather than ``echo``: a value
#: starting with ``-n`` would be read as a flag by a builtin and lost.
PATH_STATEMENT = 'printf %s "$PATH"'

#: How the shell is started. ``-i`` is not decoration: a stock ``~/.bashrc``
#: returns at once for a non-interactive shell, so the ``export PATH=`` lines
#: users put there are only ever reached by an interactive one. ``-l`` covers
#: the accounts whose additions sit in ``~/.profile`` instead.
SHELL_FLAGS = ("-i", "-l", "-c")

#: Patchable so a test forces the other platform's answer on this runner, the
#: way ``tls.SELECTION_PLATFORM`` does.
SELECTION_PLATFORM: str = os.name

#: Set to a truthy value to boot without asking the shell at all — the escape
#: hatch for a machine where the rc files are not the user's own, or where the
#: probe is unwanted. Same ``1/true/yes/on`` rule as ``NOJAE_DISABLE_MCP``.
DISABLE_ENV = "NOJAE_DISABLE_SHELL_PATH"


def login_shell(env: MutableMapping[str, str] | None = None) -> str | None:
    """The account's login shell, or ``None`` when nothing usable answers.

    The password database comes first: it is the account's own record, and it
    stays right when the environment's ``SHELL`` names something else. A unit
    that sets ``SHELL`` for a terminal pane can point it at a binary that is not
    installed, while the rc files carrying the user's ``PATH`` belong to the
    shell the account actually logs in with.
    """
    values = dict(os.environ if env is None else env)
    candidates: list[str] = []
    if SELECTION_PLATFORM == "posix" and pwd is not None:
        with contextlib.suppress(Exception):
            candidates.append(pwd.getpwuid(os.getuid()).pw_shell)
    if values.get("SHELL"):
        candidates.append(str(values["SHELL"]))
    for shell in candidates:
        if shell and os.path.isfile(shell) and os.access(shell, os.X_OK):
            return shell
    return None


def shell_path(shell: str, timeout: int = SHELL_ANSWER_TIMEOUT_SECONDS) -> str | None:
    """What the login shell says ``PATH`` would be in a terminal here.

    ``None`` when the shell could not be run, ran out of time or printed
    nothing — every one of those leaves the caller's environment untouched.
    The shell's own noise (a job-control warning an interactive start prints)
    goes to stderr and is discarded; only stdout is the answer.
    """
    try:
        done = subprocess.run(
            [shell, *SHELL_FLAGS, PATH_STATEMENT],
            capture_output=True,
            text=True,
            timeout=timeout,
            stdin=subprocess.DEVNULL,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout.strip() or None


def split_path(value: str) -> list[str]:
    """The entries of a ``PATH``-shaped value, empty ones dropped."""
    return [entry for entry in value.split(os.pathsep) if entry]


def append_missing(current: str, extra: str) -> tuple[str, list[str]]:
    """``current`` with the folders ``extra`` names that it lacks.

    Append-only and order-preserving: the booting environment keeps answering
    first, and what the shell adds comes after. The pair is the new value and
    the entries that were actually added, so a caller can report the change
    rather than recompute it.
    """
    kept = split_path(current)
    known = set(kept)
    added: list[str] = []
    for entry in split_path(extra):
        if entry in known:
            continue
        known.add(entry)
        added.append(entry)
    if not added:
        return current, []
    return os.pathsep.join([*kept, *added]), added


def apply_local_paths(env: MutableMapping[str, str] | None = None) -> list[str]:
    """Append this machine's login-shell folders to the process ``PATH``.

    Mutates ``env`` (the process's own by default) and returns the folders it
    added, so the boot can log them. Folders that do not exist are not added:
    an rc file may name a tool that has since gone, and a stale entry only
    lengthens every failed lookup.

    Windows is left alone on purpose. Its ``PATH`` is the registry's and already
    carries the machine and user values a service starts with, and the shell
    this app documents there is Git Bash, whose rc files are not the user's — so
    there is no shell to ask that would answer the question.
    """
    if SELECTION_PLATFORM != "posix" or env_flag(DISABLE_ENV):
        return []
    target = os.environ if env is None else env
    shell = login_shell(target)
    if shell is None:
        _log.info("no login shell to ask for this machine's PATH folders")
        return []
    found = shell_path(shell)
    if found is None:
        _log.info("the login shell %s gave no PATH answer", shell)
        return []
    current = target.get("PATH", "")
    usable = os.pathsep.join(
        entry for entry in split_path(found) if Path(entry).is_dir()
    )
    merged, added = append_missing(current, usable)
    if not added:
        return []
    target["PATH"] = merged
    return added
