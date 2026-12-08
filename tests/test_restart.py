"""The restart verb: the command it rebuilds, the credential hand-off, and the
module's own ``__main__`` entry that makes the re-exec boot the server.

The re-exec runs ``python -m src.api.server``, so the module must carry a
``__main__`` guard that calls ``run()`` — without it the child process imports,
builds the app, and exits without ever serving, which is the bug these cases
guard against.
"""

import subprocess
import sys

import pytest

from src import config as config_module
from src.api import restart as restart_module
from src.config import BootFlags


def test_module_has_main_guard_that_calls_run() -> None:
    """``python -m src.api.server`` must boot the server, not exit silently.

    The restart's re-exec lands on the module's ``__main__``. If that guard is
    missing, the child imports and exits without serving — the whole restart is
    dead. This asserts the guard exists and calls ``run``.
    """
    import src.api.server as server_module

    assert hasattr(server_module, "run"), "the console-script entry must exist"
    # The guard is only meaningful if running the module as __main__ calls run.
    # We check the source carries the guard rather than executing it (which
    # would bind a port); the behaviour is covered by the subprocess test below.
    import inspect

    source = inspect.getsource(server_module)
    assert '__name__ == "__main__"' in source, (
        "src/api/server.py must carry an `if __name__ == \"__main__\": run()` "
        "guard so the restart's re-exec boots the server"
    )


def test_restart_command_rebuilds_from_boot_flags(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The command carries this interpreter, this entry, and this run's flags."""
    monkeypatch.setattr(
        config_module,
        "_boot_flags",
        BootFlags(host="0.0.0.0", port=9002, https=True, llm_debug=True),
    )
    command = restart_module.restart_command()
    assert command[0] == sys.executable
    assert command[1:3] == ["-m", "src.api.server"]
    assert "--host" in command and "0.0.0.0" in command
    assert "--port" in command and "9002" in command
    assert "--https" in command
    assert "--llm-debug" in command


def test_restart_command_carries_user_without_password(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The login travels in the command, the password never does."""
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(user="alice", password="s3cret")
    )
    command = restart_module.restart_command()
    assert "--user" in command and "alice" in command
    assert "--password" not in command
    assert "s3cret" not in " ".join(command)


def test_restart_environment_hands_credential(monkeypatch: pytest.MonkeyPatch) -> None:
    """A gated run hands the credential to the child in the environment."""
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(user="alice", password="s3cret")
    )
    env = restart_module.restart_environment()
    assert env[restart_module.RESTART_CREDENTIAL_ENV] == "alice:s3cret"


def test_take_restart_credential_consumes_and_drops(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The credential is read once and removed from the environment."""
    monkeypatch.setenv(restart_module.RESTART_CREDENTIAL_ENV, "alice:s3cret")
    assert restart_module.take_restart_credential() == ("alice", "s3cret")
    # Consumed: a second read finds nothing.
    assert restart_module.take_restart_credential() is None


def test_module_main_boots_the_server() -> None:
    """Running the module as ``__main__`` calls ``run`` and serves.

    This is the end-to-end proof of the fix: a fresh interpreter executes
    ``python -m src.api.server`` and must reach the point of binding a port —
    i.e. ``run()`` is called. We point it at an unusable port-free setup by
    passing ``--port 0`` is not enough (uvicorn would still bind), so instead
    we let it boot, wait for the "serving on" line, then terminate it.
    """
    proc = subprocess.Popen(
        [sys.executable, "-m", "src.api.server", "--port", "8765"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        # The boot log ends on what to open; that line is printed by run().
        line = proc.stderr.readline() if proc.stderr else ""
        # Readline blocks until the server announces itself or the process dies.
        assert "nojae is serving on" in line, (
            f"the module did not boot the server; stderr said: {line!r}"
        )
    finally:
        proc.terminate()
        proc.wait(timeout=10)