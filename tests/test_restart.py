"""The restart verb: the command it rebuilds, the credential hand-off, and the
module's own ``__main__`` entry that makes the re-exec boot the server.

The re-exec runs ``python -m src.api.server``, so the module must carry a
``__main__`` guard that calls ``run()`` — without it the child process imports,
builds the app, and exits without ever serving, which is the bug these cases
guard against.
"""

import os
import socket
import subprocess
import sys
import time

import pytest

from src import config as config_module
from src.api import restart as restart_module
from src.config import BootFlags
from src.core.appdb import TEST_SETTINGS_KEY

#: How long a booting child gets to announce itself before the case gives up.
_BOOT_TIMEOUT = 30.0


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


def test_restart_command_carries_the_buffer_size(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A Restart re-boots on the same window instead of dropping back to the default."""
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(last_sent_message_buffer=0)
    )
    command = restart_module.restart_command()
    assert command[command.index("--last-sent-message-buffer") + 1] == "0"


def test_restart_command_carries_no_credential(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Neither half of the credential travels in the command: the whole pair
    rides in the environment hand-off, so a process listing shows no login and
    the re-exec is never handed a half credential for the parser to refuse."""
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(user="alice", password="s3cret")
    )
    command = restart_module.restart_command()
    assert "--user" not in command
    assert "--password" not in command
    assert "alice" not in " ".join(command)
    assert "s3cret" not in " ".join(command)


def test_gated_restart_reexecs_on_its_own_command_line(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The re-exec of a gated run must survive the command line it is handed.

    The command-shape and hand-off cases each pass on their own while the re-exec
    dies: the parser refuses a command line carrying ``--user`` without
    ``--password``, and the hand-off is only consulted after that parse. This
    re-parses the command the restart actually builds, with the hand-off in the
    environment, and requires the credential to come back whole.
    """
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(user="alice", password="s3cret")
    )
    command = restart_module.restart_command()
    env = restart_module.restart_environment()
    monkeypatch.setenv(
        restart_module.RESTART_CREDENTIAL_ENV, env[restart_module.RESTART_CREDENTIAL_ENV]
    )
    # The child parses the flags it is handed — everything past the interpreter
    # and the entry. A gated command line must not be refused.
    parsed = config_module.parse_boot_args(command[3:])
    carried = restart_module.take_restart_credential()
    assert carried == ("alice", "s3cret")
    final = parsed._replace(user=carried[0], password=carried[1])
    assert (final.user, final.password) == ("alice", "s3cret")


def test_restart_environment_hands_credential(monkeypatch: pytest.MonkeyPatch) -> None:
    """A gated run hands the credential to the child without changing it."""
    credentials = ("ali:ce", "s3:cret")
    monkeypatch.setattr(
        config_module, "_boot_flags", BootFlags(user=credentials[0], password=credentials[1])
    )
    env = restart_module.restart_environment()
    monkeypatch.setenv(restart_module.RESTART_CREDENTIAL_ENV, env[restart_module.RESTART_CREDENTIAL_ENV])
    assert restart_module.take_restart_credential() == credentials


def test_take_restart_credential_consumes_and_drops(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The credential is read once and removed from the environment."""
    monkeypatch.setenv(
        restart_module.RESTART_CREDENTIAL_ENV,
        restart_module.encode_credentials("alice", "s3cret"),
    )
    assert restart_module.take_restart_credential() == ("alice", "s3cret")
    # Consumed: a second read finds nothing.
    assert restart_module.take_restart_credential() is None


def _free_port() -> int:
    """A port the OS just released — close enough for a child to grab next."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _isolated_env() -> dict[str, str]:
    """The child's environment: a boot that cannot reach this developer's machine.

    A child inherits ``os.environ`` and would otherwise boot the **install's own**
    store — the developer's configured servers and API keys — because the suite's
    hermeticity guards patch ``appdb.PROJECT_ROOT`` in *this* process and no patch
    crosses into a subprocess. ``TEST_SETTINGS_KEY`` moves the child's store to a
    throw-away root instead; ``PROJECT_ROOT`` is a computed constant never read
    from the environment, so that move cannot be talked out of it. The two
    ``DISABLE`` keys are belt-and-braces against the lifespan spawning connectors.
    """
    env = dict(os.environ)
    env[TEST_SETTINGS_KEY] = "1"
    env.setdefault("NOJAE_DISABLE_MCP", "1")
    env.setdefault("NOJAE_DISABLE_LSP", "1")
    return env


def _wait_for_banner(proc: subprocess.Popen[str]) -> str:
    """The child's boot log, waited for; raises rather than hanging or misreading.

    Read whole and against a deadline: a single ``readline`` cannot tell "slow to
    boot" from "died before booting", and reports the death as a missing banner.
    """
    if proc.stderr is None:
        raise AssertionError("the child was started without a stderr to read")
    deadline = time.monotonic() + _BOOT_TIMEOUT
    collected: list[str] = []
    while time.monotonic() < deadline:
        line = proc.stderr.readline()
        if not line:
            break
        collected.append(line)
        if "nojae is serving on" in line:
            return "".join(collected)
        # An early exit surfaces the rest of the stream, which is where the
        # traceback of a boot that never reached the announcement lives.
        if proc.poll() is not None:
            break
    tail = proc.stderr.read()
    raise AssertionError(
        f"the child never announced a served address (exit {proc.poll()}, "
        f"gave up after {_BOOT_TIMEOUT:g}s); it said:\n"
        f"{''.join(collected)}{tail}"
    )


def test_module_main_boots_the_server() -> None:
    """Running the module as ``__main__`` calls ``run`` and serves.

    This is the end-to-end proof of the fix: a fresh interpreter executes
    ``python -m src.api.server`` and must reach the point of announcing a bound
    address — i.e. ``run()`` is called. Without the ``__main__`` guard the child
    imports, builds the app and exits, and the whole restart is dead.

    The child boots **isolated** (:func:`_isolated_env`) so the proof costs
    nothing: not this developer's store, not their connectors. The port is the
    OS's choice, so the case cannot fail because something else holds a number.
    """
    port = _free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "src.api.server", "--port", str(port)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=_isolated_env(),
    )
    try:
        # The announcement is printed by run(); its presence is the contract.
        assert "nojae is serving on" in _wait_for_banner(proc)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:  # pragma: no cover - a wedged child
            proc.kill()
            proc.wait(timeout=10)