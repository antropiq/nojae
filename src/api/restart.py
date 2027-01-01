"""Restarting this process on demand — the run's own verb.

The Settings dialog's boot section offers it so source changes land without a
console: the process re-executes **itself** and exits. The command is rebuilt
from this run's boot flags, and the credential travels in an environment
hand-off (:data:`RESTART_CREDENTIAL_ENV`) because the password must not reach
the command line — the new process consumes it on boot and drops it.

The exit waits until the answer has left: a restart that killed the process
before the reply was sent would answer nothing at all, and the browser would
read a dead connection instead of an accepted request.
"""

import json
import logging
import os
import sys
import threading

from src.config import boot_flags, boot_parsed

_log = logging.getLogger("nojae")

#: Seconds between the answer leaving and the process replacing itself.
EXIT_DELAY_SECONDS = 1.0

#: Environment key the credential travels under on a restart. The child
#: consumes it on boot and drops it, so it is never written back into the
#: command line nor left in the child's own environment.
RESTART_CREDENTIAL_ENV = "NOJAE_RESTART_CREDENTIAL"


def encode_credentials(user: str, password: str) -> str:
    """Encode one credential pair for the restart environment hand-off."""
    return json.dumps([user, password], ensure_ascii=False)


def take_restart_credential() -> tuple[str, str] | None:
    """The credential a restarted process was handed, or ``None`` for none.

    Consumed on read: the variable is dropped from the environment either way,
    so a gated run's password lives in the process's memory only.
    """
    raw = os.environ.pop(RESTART_CREDENTIAL_ENV, "")
    try:
        credentials = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(credentials, list) or len(credentials) != 2:
        return None
    user, password = credentials
    if not isinstance(user, str) or not isinstance(password, str):
        return None
    if not user or not password:
        return None
    return user, password


def restartable() -> bool:
    """True when this process was booted by the console script.

    The console script's entry (:func:`src.api.server.run`) is the one place a
    boot command line is parsed, and it records that fact (:func:`boot_parsed`).
    Comparing ``argv[0]`` against the module's own path would never match: the
    ``nojae`` command is a wrapper whose first argument names itself, not
    ``server.py``. A run started any other way (``uvicorn src.api.server:app``,
    a test's ``create_app()``) never parsed one, so there are no flags to carry
    back and the route refuses before scheduling anything.
    """
    return boot_parsed()


def restart_command() -> list[str]:
    """How this process is started again: this interpreter, this entry, this run's flags.

    The credential is **not** in the command: it travels in
    :data:`RESTART_CREDENTIAL_ENV` instead, so it never reaches a process
    listing.
    """
    flags = boot_flags()
    argv = [sys.executable, "-m", "src.api.server"]
    pairs = [
        ("--host", flags.host),
        ("--port", str(flags.port)),
        ("--network-max-retry", str(flags.network_max_retry)),
        ("--network-wait-for", str(flags.network_wait_for)),
        ("--last-sent-message-buffer", str(flags.last_sent_message_buffer)),
    ]
    for option, value in pairs:
        argv += [option, value]
    if flags.https:
        argv.append("--https")
    if flags.llm_debug:
        argv.append("--llm-debug")
    if flags.ssl_verify:
        argv.append("--ssl-verify")
    # Neither half of the credential is in the command: the parser refuses a
    # command line carrying ``--user`` without ``--password``, and the re-exec
    # parses its own command line before it reads the hand-off. The whole pair
    # travels in :data:`RESTART_CREDENTIAL_ENV`, so the command stays parseable.
    return argv


def restart_environment() -> dict[str, str]:
    """The environment the new process is handed, credential included when gated."""
    env = dict(os.environ)
    flags = boot_flags()
    if flags.user is not None and flags.password is not None:
        env[RESTART_CREDENTIAL_ENV] = encode_credentials(flags.user, flags.password)
    else:
        env.pop(RESTART_CREDENTIAL_ENV, None)
    return env


def restart() -> None:
    """Re-execute this process on itself and exit once the answer is out.

    The caller refuses a run with no console-script entry first
    (:func:`restartable`); the re-exec is scheduled on a timer so the HTTP
    worker still sends the reply the click is waiting for before the process
    is replaced.
    """
    command = restart_command()
    env = restart_environment()
    _log.info("restarting on request: %s", " ".join(command))

    def _go() -> None:
        try:
            os.execve(command[0], command, env)
        except OSError as exc:
            _log.error("could not restart: %s", exc)
            # The old process keeps serving; the operator reads this in the console.
            return
        os._exit(1)

    timer = threading.Timer(EXIT_DELAY_SECONDS, _go)
    timer.daemon = True
    timer.start()