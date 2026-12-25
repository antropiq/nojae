"""Behavioural contracts of the shared planning rules.

The tables are the contract, so they are written out rather than paraphrased:
each row states one move or one value the module must answer, and the neighbouring
row states the mistake it must not make.
"""

import os

import pytest

from mcp_connectors import planning_shared as ps

# (from, to, allowed) — every move of the documentation machine, and the
# neighbours it must refuse.
DOCUMENTATION_MOVES: list[tuple[str, str, bool]] = [
    ("draft", "ready", True),
    ("draft", "taskified", False),
    ("draft", "draft", False),
    ("ready", "draft", True),
    ("ready", "ready", True),  # the re-lock, the only self-move
    ("ready", "taskified", True),
    ("ready", "done", False),
    ("taskified", "ready", True),  # a lot discard
    ("taskified", "in_progress", True),
    ("taskified", "taskified", False),
    ("in_progress", "done", True),
    ("in_progress", "taskified", True),
    ("in_progress", "ready", False),
    ("done", "archived", True),
    ("done", "ready", False),
    ("draft", "archived", True),
    ("ready", "archived", True),
    ("taskified", "archived", True),
    ("in_progress", "archived", False),  # a running lot is not archivable
]

TASK_MOVES: list[tuple[str, str, bool]] = [
    ("ready", "on_going", True),
    ("ready", "done", False),
    ("ready", "failed", False),
    ("on_going", "done", True),
    ("on_going", "ready", True),
    ("on_going", "failed", True),
    ("on_going", "on_going", False),
    ("done", "ready", False),
    ("failed", "ready", True),
    ("failed", "on_going", False),
]


class TestVocabularies:
    def test_the_statuses_are_the_words_the_ddl_spells(self):
        ddl = ps.PLANNING_TABLE_STATEMENTS["documentations"]
        for status in ps.DOCUMENTATION_STATUSES:
            assert f"'{status}'" in ddl

    def test_the_task_states_are_the_words_the_ddl_spells(self):
        ddl = ps.PLANNING_TABLE_STATEMENTS["tasks"]
        for state in ps.TASK_STATES:
            assert f"'{state}'" in ddl

    def test_the_three_tables_and_the_two_indexes_are_one_sequence(self):
        assert len(ps.PLANNING_SCHEMA_STATEMENTS) == 5
        assert [
            name for name in ps.PLANNING_TABLE_STATEMENTS
        ] == ["workspaces", "documentations", "tasks"]
        for name, statement in ps.PLANNING_TABLE_STATEMENTS.items():
            assert statement in ps.PLANNING_SCHEMA_STATEMENTS
            assert f"CREATE TABLE {name} " in statement


class TestDocumentationMoves:
    @pytest.mark.parametrize(("current", "requested", "allowed"), DOCUMENTATION_MOVES)
    def test_the_table(self, current: str, requested: str, allowed: bool):
        # ``runner`` is asked for the two moves only the run may make.
        move = ps.documentation_move(
            current, requested, runner=requested in ps.RUNNER_ONLY_STATUSES
        )
        assert (move.reason is None) is allowed
        # A refusal always names both states, which is what the sentence is made of.
        assert (move.from_state, move.to_state) == (current, requested)

    def test_an_unknown_state_is_named_as_such(self):
        move = ps.documentation_move("draft", "published")
        assert move.reason == ps.REASON_UNKNOWN_STATE
        assert ps.documentation_move("nope", "ready").reason == ps.REASON_UNKNOWN_STATE

    def test_the_runner_only_moves_are_refused_from_every_state(self):
        for current in ps.DOCUMENTATION_STATUSES:
            for requested in ps.RUNNER_ONLY_STATUSES:
                move = ps.documentation_move(current, requested)
                assert move.reason == ps.REASON_RUNNER_ONLY
        # The run itself is the one caller they are open to.
        assert ps.documentation_move(
            "taskified", "in_progress", runner=True
        ).reason is None
        assert ps.documentation_move("in_progress", "done", runner=True).reason is None

    def test_ready_to_draft_needs_a_lot_free_document(self):
        assert ps.documentation_move("ready", "draft", has_tasks=True).reason == (
            ps.REASON_HAS_TASKS
        )
        assert ps.documentation_move("ready", "draft", has_tasks=False).reason is None

    def test_an_archived_document_goes_back_to_the_state_it_came_from(self):
        assert ps.unarchive_target("archived", "taskified").to_state == "taskified"
        assert ps.unarchive_target("archived", "taskified").reason is None
        assert ps.unarchive_target("archived", None).reason == (
            ps.REASON_PRIOR_STATE_REQUIRED
        )
        assert ps.unarchive_target("archived", "in_progress").reason is None
        assert ps.unarchive_target("draft", "draft").reason == ps.REASON_NOT_ALLOWED


class TestTaskMoves:
    @pytest.mark.parametrize(("current", "requested", "allowed"), TASK_MOVES)
    def test_the_table(self, current: str, requested: str, allowed: bool):
        move = ps.task_move(current, requested)
        assert (move.reason is None) is allowed
        assert (move.from_state, move.to_state) == (current, requested)

    def test_an_unknown_state_is_named_as_such(self):
        assert ps.task_move("ready", "not_started").reason == ps.REASON_UNKNOWN_STATE


class TestCaps:
    def test_the_values(self):
        assert ps.MAX_DOCUMENTATION_BYTES == 64 * 1024
        assert ps.MAX_TASK_BYTES == 32 * 1024
        assert ps.MAX_TASKS_PER_LOT == 100
        assert ps.MAX_TITLE_CHARS == 200
        assert ps.MAX_REMARKS_BYTES == 4 * 1024
        assert ps.MAX_CONVERSATION_HISTORY_BYTES == 1024 * 1024

    def test_the_session_envelope_declares_the_session_file_shape(self):
        assert ps.SESSION_FORMAT == "nojae-chat-session"
        assert ps.SESSION_VERSION == 4


class TestCanonicalisation:
    def test_three_spellings_of_one_folder_are_one_string(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path))
        folder = tmp_path / "proj"
        folder.mkdir()
        relative = os.path.relpath(folder, os.getcwd())
        spellings = [str(folder), f"{os.sep}{folder}", relative, f"  {folder}  "]
        answers = {ps.canonical_workspace_path(text) for text in spellings}
        assert answers == {os.path.realpath(folder)}

    def test_a_home_reference_expands(self, tmp_path, monkeypatch):
        monkeypatch.setenv("HOME", str(tmp_path))
        assert ps.canonical_workspace_path("~/proj") == str(tmp_path / "proj")


class TestValidators:
    def test_a_title_must_be_present_and_within_its_cap(self):
        assert ps.validate_title("A spec") is None
        assert ps.validate_title("   ") == ps.REASON_EMPTY_TITLE
        assert ps.validate_title(None) == ps.REASON_EMPTY_TITLE
        assert ps.validate_title("x" * ps.MAX_TITLE_CHARS) is None
        assert ps.validate_title("x" * (ps.MAX_TITLE_CHARS + 1)) == (
            ps.REASON_TITLE_TOO_LONG
        )

    def test_a_body_is_measured_in_bytes_against_its_own_cap(self):
        assert ps.validate_documentation_body("x" * ps.MAX_DOCUMENTATION_BYTES) is None
        assert ps.validate_documentation_body("x" * (ps.MAX_DOCUMENTATION_BYTES + 1)) == (
            ps.REASON_BODY_TOO_LARGE
        )
        assert ps.validate_task_body("x" * ps.MAX_TASK_BYTES) is None
        assert ps.validate_task_body("x" * (ps.MAX_TASK_BYTES + 1)) == (
            ps.REASON_BODY_TOO_LARGE
        )

    def test_a_remark_is_measured_in_bytes(self):
        assert ps.validate_remarks("x" * ps.MAX_REMARKS_BYTES) is None
        assert ps.validate_remarks("x" * (ps.MAX_REMARKS_BYTES + 1)) == (
            ps.REASON_REMARKS_TOO_LARGE
        )

    def test_a_position_is_a_non_negative_integer(self):
        assert ps.validate_position(0) is None
        assert ps.validate_position(7) is None
        assert ps.validate_position(-1) == ps.REASON_BAD_POSITION
        assert ps.validate_position("1") == ps.REASON_BAD_POSITION
        assert ps.validate_position(1.0) == ps.REASON_BAD_POSITION
        assert ps.validate_position(True) == ps.REASON_BAD_POSITION

    def test_a_captured_thread_is_measured_in_bytes(self):
        assert ps.validate_conversation_history("x" * ps.MAX_CONVERSATION_HISTORY_BYTES) is None
        assert ps.validate_conversation_history(
            "x" * (ps.MAX_CONVERSATION_HISTORY_BYTES + 1)
        ) == ps.REASON_HISTORY_TOO_LARGE


class TestLotShape:
    def lot(self, tasks: int, *, pictures: int = 1, picture_bytes: int = 10):
        rows = [
            ps.TaskRow(is_big_picture=True, content="x" * picture_bytes)
            for _ in range(pictures)
        ]
        rows += [ps.TaskRow(is_big_picture=False) for _ in range(tasks)]
        return rows

    def test_a_well_formed_lot_is_accepted(self):
        assert ps.validate_lot_shape(self.lot(tasks=3)) is None

    def test_a_map_with_no_task_beside_it_is_not_a_lot(self):
        """A lot is its map **and** its steps: the run would have nothing to run."""
        assert ps.validate_lot_shape(self.lot(tasks=0)) == ps.REASON_EMPTY_LOT

    def test_a_lot_needs_exactly_one_big_picture(self):
        assert ps.validate_lot_shape(self.lot(tasks=2, pictures=0)) == (
            ps.REASON_NO_BIG_PICTURE
        )
        assert ps.validate_lot_shape(self.lot(tasks=2, pictures=2)) == (
            ps.REASON_SEVERAL_BIG_PICTURES
        )

    def test_a_lot_holds_at_most_its_cap_of_tasks(self):
        assert ps.validate_lot_shape(self.lot(tasks=ps.MAX_TASKS_PER_LOT - 1)) is None
        assert ps.validate_lot_shape(self.lot(tasks=ps.MAX_TASKS_PER_LOT)) == (
            ps.REASON_LOT_TOO_LARGE
        )

    def test_an_over_cap_big_picture_cannot_taskify(self):
        assert ps.validate_lot_shape(
            self.lot(tasks=1, picture_bytes=ps.MAX_DOCUMENTATION_BYTES + 1)
        ) == ps.REASON_BIG_PICTURE_TOO_LARGE
