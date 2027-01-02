"""The app-owned connector rows: computed from the running process, never a file."""

import asyncio
from pathlib import Path
from typing import Any

import pytest

from src import config as config_module
from src.core import appdb, workspace
from src.core.mcphub import builtins as app_builtins
from src.core.mcphub import constants
from src.core.mcphub.manager import McpManager

#: The app-owned connectors that have a script: the fourth answers in-process and
#: has none, so its file is not meant to exist.
SCRIPT_BACKED = ("console", "fedit", "planner")


@pytest.fixture
def connector_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A stand-in connector folder, with the script-backed rows' scripts in it."""
    folder = tmp_path / "connectors"
    folder.mkdir()
    for connector_id in SCRIPT_BACKED:
        (folder / f"{connector_id}_mcp.py").write_text("", encoding="utf-8")
    monkeypatch.setattr(constants, "MCP_CONNECTORS_DIR", folder)
    return folder


def _rows() -> dict[str, dict[str, Any]]:
    return {row["id"]: row for row in app_builtins.app_owned_connectors()}


class TestTheRows:
    def test_the_rows_come_back_in_their_declared_order(self):
        rows = app_builtins.app_owned_connectors()
        assert [row["id"] for row in rows] == [
            "console", "fedit", "planner", "interaction"
        ]
        assert app_builtins.APP_OWNED_CONNECTOR_IDS == (
            "console", "fedit", "planner", "interaction",
        )

    def test_every_row_is_marked_app_owned_and_labelled(self):
        labels = {
            row["id"]: row["label"] for row in app_builtins.app_owned_connectors()
        }
        assert labels == {
            "console": "Console",
            "fedit": "File editor",
            "planner": "Planner",
            "interaction": "Interaction",
        }
        for row in app_builtins.app_owned_connectors():
            assert row["app_owned"] is True
            assert row["enable"] is True
            assert row["endpoint"] == ""
            assert row["headers"] == {}
            assert row["env"] == {}
            assert row["description"]

    def test_the_script_backed_rows_run_a_local_process(self):
        rows = {row["id"]: row for row in app_builtins.app_owned_connectors()}
        for connector_id in SCRIPT_BACKED:
            assert rows[connector_id]["kind"] == "local"

    def test_the_question_row_has_no_command_and_is_not_a_local_row(self):
        """No connector file was ever meant to exist behind this one."""
        rows = _rows()
        row = rows["interaction"]
        assert row["command"] == []
        assert row["kind"] != "local"
        assert row["install_error"] is None
        assert app_builtins.is_in_process(row) is True
        for connector_id in SCRIPT_BACKED:
            assert app_builtins.is_in_process(rows[connector_id]) is False

    def test_a_row_carries_the_shape_a_declaration_row_carries(self, connector_dir):
        """The hub consumes one shape, whatever produced the row."""
        for row in app_builtins.app_owned_connectors():
            for key in (
                "id",
                "label",
                "description",
                "endpoint",
                "command",
                "kind",
                "enable",
                "headers",
                "env",
            ):
                assert key in row

    def test_the_argv_runs_this_install_on_the_workspace_in_scope(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The argv moves when the process's answers move — nothing is pinned."""
        monkeypatch.setattr(config_module, "python_root", lambda: "/where/else/python")
        moved = tmp_path / "another workspace"
        moved.mkdir()
        with workspace.scope(str(moved)):
            rows = {row["id"]: row for row in app_builtins.app_owned_connectors()}
        expected = [
            "/where/else/python",
            str(connector_dir / "console_mcp.py"),
            "--root-dir",
            workspace.canonical(str(moved)),
            "--transport",
            "stdio",
        ]
        assert rows["console"]["command"] == expected
        assert rows["fedit"]["command"] == [
            "/where/else/python",
            str(connector_dir / "fedit_mcp.py"),
            "--root-dir",
            workspace.canonical(str(moved)),
            "--transport",
            "stdio",
        ]

    def test_the_root_dir_follows_the_workspace_scope(
        self, connector_dir, tmp_path: Path
    ):
        for name in ("a-folder", "b-folder"):
            scoped = tmp_path / name
            scoped.mkdir()
            with workspace.scope(str(scoped)):
                for connector_id in SCRIPT_BACKED:
                    command = _rows()[connector_id]["command"]
                    root = command[command.index("--root-dir") + 1]
                    assert root == workspace.canonical(str(scoped))

    def test_the_planner_store_is_the_one_this_run_opened(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        rows = {row["id"]: row for row in app_builtins.app_owned_connectors()}
        assert _store_token(rows["planner"]["command"]) == str(appdb.database_path())

        moved = tmp_path / "throw-away-install"
        moved.mkdir()
        monkeypatch.setattr(appdb, "PROJECT_ROOT", moved)
        rows = {row["id"]: row for row in app_builtins.app_owned_connectors()}
        assert _store_token(rows["planner"]["command"]) == str(moved / "nojae.db")

    def test_only_the_planner_carries_a_store(self, connector_dir):
        rows = {row["id"]: row for row in app_builtins.app_owned_connectors()}
        assert "--store" not in rows["console"]["command"]
        assert "--store" not in rows["fedit"]["command"]

    def test_no_token_asks_for_a_reference_to_be_expanded(self, connector_dir):
        for row in app_builtins.app_owned_connectors():
            for token in row["command"]:
                assert "${" not in token, row
            for value in row["headers"].values():
                assert "${" not in value
            for value in row["env"].values():
                assert "${" not in value

    def test_a_missing_script_names_the_app_own_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        folder = tmp_path / "empty-connectors"
        folder.mkdir()
        monkeypatch.setattr(constants, "MCP_CONNECTORS_DIR", folder)
        missing = str(folder / "console_mcp.py")
        row = _rows()["console"]
        assert row["install_error"]
        assert missing in row["install_error"]
        assert "command not found" not in row["install_error"]

    def test_an_unnamed_interpreter_names_the_file_it_cannot_start(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch
    ):
        monkeypatch.setattr(config_module, "python_root", lambda: "")
        row = _rows()["planner"]
        assert row["install_error"]
        assert str(connector_dir / "planner_mcp.py") in row["install_error"]

    def test_a_complete_install_carries_no_failure_sentence(self, connector_dir):
        for row in app_builtins.app_owned_connectors():
            assert row["install_error"] is None

    def test_a_damaged_install_still_leaves_the_question_row_healthy(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """No connector folder and no interpreter: only the scripts are missing."""
        folder = tmp_path / "empty-connectors"
        folder.mkdir()
        monkeypatch.setattr(constants, "MCP_CONNECTORS_DIR", folder)
        monkeypatch.setattr(config_module, "python_root", lambda: "")
        rows = _rows()
        for connector_id in SCRIPT_BACKED:
            assert rows[connector_id]["install_error"]
        assert rows["interaction"]["install_error"] is None


class TestTheHubReadsTheSentence:
    def test_a_row_whose_file_is_missing_is_error_at_index_time(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        folder = tmp_path / "empty-connectors"
        folder.mkdir()
        monkeypatch.setattr(constants, "MCP_CONNECTORS_DIR", folder)
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: True)
        manager = McpManager(app_builtins.app_owned_connectors())
        status = {entry["id"]: entry for entry in manager.status()}
        for connector_id in SCRIPT_BACKED:
            assert status[connector_id]["status"] == "error"
            assert status[connector_id]["error"] == _rows()[connector_id]["install_error"]
        assert status["interaction"]["status"] == "running"
        assert status["interaction"]["error"] is None

    def test_a_row_whose_file_is_missing_is_never_spawned(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        folder = tmp_path / "empty-connectors"
        folder.mkdir()
        monkeypatch.setattr(constants, "MCP_CONNECTORS_DIR", folder)
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: True)
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = True
        spawned: list[str] = []

        async def pretend_connect(connector_id: str, info: dict[str, Any]) -> None:
            spawned.append(connector_id)

        monkeypatch.setattr(manager, "_start_connector", pretend_connect)

        async def scenario():
            await manager.start_all()
            await manager.stop_all()

        asyncio.run(scenario())
        assert spawned == []

    def test_a_complete_install_starts_every_script_backed_row_only(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch
    ):
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: True)
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = True
        assert {entry["id"]: entry["status"] for entry in manager.status()} == {
            "console": "stopped",
            "fedit": "stopped",
            "planner": "stopped",
            "interaction": "running",
        }
        spawned: list[str] = []

        async def pretend_connect(connector_id: str, info: dict[str, Any]) -> None:
            spawned.append(connector_id)
            info["status"] = "running"

        monkeypatch.setattr(manager, "_start_connector", pretend_connect)

        async def scenario():
            await manager.start_all()
            await manager.stop_all()

        asyncio.run(scenario())
        assert spawned == list(SCRIPT_BACKED)
        assert "interaction" not in spawned
        assert manager.connector_status("interaction") == "running"

    def test_the_question_row_survives_a_toggle_and_a_shutdown(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch
    ):
        """Neither the settings toggle nor the hub's teardown moves it."""
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: True)
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = True
        spawned: list[str] = []

        async def pretend_connect(connector_id: str, info: dict[str, Any]) -> None:
            spawned.append(connector_id)
            info["status"] = "running"

        monkeypatch.setattr(manager, "_start_connector", pretend_connect)

        async def scenario():
            await manager.start_all()
            manager.start_connector("interaction")
            manager.stop_connector("interaction")
            await manager.stop_all()

        asyncio.run(scenario())
        assert "interaction" not in spawned
        assert manager.connector_status("interaction") == "running"

    def test_a_refused_local_reach_leaves_only_the_script_rows_refused(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch
    ):
        """The app's own feature is not an error on a hardened machine."""
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: False)
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = True
        status = {entry["id"]: entry for entry in manager.status()}
        assert status["interaction"]["status"] == "running"
        assert status["interaction"]["error"] is None
        assert status["interaction"]["kind"] != "local"
        for connector_id in SCRIPT_BACKED:
            assert status[connector_id]["error"] == constants.LOCAL_REACH_REFUSAL

        spawned: list[str] = []

        async def pretend_connect(connector_id: str, info: dict[str, Any]) -> None:
            spawned.append(connector_id)

        monkeypatch.setattr(manager, "_start_connector", pretend_connect)

        async def scenario():
            await manager.start_all()
            await manager.stop_all()

        asyncio.run(scenario())
        assert spawned == []
        assert manager.connector_status("interaction") == "running"

    def test_the_hub_lists_no_tool_for_the_question_row(
        self, connector_dir, monkeypatch: pytest.MonkeyPatch
    ):
        """There is no process to list a tool from, so the name comes by merge."""
        monkeypatch.setattr(constants, "guardrails_speak_here", lambda *a, **k: True)
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = True

        async def pretend_connect(connector_id: str, info: dict[str, Any]) -> None:
            info["status"] = "running"

        monkeypatch.setattr(manager, "_start_connector", pretend_connect)

        listed: list[tuple[Any, Any]] = []

        async def scenario():
            await manager.start_all()
            try:
                listed.append(
                    manager.active_tool_defs([*SCRIPT_BACKED, "interaction"])
                )
            finally:
                await manager.stop_all()

        asyncio.run(scenario())
        assert listed == [([], {})]

    def test_the_missing_connectors_extra_does_not_strike_the_question_row(
        self, connector_dir
    ):
        manager = McpManager(app_builtins.app_owned_connectors())
        manager._installed = False

        asyncio.run(manager.start_all())

        status = {entry["id"]: entry for entry in manager.status()}
        assert status["interaction"]["status"] == "running"
        assert status["console"]["status"] == "stopped"


def _store_token(command: list[str]) -> str:
    return command[command.index("--store") + 1]
