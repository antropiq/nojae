"""The PATH a service-launched app boots with, and what its children inherit.

The behaviour under test is the one a systemd (or launchd) start breaks: the
account's rc files declare folders — a Volta or Homebrew install — that no shell
ever put in front of the app, so ``npx`` and friends answer for the user at a
terminal and not for the agent. These cases pin the contract, not the machine:
no case runs a real login shell, so a developer's own rc files cannot move one.

``connector_environment`` is asserted here too, because that is the whole point
of fixing the **app** process rather than each connector: the ``console`` and
``fedit`` children, the language servers and the Editor's terminal all inherit
this environment, so one boot-time answer reaches every one of them.
"""

import os

import pytest

from src.config import PROJECT_ROOT
from src.core import shellpath
from src.core.mcphub.process import connector_environment


@pytest.fixture(autouse=True)
def _a_stated_platform_and_no_switch(monkeypatch):
    """A case says which platform it means instead of inheriting the runner's."""
    monkeypatch.setattr(shellpath, "SELECTION_PLATFORM", "posix")
    monkeypatch.delenv(shellpath.DISABLE_ENV, raising=False)


def _answered(monkeypatch, shell: str | None, path: str | None) -> None:
    """Force the two questions the probe asks, so no real shell is started."""
    monkeypatch.setattr(shellpath, "login_shell", lambda env=None: shell)
    monkeypatch.setattr(shellpath, "shell_path", lambda found, timeout=0: path)


def test_the_shell_folders_are_appended_after_the_ones_the_run_booted_with(
    tmp_path, monkeypatch
):
    booted = tmp_path / "venv-bin"
    brew, volta = tmp_path / "brew", tmp_path / "volta"
    for folder in (booted, brew, volta):
        folder.mkdir()
    _answered(
        monkeypatch, "/bin/sh", os.pathsep.join([str(brew), str(volta), str(booted)])
    )

    env = {"PATH": str(booted)}
    added = shellpath.apply_local_paths(env)

    assert added == [str(brew), str(volta)]
    # The booting environment keeps answering first: an rc file's export cannot
    # shadow the interpreter this run was started with.
    assert env["PATH"] == os.pathsep.join([str(booted), str(brew), str(volta)])


def test_a_folder_the_shell_names_but_this_machine_lacks_is_not_added(
    tmp_path, monkeypatch
):
    booted = tmp_path / "venv-bin"
    gone = tmp_path / "uninstalled-tool"
    booted.mkdir()
    _answered(monkeypatch, "/bin/sh", os.pathsep.join([str(booted), str(gone)]))

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == []
    assert env == {"PATH": str(booted)}


def test_the_environment_is_untouched_when_the_shell_gives_no_answer(
    tmp_path, monkeypatch
):
    booted = tmp_path / "venv-bin"
    booted.mkdir()
    _answered(monkeypatch, "/bin/sh", None)

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == []
    assert env == {"PATH": str(booted)}


def test_the_environment_is_untouched_when_no_usable_shell_answers(
    tmp_path, monkeypatch
):
    booted = tmp_path / "venv-bin"
    booted.mkdir()
    _answered(monkeypatch, None, os.pathsep.join([str(tmp_path / "volta")]))

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == []
    assert env == {"PATH": str(booted)}


def test_applying_again_adds_nothing_a_second_time(tmp_path, monkeypatch):
    """A restart re-runs the boot, and must not lengthen ``PATH`` each time."""
    booted = tmp_path / "venv-bin"
    volta = tmp_path / "volta"
    for folder in (booted, volta):
        folder.mkdir()
    _answered(monkeypatch, "/bin/sh", os.pathsep.join([str(volta)]))

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == [str(volta)]
    assert shellpath.apply_local_paths(env) == []
    assert env["PATH"] == os.pathsep.join([str(booted), str(volta)])


def test_the_probe_is_switched_off_by_its_environment_key(tmp_path, monkeypatch):
    booted = tmp_path / "venv-bin"
    volta = tmp_path / "volta"
    for folder in (booted, volta):
        folder.mkdir()
    monkeypatch.setenv(shellpath.DISABLE_ENV, "1")
    _answered(monkeypatch, "/bin/sh", str(volta))

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == []
    assert env == {"PATH": str(booted)}


def test_a_windows_run_is_left_alone(tmp_path, monkeypatch):
    """No shell is asked there, so nothing is appended and nothing is refused."""
    booted = tmp_path / "venv-bin"
    booted.mkdir()
    monkeypatch.setattr(shellpath, "SELECTION_PLATFORM", "nt")
    _answered(monkeypatch, "C:\\Program Files\\Git\\bin\\bash.exe", r"C:\tools\bin")

    env = {"PATH": str(booted)}
    assert shellpath.apply_local_paths(env) == []
    assert env == {"PATH": str(booted)}


def test_the_account_shell_wins_over_an_environment_that_names_a_missing_file(
    tmp_path, monkeypatch
):
    """The unit's ``SHELL`` is for a terminal pane; the rc files are the account's.

    This is the shape of the real failure: ``SHELL`` pointing at a binary that is
    not installed while the account logs in with one whose rc files carry the
    folders being looked for.
    """
    account_shell = tmp_path / "bash"
    account_shell.write_text("#!/bin/sh\n")
    account_shell.chmod(0o755)
    monkeypatch.setattr(
        shellpath.pwd, "getpwuid", lambda uid: type("R", (), {"pw_shell": str(account_shell)})
    )

    env = {"SHELL": str(tmp_path / "not-installed-shell")}
    assert shellpath.login_shell(env) == str(account_shell)


def test_no_shell_answers_when_no_candidate_is_an_executable_file(monkeypatch):
    monkeypatch.setattr(shellpath.pwd, "getpwuid", lambda uid: type("R", (), {"pw_shell": ""}))

    assert shellpath.login_shell({"SHELL": "/no/such/shell"}) is None


def test_a_shell_that_cannot_be_started_answers_none(monkeypatch):
    def _boom(*args, **kwargs):
        raise OSError("exec format error")

    monkeypatch.setattr(shellpath.subprocess, "run", _boom)
    assert shellpath.shell_path("/bin/sh") is None


def test_a_shell_that_prints_nothing_answers_none(monkeypatch):
    monkeypatch.setattr(
        shellpath.subprocess,
        "run",
        lambda *a, **k: type("R", (), {"stdout": "  \n"}),
    )
    assert shellpath.shell_path("/bin/sh") is None


def test_the_interactive_flag_is_part_of_the_question(monkeypatch):
    """Without ``-i`` a stock ``~/.bashrc`` returns at once and says nothing.

    The flag is the difference between finding the user's folders and not, so it
    is asserted as the command that is actually run.
    """
    seen: list[list[str]] = []

    def _record(argv, **kwargs):
        seen.append(list(argv))
        return type("R", (), {"stdout": "/usr/bin"})()

    monkeypatch.setattr(shellpath.subprocess, "run", _record)
    assert shellpath.shell_path("/bin/bash") == "/usr/bin"
    assert "-i" in seen[0] and "-l" in seen[0] and "-c" in seen[0]


def test_the_connectors_inherit_the_appended_folders(tmp_path, monkeypatch):
    """One boot fix reaches the children: they are built from this environment."""
    booted = tmp_path / "venv-bin"
    volta = tmp_path / "volta"
    for folder in (booted, volta):
        folder.mkdir()
    monkeypatch.setenv("PATH", str(booted))
    _answered(monkeypatch, "/bin/sh", str(volta))

    assert shellpath.apply_local_paths() == [str(volta)]
    child = connector_environment(PROJECT_ROOT)
    assert os.pathsep.join([str(booted), str(volta)]) == child["PATH"]
