"""The background progress registry: one entry per workspace, its endings,
and the pool veto's answer for a workspace whose background lot runs."""

from pathlib import Path
from typing import Any

import pytest

from src.api import routes
from src.api.routes import state as routes_state
from src.core import background_progress as bg
from src.core import workspace as workspace_seam


@pytest.fixture
def registry():
    """A fresh registry per case, so nothing leaks between workspaces."""
    return bg._Registry()


def _root(workspace: Any) -> str:
    """The workspace as text: the seam's one canonical form."""
    return workspace_seam.canonical(str(workspace))


def _arm(registry: bg._Registry, workspace: Any, total: int = 8,
         documentation: int = 12) -> bool:
    return registry.arm(
        _root(workspace),
        lot="Checkout",
        agent="planner",
        task_total=total,
        documentation_id=documentation,
    )


class TestArming:
    def test_an_armed_lot_reads_its_progress_fields(self, registry, tmp_path: Path):
        assert _arm(registry, tmp_path) is True

        entry = registry.read(_root(tmp_path))

        assert entry is not None
        assert entry.lot == "Checkout"
        assert entry.documentationId == 12
        assert entry.agent == "planner"
        assert entry.taskTotal == 8
        assert entry.currentTask is None
        assert entry.currentTaskPosition is None
        assert entry.status is bg.LotStatus.RUNNING
        assert entry.as_dict()["status"] == "running"
        assert entry.as_dict()["documentationId"] == 12

    def test_a_workspace_with_no_lot_answers_nothing(self, registry, tmp_path: Path):
        assert registry.read(_root(tmp_path)) is None
        assert registry.is_running(_root(tmp_path)) is False

    def test_a_second_arm_on_a_workspace_that_holds_one_is_refused(
        self, registry, tmp_path: Path
    ):
        assert _arm(registry, tmp_path) is True

        assert registry.arm(
            _root(tmp_path), lot="Other", agent="coder", task_total=3,
            documentation_id=13,
        ) is False
        # The first entry is untouched.
        assert registry.read(_root(tmp_path)).lot == "Checkout"

    def test_one_workspace_holding_a_lot_says_nothing_about_another(
        self, registry, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        assert _arm(registry, tmp_path) is True

        assert registry.read(_root(other)) is None
        assert _arm(registry, other) is True

    def test_two_spellings_of_one_workspace_are_one_entry(
        self, registry, tmp_path: Path
    ):
        _arm(registry, tmp_path)

        # Same folder, different spelling: one workspace, one entry.
        assert registry.read(_root(tmp_path)) is not None


class TestTheRunMoves:
    def test_advance_moves_the_counter_and_the_current_task(
        self, registry, tmp_path: Path
    ):
        _arm(registry, tmp_path)

        registry.advance(_root(tmp_path), 2, "second task")

        entry = registry.read(_root(tmp_path))
        assert entry.currentTaskPosition == 2
        assert entry.currentTask == "second task"
        assert entry.status is bg.LotStatus.RUNNING
        assert entry.documentationId == 12

    def test_advance_on_a_workspace_holding_no_entry_does_nothing(
        self, registry, tmp_path: Path
    ):
        registry.advance(_root(tmp_path), 1, "task one")
        assert registry.read(_root(tmp_path)) is None


class TestEndings:
    @pytest.mark.parametrize(
        "ending",
        [bg.LotStatus.STOPPED, bg.LotStatus.FAILED,
         bg.LotStatus.ABORTED, bg.LotStatus.FINISHED],
    )
    def test_every_ending_records_its_status_and_frees_the_run(
        self, registry, tmp_path: Path, ending
    ):
        root = _root(tmp_path)
        _arm(registry, root)
        registry.advance(root, 3, "third task")

        assert registry.end(root, ending) is True

        # The run answers "nothing running here"; the ending is recorded, the
        # lot's progress itself no longer outlives the run.
        assert registry.read(root) is None
        assert registry.is_running(root) is False
        assert registry.final_status(root) is ending

    def test_a_second_ending_does_not_overwrite_the_first(
        self, registry, tmp_path: Path
    ):
        root = _root(tmp_path)
        _arm(registry, root)

        assert registry.end(root, bg.LotStatus.FINISHED) is True
        assert registry.end(root, bg.LotStatus.STOPPED) is False

        assert registry.final_status(root) is bg.LotStatus.FINISHED

    def test_an_ending_on_a_workspace_holding_no_entry_does_nothing(
        self, registry, tmp_path: Path
    ):
        assert registry.end(_root(tmp_path), bg.LotStatus.STOPPED) is False

    def test_a_ending_frees_the_workspace_so_it_may_run_a_new_lot(
        self, registry, tmp_path: Path
    ):
        """Every ending frees the workspace's slot, so a new lot may arm.

        The idle window is at its default here, so only the ending's release
        through the slot's verb can free the workspace.
        """
        root = _root(tmp_path)
        routes_state._claim_lot(root, routes_state.LotMode.BACKGROUND)
        _arm(registry, root)

        assert registry.end(root, bg.LotStatus.FINISHED) is True
        routes_state._release_lot(root, routes_state.LotMode.BACKGROUND)

        assert routes_state._lot_mode_of(root) is None
        assert registry.read(root) is None
        # A new background lot may arm on the workspace again.
        assert _arm(registry, root) is True
        assert registry.final_status(root) is None

    def test_a_new_lot_on_the_workspace_names_its_own_specification(
        self, registry, tmp_path: Path
    ):
        """The ended run's entry never outlives the run it belongs to."""
        root = _root(tmp_path)
        _arm(registry, root, documentation=12)
        registry.end(root, bg.LotStatus.FINISHED)

        assert _arm(registry, root, documentation=13) is True

        entry = registry.read(root)
        assert entry is not None
        assert entry.documentationId == 13


class TestThePoolVeto:
    def test_a_workspace_with_a_running_lot_answers_busy(
        self, tmp_path: Path, registry, monkeypatch: pytest.MonkeyPatch
    ):
        root = _root(tmp_path)
        monkeypatch.setattr(routes_state, "PROGRESS", registry)
        assert _arm(registry, root) is True

        assert routes.workspace_is_busy(root) is True

    @pytest.mark.parametrize(
        "ending",
        [bg.LotStatus.STOPPED, bg.LotStatus.FAILED,
         bg.LotStatus.ABORTED, bg.LotStatus.FINISHED],
    )
    def test_an_ended_lot_no_longer_answers_busy(
        self, tmp_path: Path, registry, monkeypatch: pytest.MonkeyPatch, ending
    ):
        root = _root(tmp_path)
        monkeypatch.setattr(routes_state, "PROGRESS", registry)
        _arm(registry, root)
        registry.end(root, ending)

        assert routes.workspace_is_busy(root) is False

    def test_a_lot_on_one_workspace_answers_nothing_about_another(
        self, tmp_path: Path, registry, monkeypatch: pytest.MonkeyPatch
    ):
        """The veto is per workspace, never process-wide."""
        root = _root(tmp_path)
        other = tmp_path / "project-b"
        other.mkdir()
        monkeypatch.setattr(routes_state, "PROGRESS", registry)
        _arm(registry, root)

        assert routes.workspace_is_busy(root) is True
        assert routes.workspace_is_busy(_root(other)) is False
