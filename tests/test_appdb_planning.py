"""The planning store's app-side accessors: rows, state moves, lot reads.

Two things this file is careful about, because both are rules rather than
plumbing:

* **a folder, not a path to the store** — every accessor names the workspace by
  the folder the caller already holds, and two spellings of one folder reach one
  row;
* **no body and no thread in the wrong answer** — a listing carries sizes, the
  lot read carries the map's body and each task's identity, and
  ``conversation_history`` is written by the app and read by nobody.

Hermeticity is the suite's: ``appdb.PROJECT_ROOT`` is already a temporary
install root for every test (``tests/conftest.py``), so nothing here names a
location.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from src.core import appdb, editorfs

#: The stamp a row this suite writes by hand carries — UTC, ISO-8601, as the app
#: writes its own.
NOW = datetime.now(UTC).isoformat(timespec="seconds")


# -- the fixtures ---------------------------------------------------------------


@pytest.fixture(autouse=True)
def backup_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The pre-delete copy's folder, moved into this test's scratch tree.

    It is install-scoped, so a suite that left copies in it would be writing into
    the developer's own tree — the redirect ``tests/test_prompt_helpers.py`` makes
    for the same reason.
    """
    folder = tmp_path / "editor_backups"
    monkeypatch.setattr(editorfs.constants, "BACKUP_DIR", folder)
    return folder


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """A project folder of this test's own, made on disk."""
    root = tmp_path / "project"
    root.mkdir()
    return root


def _insert_task(
    documentation_id: int,
    position: int,
    title: str,
    content: str = "",
    *,
    picture: bool = False,
) -> int:
    """A task row, written through the store seam rather than a raw handle.

    The connector's create verb is what an agent uses; this suite drives the rows
    a run finds, so its fixture writes them with one statement.
    """
    appdb._write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            documentation_id,
            title,
            content,
            position,
            1 if picture else 0,
            "ready",
            NOW,
            NOW,
        ),
    )
    found = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ? AND position = ?"),
        (documentation_id, position),
    )
    return found[0][0]


def _set_status(documentation_id: int, status: str) -> None:
    """Write a status straight to the row, for a fixture that is not the subject."""
    appdb._write(
        "UPDATE documentations SET status = ? WHERE id = ?", (status, documentation_id)
    )


def _history(documentation_id: int) -> str:
    """The stored thread of one document, read past the accessors."""
    found = appdb._read(
        "SELECT conversation_history FROM documentations WHERE id = ?",
        (documentation_id,),
    )
    return found[0][0]


@pytest.fixture
def lot(folder: Path) -> dict[str, int]:
    """One taskified document with a big picture and two tasks, and the ids."""
    documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")
    documentation_id = documentation["id"]
    picture = _insert_task(documentation_id, 0, "The map", "# Map", picture=True)
    first = _insert_task(documentation_id, 1, "First", "# First body")
    second = _insert_task(documentation_id, 2, "Second", "# Second body")
    _set_status(documentation_id, "ready")
    _set_status(documentation_id, "taskified")
    return {
        "documentation": documentation_id,
        "picture": picture,
        "first": first,
        "second": second,
    }


# -- workspace identity ---------------------------------------------------------


class TestTheWorkspaceRow:
    def test_three_spellings_of_one_folder_create_one_row(
        self, folder: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """``~``-prefixed, relative and already canonical: one row, one path."""
        monkeypatch.setenv("HOME", str(folder.parent))
        monkeypatch.setenv("USERPROFILE", str(folder.parent))
        canonical = appdb.planning_ensure_workspace(str(folder))
        assert appdb.planning_ensure_workspace(f"~/{folder.name}") == canonical
        monkeypatch.chdir(folder.parent)
        assert appdb.planning_ensure_workspace(folder.name) == canonical
        assert appdb._read("SELECT count(*) FROM workspaces") == [(1,)]

    def test_the_label_is_the_folder_name_and_the_stamps_are_the_apps(self, folder: Path):
        workspace = appdb.planning_ensure_workspace(str(folder))
        assert workspace["label"] == folder.name
        assert workspace["path"] == str(folder.resolve())
        assert workspace["createdAt"].endswith("+00:00")
        assert workspace["lastSeenAt"] == workspace["createdAt"]

    def test_a_read_never_creates_the_row(self, folder: Path):
        assert appdb.planning_workspace(str(folder)) is None
        assert appdb.planning_documentations(str(folder)) == []
        assert appdb._read("SELECT count(*) FROM workspaces") == [(0,)]
        # And a second read of the same folder answers the same nothing.
        assert appdb.planning_workspace(str(folder)) is None
        assert appdb._read("SELECT count(*) FROM workspaces") == [(0,)]

    def test_the_first_write_materialises_the_row(self, folder: Path):
        appdb.planning_add_documentation(folder, "Spec")
        assert appdb.planning_workspace(str(folder)) is not None
        assert appdb._read("SELECT count(*) FROM workspaces") == [(1,)]


# -- documentations -------------------------------------------------------------


class TestTheDocumentationReads:
    def test_the_listing_carries_sizes_and_a_task_count_and_no_body(
        self, folder: Path, lot
    ):
        listed = appdb.planning_documentations(str(folder))
        assert len(listed) == 1
        row = listed[0]
        assert row["title"] == "Checkout"
        assert row["status"] == "taskified"
        assert row["contentSize"] == len(b"# Spec")
        # The map is context, not a step of the run, so it is not counted.
        assert row["taskCount"] == 2
        assert "content" not in row
        assert "conversationHistory" not in row

    def test_a_status_narrows_the_listing(self, folder: Path):
        appdb.planning_add_documentation(folder, "Draft one")
        assert [
            row["title"] for row in appdb.planning_documentations(str(folder), "draft")
        ] == ["Draft one"]
        assert appdb.planning_documentations(str(folder), "taskified") == []

    def test_an_unknown_status_is_refused(self, folder: Path):
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_documentations(str(folder), "not_started")
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.status_unknown"

    def test_a_documentation_is_reachable_by_id_and_by_title(self, folder: Path, lot):
        by_id = appdb.planning_documentation(str(folder), lot["documentation"])
        by_title = appdb.planning_documentation(str(folder), title="Checkout")
        assert by_id == by_title
        assert by_id["content"] == "# Spec"
        assert by_id["status"] == "taskified"

    def test_the_id_is_the_tie_breaker_when_both_are_given(self, folder: Path, lot):
        found = appdb.planning_documentation(
            str(folder), lot["documentation"], title="Nothing of that name"
        )
        assert found["title"] == "Checkout"

    def test_a_title_matching_nothing_is_a_refusal_naming_the_candidates(
        self, folder: Path
    ):
        appdb.planning_add_documentation(folder, "Checkout")
        appdb.planning_add_documentation(folder, "Search")
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_documentation(str(folder), title="Absent")
        sentence = str(caught.value)
        assert "Absent" in sentence
        assert "Checkout" in sentence and "Search" in sentence

    def test_a_documentation_of_another_workspace_is_not_reachable(
        self, folder: Path, tmp_path: Path
    ):
        other = tmp_path / "other"
        other.mkdir()
        mine = appdb.planning_add_documentation(folder, "Mine")
        theirs = appdb.planning_add_documentation(other, "Theirs")
        assert (
            appdb.planning_documentation(str(other), theirs["id"])["title"] == "Theirs"
        )
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_documentation(str(other), mine["id"])
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.documentation_unknown"

    def test_a_row_read_on_a_folder_nobody_planned_in_answers_the_rows_refusal(
        self, folder: Path
    ):
        """Nothing written here yet is the same state as a row of another project.

        The refusal is the row's own — it names what was asked for and what is
        held instead — and the read still creates no workspace row.
        """
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_documentation(str(folder), 1)
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.documentation_unknown"
        assert "1" in str(caught.value)
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_task(str(folder), 1)
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.task_unknown"
        assert appdb._read("SELECT count(*) FROM workspaces") == [(0,)]


# -- the lot read ---------------------------------------------------------------


class TestTheLotRead:
    def test_the_map_body_travels_and_the_task_bodies_do_not(self, folder: Path, lot):
        found = appdb.planning_task_lot(str(folder), lot["documentation"])
        assert found["bigPicture"]["content"] == "# Map"
        assert [task["title"] for task in found["tasks"]] == ["First", "Second"]
        assert [task["position"] for task in found["tasks"]] == [1, 2]
        assert all(task["state"] == "ready" for task in found["tasks"])
        assert found["taskCount"] == 2
        assert found["tasks"][0]["contentSize"] == len(b"# First body")
        for task in found["tasks"]:
            assert "content" not in task

    def test_the_tasks_are_in_position_order_whatever_they_were_written_in(
        self, folder: Path
    ):
        documentation = appdb.planning_add_documentation(folder, "Ordered")
        documentation_id = documentation["id"]
        _insert_task(documentation_id, 2, "Second")
        _insert_task(documentation_id, 0, "Map", "map", picture=True)
        _insert_task(documentation_id, 1, "First")
        found = appdb.planning_task_lot(str(folder), documentation_id)
        assert [task["position"] for task in found["tasks"]] == [1, 2]

    def test_no_answer_holds_the_captured_thread(self, folder: Path, lot):
        """The column's one writer is the app, and no read here answers it."""
        appdb.planning_save_conversation_history(
            str(folder),
            lot["documentation"],
            json.dumps({"format": "nojae-chat-session", "messages": []}),
        )
        answers = [
            appdb.planning_documentation(str(folder), lot["documentation"]),
            *appdb.planning_documentations(str(folder)),
            appdb.planning_task_lot(str(folder), lot["documentation"]),
            appdb.planning_task(str(folder), lot["first"]),
        ]
        for answer in answers:
            assert "conversationHistory" not in answer
            assert "conversation_history" not in answer
            assert "nojae-chat-session" not in json.dumps(answer)

    def test_one_task_is_read_with_its_body_and_its_remarks(self, folder: Path, lot):
        found = appdb.planning_task(str(folder), lot["first"])
        assert found["content"] == "# First body"
        assert found["state"] == "ready"
        assert found["remarks"] == ""
        assert found["isBigPicture"] is False

    def test_a_task_of_another_workspace_is_not_reachable(
        self, folder: Path, lot, tmp_path: Path
    ):
        other = tmp_path / "other"
        other.mkdir()
        appdb.planning_add_documentation(other, "Theirs")
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_task(str(other), lot["first"])
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.task_unknown"


# -- the documentation's runner moves -------------------------------------------


class TestTheRunnerDocumentationMoves:
    def test_the_three_runner_moves_land(self, folder: Path):
        documentation = appdb.planning_add_documentation(folder, "Run")
        documentation_id = documentation["id"]
        _insert_task(documentation_id, 0, "Map", picture=True)
        _set_status(documentation_id, "ready")
        _set_status(documentation_id, "taskified")

        running = appdb.planning_set_documentation_status(
            str(folder), documentation_id, "in_progress"
        )
        assert running["status"] == "in_progress"
        stopped = appdb.planning_set_documentation_status(
            str(folder), documentation_id, "taskified"
        )
        assert stopped["status"] == "taskified"
        appdb.planning_set_documentation_status(
            str(folder), documentation_id, "in_progress"
        )
        finished = appdb.planning_set_documentation_status(
            str(folder), documentation_id, "done"
        )
        assert finished["status"] == "done"

    @pytest.mark.parametrize(
        ("current", "requested"),
        [
            ("draft", "in_progress"),
            ("ready", "in_progress"),
            ("taskified", "done"),
            ("taskified", "ready"),
            ("in_progress", "ready"),
            ("draft", "taskified"),
        ],
    )
    def test_a_move_outside_the_table_is_refused_and_leaves_the_row(
        self, folder: Path, current: str, requested: str
    ):
        documentation = appdb.planning_add_documentation(folder, "Moved")
        documentation_id = documentation["id"]
        _set_status(documentation_id, current)
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_set_documentation_status(
                str(folder), documentation_id, requested
            )
        sentence = str(caught.value)
        assert current in sentence and requested in sentence
        assert (
            appdb.planning_documentation(str(folder), documentation_id)["status"]
            == current
        )


# -- the tasks' runner moves ----------------------------------------------------


class TestTheRunnerTaskMoves:
    def test_the_three_runner_moves_land(self, folder: Path, lot):
        going = appdb.planning_set_task_state(str(folder), lot["first"], "on_going")
        assert going["state"] == "on_going"
        again = appdb.planning_set_task_state(str(folder), lot["first"], "ready")
        assert again["state"] == "ready"
        appdb.planning_set_task_state(str(folder), lot["first"], "on_going")
        failed = appdb.planning_set_task_state(str(folder), lot["first"], "failed")
        assert failed["state"] == "failed"

    @pytest.mark.parametrize(
        ("current", "requested"),
        [
            ("ready", "done"),
            ("ready", "failed"),
            ("on_going", "on_going"),
            ("failed", "on_going"),
            ("done", "ready"),
            ("on_going", "done"),
        ],
    )
    def test_a_move_outside_the_table_is_refused_and_leaves_the_row(
        self, folder: Path, lot, current: str, requested: str
    ):
        appdb._write("UPDATE tasks SET state = ? WHERE id = ?", (current, lot["first"]))
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_set_task_state(str(folder), lot["first"], requested)
        sentence = str(caught.value)
        assert current in sentence and requested in sentence
        assert appdb.planning_task(str(folder), lot["first"])["state"] == current

    def test_the_map_row_travels_with_its_run(self, folder: Path, lot):
        """The runner opens a lot by moving its map, and closes it the same way."""
        going = appdb.planning_set_task_state(str(folder), lot["picture"], "on_going")
        assert going["state"] == "on_going"
        closed = appdb.planning_set_task_state(str(folder), lot["picture"], "done")
        assert closed["state"] == "done"

    @pytest.mark.parametrize(
        ("current", "requested"),
        [
            ("ready", "done"),
            ("on_going", "ready"),
            ("done", "on_going"),
            ("done", "ready"),
        ],
    )
    def test_the_map_row_has_the_narrower_machine(
        self, folder: Path, lot, current: str, requested: str
    ):
        """A map row is never skipped, never released and never re-opened.

        The three pairs are each legal for a **step** row or each follow one
        another the run does not walk — which is what makes the map's own table
        the thing under test. ``failed`` is not asked for: the schema keeps it off
        a map row, so no accessor is reached with it.
        """
        appdb._write("UPDATE tasks SET state = ? WHERE id = ?", (current, lot["picture"]))
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_set_task_state(str(folder), lot["picture"], requested)
        sentence = str(caught.value)
        assert current in sentence and requested in sentence
        assert appdb.planning_task(str(folder), lot["picture"])["state"] == current


class TestTheStaleReset:
    def test_only_on_going_rows_of_that_lot_move(self, folder: Path, lot):
        appdb.planning_set_task_state(str(folder), lot["first"], "on_going")
        appdb.planning_set_task_state(str(folder), lot["second"], "on_going")
        appdb.planning_set_task_state(str(folder), lot["second"], "failed")
        other = appdb.planning_add_documentation(folder, "Other")
        _insert_task(other["id"], 0, "Map", picture=True)
        other_task = _insert_task(other["id"], 1, "Their first")
        appdb.planning_set_task_state(str(folder), other_task, "on_going")

        reset = appdb.planning_reset_stale_tasks(str(folder), lot["documentation"])
        states = {task["id"]: task["state"] for task in reset["tasks"]}
        assert states[lot["first"]] == "ready"
        assert states[lot["second"]] == "failed"
        # The map is never a step of the run, and another lot is another launch.
        assert appdb.planning_task(str(folder), lot["picture"])["state"] == "ready"
        assert appdb.planning_task(str(folder), other_task)["state"] == "on_going"


# -- the lot's rows and its remarks ---------------------------------------------


class TestTheLotDiscard:
    def test_deleting_the_tasks_leaves_the_documentation(
        self, folder: Path, lot, backup_dir: Path
    ):
        removed = appdb.planning_delete_tasks(str(folder), lot["documentation"])
        assert removed == 3
        found = appdb.planning_task_lot(str(folder), lot["documentation"])
        assert found["tasks"] == [] and found["bigPicture"] is None
        assert appdb._read("SELECT count(*) FROM documentations") == [(1,)]
        # A discard destroys rows, so it keeps a copy of the whole store first.
        assert list(backup_dir.glob("*.orig"))

    def test_a_lot_with_no_rows_deletes_nothing(self, folder: Path, backup_dir: Path):
        documentation = appdb.planning_add_documentation(folder, "Empty")
        assert appdb.planning_delete_tasks(str(folder), documentation["id"]) == 0
        # Nothing was destroyed, so nothing was copied.
        assert not backup_dir.exists()


class TestTheRemarks:
    def test_two_appends_leave_both_bullets(self, folder: Path, lot):
        appdb.planning_append_remark(
            str(folder), lot["first"], "Could not reach the API"
        )
        second = appdb.planning_append_remark(str(folder), lot["first"], "Retried once")
        lines = second["remarks"].splitlines()
        assert len(lines) == 2
        assert "Could not reach the API" in lines[0]
        assert "Retried once" in lines[1]

    def test_a_remark_over_the_cap_is_refused_and_writes_nothing(
        self, folder: Path, lot
    ):
        appdb.planning_append_remark(str(folder), lot["first"], "First")
        before = appdb.planning_task(str(folder), lot["first"])["remarks"]
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_append_remark(str(folder), lot["first"], "x" * (5 * 1024))
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.remarks_too_large"
        assert appdb.planning_task(str(folder), lot["first"])["remarks"] == before


# -- creating a documentation ---------------------------------------------------


class TestCreatingADocumentation:
    def test_a_new_documentation_is_a_draft(self, folder: Path):
        created = appdb.planning_add_documentation(folder, "Fresh", "# Body")
        workspace = appdb.planning_workspace(str(folder))
        assert workspace is not None
        assert created["status"] == "draft"
        assert created["content"] == "# Body"
        assert created["workspaceId"] == workspace["id"]

    def test_a_title_taken_in_one_workspace_is_refused(self, folder: Path):
        appdb.planning_add_documentation(folder, "Spec")
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_add_documentation(folder, "Spec")
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.title_taken"
        assert len(appdb.planning_documentations(str(folder))) == 1

    def test_the_same_title_in_another_workspace_is_not_a_duplicate(
        self, folder: Path, tmp_path: Path
    ):
        other = tmp_path / "other"
        other.mkdir()
        appdb.planning_add_documentation(folder, "Spec")
        appdb.planning_add_documentation(other, "Spec")
        assert len(appdb.planning_documentations(str(other))) == 1

    def test_the_constraint_refuses_a_duplicate_title_too(self, folder: Path):
        """The last line for two writers racing, under the worded refusal."""
        created = appdb.planning_add_documentation(folder, "Spec")
        with pytest.raises(appdb.AppStoreError):
            appdb._write(
                "INSERT INTO documentations (workspace_id, title, created_at,"
                " updated_at) VALUES (?, 'Spec', ?, ?)",
                (created["workspaceId"], NOW, NOW),
            )
        assert len(appdb.planning_documentations(str(folder))) == 1

    def test_a_blank_title_is_refused_and_writes_nothing(self, folder: Path):
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_add_documentation(folder, "   ")
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.title_empty"
        assert appdb._read("SELECT count(*) FROM workspaces") == [(0,)]

    def test_a_body_over_the_cap_is_refused_and_writes_nothing(self, folder: Path):
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_add_documentation(folder, "Big", "x" * (64 * 1024 + 1))
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.body_too_large"
        assert appdb._read("SELECT count(*) FROM documentations") == [(0,)]


# -- the captured thread --------------------------------------------------------


class TestTheConversationHistory:
    def test_a_whole_envelope_replaces_rather_than_merges(self, folder: Path, lot):
        first = json.dumps(
            {"format": "nojae-chat-session", "version": 4, "messages": []}
        )
        second = json.dumps(
            {
                "format": "nojae-chat-session",
                "version": 4,
                "messages": [{"role": "user", "content": "hi"}],
            }
        )
        appdb.planning_save_conversation_history(
            str(folder), lot["documentation"], first
        )
        assert _history(lot["documentation"]) == first
        appdb.planning_save_conversation_history(
            str(folder), lot["documentation"], second
        )
        assert _history(lot["documentation"]) == second

    def test_an_empty_envelope_clears_the_column(self, folder: Path, lot):
        appdb.planning_save_conversation_history(
            str(folder), lot["documentation"], "{}"
        )
        appdb.planning_save_conversation_history(str(folder), lot["documentation"], "")
        assert _history(lot["documentation"]) == ""

    def test_a_thread_over_the_cap_is_refused_and_writes_nothing(
        self, folder: Path, lot
    ):
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_save_conversation_history(
                str(folder), lot["documentation"], "x" * (1024 * 1024 + 1)
            )
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.history_too_large"
        assert _history(lot["documentation"]) == ""

    def test_the_flags_key_every_specification_of_the_folder(self, folder: Path):
        bare = appdb.planning_add_documentation(folder, "Bare")
        captured = appdb.planning_add_documentation(folder, "Captured")
        appdb.planning_save_conversation_history(
            str(folder),
            captured["id"],
            json.dumps({"format": "nojae-chat-session", "messages": []}),
        )
        assert appdb.planning_documentation_conversation_flags(str(folder)) == {
            bare["id"]: False,
            captured["id"]: True,
        }

    def test_the_flags_carry_no_thread_text(self, folder: Path, lot):
        appdb.planning_save_conversation_history(
            str(folder),
            lot["documentation"],
            json.dumps(
                {
                    "format": "nojae-chat-session",
                    "messages": [{"role": "user", "text": "a secret question"}],
                }
            ),
        )
        answer = appdb.planning_documentation_conversation_flags(str(folder))
        assert "nojae-chat-session" not in json.dumps(answer)
        assert "a secret question" not in json.dumps(answer)

    def test_a_folder_nobody_planned_in_holds_no_flags_and_creates_no_row(
        self, folder: Path
    ):
        assert appdb.planning_documentation_conversation_flags(str(folder)) == {}
        assert appdb._read("SELECT count(*) FROM workspaces") == [(0,)]

    def test_one_folders_flags_carry_no_other_folders_specification(
        self, folder: Path, tmp_path: Path
    ):
        other = tmp_path / "other"
        other.mkdir()
        mine = appdb.planning_add_documentation(folder, "Mine")
        theirs = appdb.planning_add_documentation(other, "Theirs")
        appdb.planning_save_conversation_history(
            str(other), theirs["id"], json.dumps({"messages": []})
        )
        assert appdb.planning_documentation_conversation_flags(str(folder)) == {
            mine["id"]: False
        }
        assert appdb.planning_documentation_conversation_flags(str(other)) == {
            theirs["id"]: True
        }

    def test_the_thread_read_answers_the_text_as_it_was_written(self, folder: Path, lot):
        envelope = json.dumps(
            {
                "format": "nojae-chat-session",
                "messages": [{"role": "user", "text": "hi"}],
            }
        )
        appdb.planning_save_conversation_history(
            str(folder), lot["documentation"], envelope
        )
        assert appdb.planning_documentation_conversation(
            str(folder), lot["documentation"]
        ) == envelope

    def test_a_never_locked_documentation_holds_no_thread(self, folder: Path, lot):
        assert appdb.planning_documentation_conversation(
            str(folder), lot["documentation"]
        ) == ""

    def test_a_thread_of_another_workspace_is_not_reachable(
        self, folder: Path, tmp_path: Path
    ):
        other = tmp_path / "other"
        other.mkdir()
        foreign = appdb.planning_add_documentation(other, "Theirs")
        with pytest.raises(appdb.AppStoreError) as caught:
            appdb.planning_documentation_conversation(str(folder), foreign["id"])
        assert caught.value.refusal is not None
        assert caught.value.refusal.key == "planning.documentation_unknown"
