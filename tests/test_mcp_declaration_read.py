"""The declaration reader: the app's own rows, the file's, and the switches.

Every connector of a workspace is assembled here: the rows Nojaé itself brings,
produced from the running process, then the entries the user declared in
``.nojae/mcp-settings.json``. What this suite holds:

* the app's rows are answered in every workspace — no file, a corrupt one, an
  empty one — and a reserved id is never loaded from the file;
* a reserved entry carrying only a switch is honoured, and one that defines
  anything earns exactly one note naming that id;
* the ``${NAME}`` answers come from the app, never from the environment, and an
  interpreter the process cannot name is a note rather than a blank;
* the expanded ``--root-dir`` follows the workspace;
* the pin still redirects the lookup and nothing here writes to disk.
"""

import json
import os
from collections.abc import Iterator
from pathlib import Path

import pytest

from src import config as config_module
from src.config import python_root
from src.core import appdb, mcphub, workspace
from src.core.mcphub import constants
from src.core.mcphub.discovery import (
    load_externals,
    mcp_settings_file_state,
    set_externals_enabled,
)
from src.core.mcphub.validation import expand_env
from tests.conftest import scoped


@pytest.fixture
def scratch(tmp_path: Path) -> Iterator[Path]:
    """A scratch workspace with no declaration file yet."""
    with scoped(tmp_path):
        yield tmp_path


def declaration_path(root: Path) -> Path:
    return root / constants.POLICY_DIRNAME / constants.MCP_SETTINGS_FILENAME


def write_declaration(root: Path, entries: dict) -> Path:
    path = declaration_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")
    return path


def declared(connectors: list[dict]) -> dict[str, dict]:
    """The rows that came from the file, by id — the app's own rows excluded."""
    return {
        connector["id"]: connector
        for connector in connectors
        if connector["id"] not in mcphub.APP_OWNED_CONNECTOR_IDS
    }


def app_row(connectors: list[dict], connector_id: str) -> dict:
    return {connector["id"]: connector for connector in connectors}[connector_id]


class TestTheReExport:
    def test_the_hub_reads_the_app_owned_names_through_builtins(self):
        """The hub re-exports them the way it does its constants: at lookup time.

        A copy bound at import would go stale under a patch, which is the one
        thing the hub's own ``__getattr__`` exists to prevent.
        """
        from src.core.mcphub import builtins as app_builtins

        assert mcphub.APP_OWNED_CONNECTOR_IDS == app_builtins.APP_OWNED_CONNECTOR_IDS
        assert mcphub.app_owned_connectors is app_builtins.app_owned_connectors


class TestTheAssembly:
    def test_no_declaration_file_answers_the_three_app_owned_rows(self, scratch: Path):
        connectors, errors = load_externals()

        assert errors == []
        assert [connector["id"] for connector in connectors] == list(
            mcphub.APP_OWNED_CONNECTOR_IDS
        )

    @pytest.mark.parametrize("content", ["{oops", "[]"])
    def test_a_damaged_file_keeps_the_app_owned_rows(self, scratch: Path, content):
        declaration_path(scratch).parent.mkdir(parents=True)
        declaration_path(scratch).write_text(content, encoding="utf-8")

        connectors, errors = load_externals()

        assert [connector["id"] for connector in connectors] == list(
            mcphub.APP_OWNED_CONNECTOR_IDS
        )
        assert len(errors) == 1

    def test_a_folder_at_the_path_keeps_the_app_owned_rows(self, scratch: Path):
        declaration_path(scratch).mkdir(parents=True)

        connectors, errors = load_externals()

        assert [connector["id"] for connector in connectors] == list(
            mcphub.APP_OWNED_CONNECTOR_IDS
        )
        assert len(errors) == 1
        assert declaration_path(scratch).name in errors[0]

    def test_an_empty_object_is_a_clean_read(self, scratch: Path):
        write_declaration(scratch, {})

        connectors, errors = load_externals()

        assert errors == []
        assert [connector["id"] for connector in connectors] == list(
            mcphub.APP_OWNED_CONNECTOR_IDS
        )

    def test_the_app_owned_rows_come_ahead_of_the_file_s_entries(self, scratch: Path):
        write_declaration(
            scratch,
            {"zzz": {"type": "remote", "url": "https://z/mcp", "enable": True}},
        )

        connectors, _errors = load_externals()

        assert [connector["id"] for connector in connectors] == [
            *mcphub.APP_OWNED_CONNECTOR_IDS,
            "zzz",
        ]


class TestTheReservedIds:
    def test_a_retired_entry_is_not_loaded_and_is_named_once(self, scratch: Path):
        """A hand-edited command line is dropped in favour of the app's own."""
        write_declaration(
            scratch,
            {
                "fedit": {
                    "type": "local",
                    "enable": True,
                    "description": "my fedit",
                    "command": ["some-other-binary", "--flag"],
                }
            },
        )

        connectors, errors = load_externals()

        assert "fedit" not in declared(connectors)
        assert len(errors) == 1
        assert "fedit" in errors[0]
        assert app_row(connectors, "fedit")["command"][-1] == "stdio"
        assert app_row(connectors, "fedit")["description"] != "my fedit"

    def test_the_note_names_the_entry_once_and_not_its_fields(self, scratch: Path):
        """One sentence per id, whatever the entry tried to define."""
        write_declaration(
            scratch,
            {
                "console": {
                    "type": "local",
                    "enable": False,
                    "description": "mine",
                    "command": ["other"],
                    "headers": {"K": "v"},
                }
            },
        )

        _connectors, errors = load_externals()

        assert len(errors) == 1
        assert "'console'" in errors[0]

    def test_a_switch_only_entry_sets_the_switch_and_earns_no_note(self, scratch: Path):
        write_declaration(scratch, {"console": {"enable": False}})

        connectors, errors = load_externals()

        assert errors == []
        assert app_row(connectors, "console")["enable"] is False
        # The other two keep their default, which is on.
        assert app_row(connectors, "fedit")["enable"] is True
        assert app_row(connectors, "planner")["enable"] is True

    def test_an_absent_switch_means_on(self, scratch: Path):
        """An entry that defines ``fedit`` is retired, and its row stays on."""
        write_declaration(
            scratch, {"fedit": {"type": "local", "command": ["other"]}}
        )

        connectors, errors = load_externals()

        assert app_row(connectors, "fedit")["enable"] is True
        assert len(errors) == 1 and "fedit" in errors[0]

    def test_a_retired_entry_keeps_its_switch(self, scratch: Path):
        """A definition is ignored, the switch it carries is not.

        An existing workspace's file still holds the three seeded entries, each
        with its ``enable`` flag: a connector that was switched off there stays
        switched off after the app takes the definition over.
        """
        write_declaration(
            scratch,
            {
                "console": {
                    "type": "local",
                    "enable": False,
                    "command": ["other"],
                }
            },
        )

        connectors, errors = load_externals()

        assert app_row(connectors, "console")["enable"] is False
        assert len(errors) == 1 and "'console'" in errors[0]

    def test_a_damaged_file_downgrades_the_switches_to_their_default(self, scratch: Path):
        declaration_path(scratch).parent.mkdir(parents=True)
        declaration_path(scratch).write_text("{oops", encoding="utf-8")

        connectors, _errors = load_externals()

        assert all(connector["enable"] for connector in connectors)

    def test_a_reserved_entry_that_is_not_an_object_is_still_a_note(
        self, scratch: Path
    ):
        write_declaration(scratch, {"console": []})

        connectors, errors = load_externals()

        assert app_row(connectors, "console")["enable"] is True
        assert len(errors) == 1 and "'console'" in errors[0]

    def test_a_reserved_entry_never_duplicates_a_row(self, scratch: Path):
        write_declaration(
            scratch,
            {"planner": {"type": "local", "command": ["other"]}},
        )

        connectors, _errors = load_externals()

        ids = [connector["id"] for connector in connectors]
        assert ids.count("planner") == 1


class TestTheUserEntries:
    def test_a_user_entry_is_loaded_ordered_and_annotated_as_before(self, scratch: Path):
        write_declaration(
            scratch,
            {
                "zeta": {"type": "remote", "url": "https://z/mcp", "enable": True},
                "alpha": {
                    "type": "local",
                    "command": ["npx", "-y", "some-mcp"],
                },
            },
        )

        connectors, errors = load_externals()

        assert errors == []
        assert list(declared(connectors)) == ["alpha", "zeta"]
        assert declared(connectors)["alpha"]["enable"] is False
        assert declared(connectors)["zeta"]["endpoint"] == "https://z/mcp"

    def test_a_user_entry_beside_a_retired_one_keeps_both_answers(self, scratch: Path):
        write_declaration(
            scratch,
            {
                "console": {"type": "local", "command": ["other"]},
                "mine": {"type": "remote", "url": "https://m/mcp", "enable": True},
            },
        )

        connectors, errors = load_externals()

        assert list(declared(connectors)) == ["mine"]
        assert len(errors) == 1 and "'console'" in errors[0]


class TestTheInterpolation:
    def test_project_root_answers_from_the_app_not_the_environment(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        """A stray ``PROJECT_ROOT`` must not redirect connectors elsewhere."""
        monkeypatch.setenv("PROJECT_ROOT", "/someone/elses/checkout")
        from src.config import PROJECT_ROOT

        expanded, missing = expand_env("${PROJECT_ROOT}/mcp_connectors/fedit_mcp.py")
        assert missing == []
        assert expanded == f"{PROJECT_ROOT}/mcp_connectors/fedit_mcp.py"

    def test_python_root_answers_the_running_interpreter(self, monkeypatch):
        """The name resolves to **this** process, whatever the environment says."""
        monkeypatch.setenv("NOJAE_PYTHON_ROOT", "/opt/py/python")
        expanded, missing = expand_env("${NOJAE_PYTHON_ROOT}")
        assert missing == []
        assert expanded == python_root()
        assert expanded != "/opt/py/python"

    def test_an_interpreter_the_process_does_not_know_is_a_note_not_a_blank(
        self, monkeypatch
    ):
        """The one shape with no value: leave the name written, say so."""
        monkeypatch.setenv("NOJAE_PYTHON_ROOT", "/opt/py/python")
        monkeypatch.setattr(config_module, "python_root", lambda: "")
        expanded, missing = expand_env("${NOJAE_PYTHON_ROOT}")
        assert expanded == "${NOJAE_PYTHON_ROOT}"
        assert missing == ["NOJAE_PYTHON_ROOT"]

    def test_the_workspace_switch_moves_the_expanded_root_dir(
        self, tmp_path: Path
    ):
        """One declaration, two roots: ``--root-dir`` follows the location."""
        roots = [tmp_path / "first", tmp_path / "second"]
        for root in roots:
            root.mkdir()
            with scoped(root):
                write_declaration(
                    root,
                    {
                        "mine": {
                            "type": "local",
                            "enable": True,
                            "command": [
                                "${NOJAE_PYTHON_ROOT}",
                                "${PROJECT_ROOT}/mcp_connectors/console_mcp.py",
                                "--root-dir",
                                "${NOJAE_PATH_LOCATION}",
                                "--transport",
                                "stdio",
                            ],
                        }
                    },
                )

        for root in roots:
            with scoped(root):
                connectors, errors = load_externals()
                assert errors == []
                command = declared(connectors)["mine"]["command"]
                assert command[command.index("--root-dir") + 1] == workspace.canonical(
                    str(root)
                )

    def test_the_planner_store_is_the_one_this_run_opened(self, scratch: Path):
        """A ``--store`` token is the running store, never a path spelled by hand."""
        connectors, _errors = load_externals()
        command = app_row(connectors, "planner")["command"]
        assert command[command.index("--store") + 1] == str(appdb.database_path())


class TestThePinStillPins:
    def test_the_pin_wins_over_the_workspace(self, scratch: Path, monkeypatch):
        pinned = scratch / "elsewhere" / "pinned.json"
        pinned.parent.mkdir()
        pinned.write_text(
            json.dumps({"only": {"type": "local", "enable": True, "command": ["x"]}}),
            encoding="utf-8",
        )
        monkeypatch.setattr(constants, "MCP_SETTINGS_PATH", pinned)

        assert constants.mcp_settings_path() == pinned
        connectors, errors = load_externals()
        assert list(declared(connectors)) == ["only"]
        assert errors == []
        assert set_externals_enabled({"only": False}) == []
        assert json.loads(pinned.read_text(encoding="utf-8"))["only"]["enable"] is False

    def test_unpinned_the_workspace_file_answers(self, scratch: Path):
        assert constants.MCP_SETTINGS_PATH is None
        assert constants.mcp_settings_path() == declaration_path(scratch)


class TestTheSwitchWriter:
    def test_an_unknown_id_creates_no_file(self, scratch: Path):
        assert set_externals_enabled({"mine": True}) == []
        assert not declaration_path(scratch).exists()

    def test_an_app_owned_switch_off_creates_the_file(self, scratch: Path):
        assert set_externals_enabled({"console": False}) == []

        data = json.loads(declaration_path(scratch).read_text(encoding="utf-8"))
        assert data == {"console": {"enable": False}}
        connectors, errors = load_externals()
        assert errors == []
        assert app_row(connectors, "console")["enable"] is False
        assert app_row(connectors, "fedit")["enable"] is True

    def test_switching_it_back_on_keeps_the_file_it_created(self, scratch: Path):
        set_externals_enabled({"console": False})

        assert set_externals_enabled({"console": True}) == []

        path = declaration_path(scratch)
        assert json.loads(path.read_text(encoding="utf-8")) == {
            "console": {"enable": True}
        }
        connectors, errors = load_externals()
        assert errors == []
        assert app_row(connectors, "console")["enable"] is True

    def test_the_file_created_has_the_shape_a_hand_written_one_has(
        self, scratch: Path
    ):
        set_externals_enabled({"console": False})

        assert declaration_path(scratch).read_text(encoding="utf-8") == (
            '{\n  "console": {\n    "enable": false\n  }\n}\n'
        )

    def test_app_owned_switches_that_are_on_create_no_file(self, scratch: Path):
        """On is the default, so turning one back on resurrects nothing."""
        every_id_on = dict.fromkeys(mcphub.APP_OWNED_CONNECTOR_IDS, True)

        assert set_externals_enabled(every_id_on) == []

        assert not declaration_path(scratch).exists()
        assert not (scratch / constants.POLICY_DIRNAME).exists()

    def test_an_app_owned_switch_beside_a_user_entry_keeps_it_whole(
        self, scratch: Path
    ):
        path = write_declaration(
            scratch,
            {
                "user": {
                    "type": "remote",
                    "url": "https://u/mcp",
                    "enable": True,
                    "headers": {"K": "${SOME_KEY}"},
                    "env": {"T": "v"},
                }
            },
        )

        assert set_externals_enabled({"planner": False}) == []

        data = json.loads(path.read_text(encoding="utf-8"))
        assert data["user"] == {
            "type": "remote",
            "url": "https://u/mcp",
            "enable": True,
            "headers": {"K": "${SOME_KEY}"},
            "env": {"T": "v"},
        }
        assert data["planner"] == {"enable": False}

    def test_an_app_owned_entry_already_in_the_file_is_updated(self, scratch: Path):
        path = write_declaration(scratch, {"fedit": {"enable": True}})

        assert set_externals_enabled({"fedit": False}) == []

        assert json.loads(path.read_text(encoding="utf-8")) == {
            "fedit": {"enable": False}
        }

    def test_an_unknown_id_never_becomes_a_row_beside_an_app_owned_one(
        self, scratch: Path
    ):
        path = write_declaration(scratch, {})

        set_externals_enabled({"ghost": True, "fedit": False})

        assert json.loads(path.read_text(encoding="utf-8")) == {
            "fedit": {"enable": False}
        }

    def test_flips_flags_and_preserves_everything_else(self, scratch: Path):
        path = write_declaration(
            scratch,
            {
                "a": {"type": "remote", "url": "https://a", "enable": False, "custom": "keep"},
                "b": {"type": "local", "command": ["x"], "enable": True},
                "untouched": {"type": "remote", "url": "https://u", "enable": True},
            },
        )
        assert set_externals_enabled({"a": True, "b": False}) == []
        data = json.loads(path.read_text(encoding="utf-8"))
        assert data["a"] == {
            "type": "remote", "url": "https://a", "enable": True, "custom": "keep",
        }
        assert data["b"]["enable"] is False
        assert data["untouched"]["enable"] is True

    def test_an_unknown_id_is_not_added(self, scratch: Path):
        path = write_declaration(scratch, {})
        set_externals_enabled({"ghost": True})
        assert json.loads(path.read_text(encoding="utf-8")) == {}

    @pytest.mark.parametrize("content", ["{oops", "[]"])
    def test_a_damaged_file_is_left_untouched(self, scratch: Path, content: str):
        path = declaration_path(scratch)
        path.parent.mkdir(parents=True)
        path.write_text(content, encoding="utf-8")

        errors = set_externals_enabled({"console": False})

        assert errors and path.name in errors[0]
        assert path.read_text(encoding="utf-8") == content

    def test_a_folder_at_the_path_is_reported_and_left_alone(self, scratch: Path):
        declaration_path(scratch).mkdir(parents=True)

        errors = set_externals_enabled({"console": False})

        assert errors and declaration_path(scratch).name in errors[0]
        assert declaration_path(scratch).is_dir()

    def test_a_write_that_cannot_happen_leaves_no_file(
        self, scratch: Path, monkeypatch: pytest.MonkeyPatch
    ):
        def refuse(*_args, **_kwargs):
            raise OSError("no room on the device")

        monkeypatch.setattr(Path, "write_text", refuse)

        errors = set_externals_enabled({"console": False})

        assert errors and declaration_path(scratch).name in errors[0]
        assert not declaration_path(scratch).exists()
        assert not (scratch / constants.POLICY_DIRNAME).exists()


class TestAReaderNeverWrites:
    def test_reading_leaves_no_reserved_folder_behind(self, scratch: Path):
        connectors, _errors = load_externals()

        assert connectors
        assert not (scratch / constants.POLICY_DIRNAME).exists()
        assert not declaration_path(scratch).exists()

    def test_reading_an_existing_file_leaves_its_bytes_alone(self, scratch: Path):
        path = write_declaration(scratch, {"mine": {"type": "local", "command": ["x"]}})
        before = path.read_bytes()

        load_externals()
        load_externals()

        assert path.read_bytes() == before
        # And the file state reader reports without writing, as the workspace
        # payload asks it to.
        assert mcp_settings_file_state(str(scratch))["state"] == "existing"


class TestTheFileState:
    """Absence and damage are two different facts, and never share a word."""

    def test_absent_is_a_normal_answer_with_no_sentence(self, scratch: Path):
        state = mcp_settings_file_state(str(scratch))

        assert state["state"] == "absent"
        assert state["error"] is None
        assert not declaration_path(scratch).exists()

    def test_an_empty_object_is_existing(self, scratch: Path):
        write_declaration(scratch, {})

        state = mcp_settings_file_state(str(scratch))

        assert state["state"] == "existing"
        assert state["error"] is None

    def test_a_declaration_is_existing(self, scratch: Path):
        write_declaration(scratch, {"mine": {"type": "local", "command": ["x"]}})

        assert mcp_settings_file_state(str(scratch))["state"] == "existing"

    @pytest.mark.parametrize("content", ["{oops", "[]", "null"])
    def test_a_file_that_is_not_a_json_object_is_unreadable(
        self, scratch: Path, content: str
    ):
        path = declaration_path(scratch)
        path.parent.mkdir(parents=True)
        path.write_text(content, encoding="utf-8")

        state = mcp_settings_file_state(str(scratch))

        assert state["state"] == "unreadable"
        assert state["error"]
        assert path.read_text(encoding="utf-8") == content

    def test_a_folder_at_the_path_is_unreadable_naming_it(self, scratch: Path):
        declaration_path(scratch).mkdir(parents=True)

        state = mcp_settings_file_state(str(scratch))

        assert state["state"] == "unreadable"
        assert "folder" in state["error"]
        assert declaration_path(scratch).is_dir()

    def test_a_stat_that_fails_otherwise_reports_the_platform_sentence(
        self, scratch: Path, monkeypatch: pytest.MonkeyPatch
    ):
        path = declaration_path(scratch)
        real_stat = os.stat

        def refuse(target, *args, **kwargs):
            if str(target) == str(path):
                raise PermissionError(13, "denied by the platform")
            return real_stat(target, *args, **kwargs)

        monkeypatch.setattr(os, "stat", refuse)

        state = mcp_settings_file_state(str(scratch))

        assert state["state"] == "failed"
        assert state["error"]
