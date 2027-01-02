"""The background trace registry: one bounded frame trace per workspace."""

from pathlib import Path
from typing import Any

import pytest

from src.core import background_trace as bt
from src.core import workspace as workspace_seam


@pytest.fixture
def registry():
    """A fresh registry per case, so nothing leaks between workspaces."""
    return bt._Registry()


def _root(workspace: Any) -> str:
    """The workspace as text: the seam's one canonical form."""
    return workspace_seam.canonical(str(workspace))


def _open(registry: bt._Registry, workspace: Any, *, documentation: int = 12,
          lot: str = "Checkout", total: int = 8) -> None:
    registry.open(
        _root(workspace),
        documentation_id=documentation,
        lot=lot,
        task_total=total,
    )


def _frame(task: int | None = 1, kind: str = "token", text: str = "{}") -> bt.TraceFrame:
    return bt.TraceFrame(task=task, kind=kind, text=text)


class TestOneTracePerWorkspace:
    def test_an_opened_trace_names_its_lot_and_specification(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path, documentation=12, lot="Checkout", total=8)

        trace = registry.read(_root(tmp_path))

        assert trace is not None
        assert trace.workspace == _root(tmp_path)
        assert trace.documentationId == 12
        assert trace.lot == "Checkout"
        assert trace.taskTotal == 8
        assert trace.frames == ()
        assert trace.dropped == 0

    def test_a_workspace_with_no_trace_answers_nothing(self, registry, tmp_path: Path):
        assert registry.read(_root(tmp_path)) is None

    def test_a_second_lot_replaces_the_workspace_s_first_trace(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path, documentation=12, lot="Checkout")
        registry.append(_root(tmp_path), _frame())

        _open(registry, tmp_path, documentation=13, lot="Other", total=3)

        trace = registry.read(_root(tmp_path))
        assert trace is not None
        assert trace.documentationId == 13
        assert trace.lot == "Other"
        assert trace.frames == ()
        assert trace.dropped == 0

    def test_one_workspace_s_trace_says_nothing_about_another(
        self, registry, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        _open(registry, tmp_path)

        assert registry.read(_root(other)) is None

    def test_two_spellings_of_one_workspace_are_one_trace(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)

        registry.append(_root(tmp_path), _frame())

        assert registry.read(_root(tmp_path)) is not None
        assert len(registry.read(_root(tmp_path)).frames) == 1


class TestTheFrames:
    def test_the_frames_come_back_in_the_order_they_were_appended(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        root = _root(tmp_path)

        for index in range(3):
            registry.append(root, _frame(kind=f"kind-{index}"))

        trace = registry.read(root)
        assert [frame.kind for frame in trace.frames] == ["kind-0", "kind-1", "kind-2"]

    def test_a_none_task_position_is_kept_as_none(self, registry, tmp_path: Path):
        _open(registry, tmp_path)

        registry.append(_root(tmp_path), _frame(task=None))

        trace = registry.read(_root(tmp_path))
        assert trace.frames[0].task is None

    def test_the_text_is_the_frame_s_own_json_text_unaltered(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        text = '{"event": "token", "text": "héllo"}'

        registry.append(_root(tmp_path), bt.TraceFrame(task=2, kind="token", text=text))

        assert registry.read(_root(tmp_path)).frames[0].text == text

    def test_an_append_on_a_workspace_holding_no_trace_does_nothing(
        self, registry, tmp_path: Path
    ):
        registry.append(_root(tmp_path), _frame())

        assert registry.read(_root(tmp_path)) is None


class TestTheBound:
    def test_pushing_past_the_cap_keeps_the_recent_frames_and_counts_the_dropped(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        root = _root(tmp_path)
        # A frame whose text is one byte short of the cap: two of them never fit.
        payload = "x" * (bt.MAX_TRACE_BYTES - 1)

        registry.append(root, _frame(text=payload))
        registry.append(root, _frame(text=payload))
        registry.append(root, _frame(text=payload))

        trace = registry.read(root)
        assert trace.dropped == 2
        assert len(trace.frames) == 1
        assert trace.frames[0].text == payload
        assert sum(len(f.text.encode("utf-8")) for f in trace.frames) <= bt.MAX_TRACE_BYTES

    def test_a_single_frame_over_the_cap_is_kept_whole_and_alone(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        root = _root(tmp_path)
        big = "y" * (bt.MAX_TRACE_BYTES + 10)

        registry.append(root, _frame(text="small"))
        registry.append(root, _frame(text=big))

        trace = registry.read(root)
        assert trace.frames == (_frame(text=big),)
        assert trace.dropped == 1

    def test_the_next_append_drops_the_over_cap_frame_whole(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        root = _root(tmp_path)
        big = "y" * (bt.MAX_TRACE_BYTES + 10)

        registry.append(root, _frame(text=big))
        registry.append(root, _frame(text="small"))

        trace = registry.read(root)
        assert trace.frames == (_frame(text="small"),)
        assert trace.dropped == 1

    def test_a_frame_exactly_at_the_cap_is_kept_whole_alone(
        self, registry, tmp_path: Path
    ):
        _open(registry, tmp_path)
        root = _root(tmp_path)
        at_cap = "z" * bt.MAX_TRACE_BYTES

        registry.append(root, _frame(text=at_cap))
        registry.append(root, _frame(text="small"))

        trace = registry.read(root)
        assert trace.dropped == 1
        assert trace.frames == (_frame(text="small"),)
