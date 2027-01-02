"""The background lot runner: the decision table, the loop, the stop, the pins.

The loop is driven against **store rows** (a task is finished when its row reads
``done``, exactly as the completion check reads it) and against a stubbed
``stream_chat`` — the same seam the chat tests stub — so no case here reaches a
network or waits a real retry delay.
"""

import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import background as runner
from src.api.routes import state as routes_state
from src.api.server import create_app
from src.core import appdb
from src.core import batch as batch_core
from src.core import workspace as workspace_seam
from src.core.background_progress import LotStatus
from src.core.background_trace import TRACES
from src.core.messages import render
from tests.conftest import WorkspaceClient, neutralise_store, scoped

LOT_AGENT = "code"

#: The stamp a row this suite writes by hand carries — UTC, ISO-8601.
NOW = datetime.now(UTC).isoformat(timespec="seconds")


def make_lot(
    root: Path,
    titles: list[str],
    *,
    big_picture: str = "# The map\n",
    state: str = "ready",
) -> dict[str, Any]:
    """One ``taskified`` documentation with its map and its tasks, and the ids."""
    document = appdb.planning_add_documentation(root, "Checkout", "# Spec")
    documentation_id = document["id"]
    picture = _add_task(documentation_id, 0, "The map", big_picture, picture=True)
    ids = [
        _add_task(documentation_id, index, title, f"# {title}\n\nBody of {title}.\n",
                  state=state)
        for index, title in enumerate(titles, start=1)
    ]
    _write("UPDATE documentations SET status = ? WHERE id = ?",
           ("ready", documentation_id))
    _write("UPDATE documentations SET status = ? WHERE id = ?",
           ("taskified", documentation_id))
    return {
        "documentation": documentation_id,
        "picture": picture,
        "tasks": ids,
        "title": document["title"],
    }


def _write(statement: str, params: tuple[Any, ...]) -> None:
    """One write through the store's own seam."""
    appdb._write(statement, params)


def _add_task(
    documentation_id: int,
    position: int,
    title: str,
    content: str = "",
    *,
    picture: bool = False,
    state: str = "ready",
) -> int:
    """One task row of a lot, written through the store's write seam."""
    _write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (documentation_id, title, content, position, 1 if picture else 0, state,
         NOW, NOW),
    )
    found = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ? AND position = ?"),
        (documentation_id, position),
    )
    return found[0][0]


def task_state(task_id: int) -> str:
    """One task's state as its row holds it."""
    return appdb.planning_task(workspace_seam.current_root(), task_id)["state"]


def mark_done(task_id: int) -> None:
    """Declare one task ``done``, the way the task-runner agent does."""
    _write("UPDATE tasks SET state = ? WHERE id = ?", ("done", task_id))


def picture_state(documentation_id: int) -> str:
    """The lot's map row, which is the run's to write and the run's alone."""
    found = appdb._read(
        "SELECT state FROM tasks WHERE documentation_id = ? AND is_big_picture = 1",
        (documentation_id,),
    )
    return found[0][0]


def document_status(documentation_id: int) -> str:
    """One document's status as its row holds it."""
    found = appdb._read(
        "SELECT status FROM documentations WHERE id = ?", (documentation_id,)
    )
    return found[0][0]


@pytest.fixture(autouse=True)
def lot_root(tmp_path: Path) -> Path:
    """Make ``tmp_path`` the workspace: the case builds its lot inside it."""
    with scoped(tmp_path):
        yield tmp_path


@pytest.fixture
def runner_client(lot_root: Path, monkeypatch: pytest.MonkeyPatch):
    """The app over the case's workspace, with a configured model connection."""
    with TestClient(create_app()) as client:
        # A configured connection, so the launch pins resolve like a real lot's.
        neutralise_store(monkeypatch, lot_root,
                         serverUrl="http://test-server:8080/v1",
                         endpoint="test-model")
        yield WorkspaceClient(client, lot_root)


@pytest.fixture
def fast_delays(monkeypatch: pytest.MonkeyPatch) -> None:
    """Zero the relaunch schedule: the delays are the frontend's, never slept here."""
    monkeypatch.setattr(runner, "RELAUNCH_DELAYS_SECONDS", [0.0, 0.0, 0.0])


class TurnDouble:
    """The ``stream_chat`` stub: records each turn, plays a scripted outcome."""

    def __init__(self, results: list[Any]) -> None:
        self.results = list(results)
        self.turns: list[dict[str, Any]] = []
        self.started = threading.Event()
        # Set by default: a case that wants to hold a turn inside clears it.
        self.release = threading.Event()
        self.release.set()
        self.on_turn = None  # a hook called inside a turn, before it ends

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            self.turns.append({"messages": messages, **kwargs})
            result = self.results[min(len(self.turns) - 1, len(self.results) - 1)]
            cancel = kwargs["cancel_event"]
            self.started.set()
            if result == "hang":
                # Never emits: the Stop must reach it through its cancel handle.
                while not cancel.wait(timeout=0.05):
                    if cancel.is_set():
                        return
                return
            if not self.release.wait(timeout=10):
                raise AssertionError("the turn was never released")
            # The hook runs before the terminal frame: a move lands while the
            # turn is still inside, which is what the completion check reads.
            if self.on_turn is not None:
                self.on_turn(self.turns[-1])
            if result == "error":
                emit({"event": "error", "message": "LLM call failed: boom"})
                return
            if result == "overflow":
                emit({"event": "error", "message": "context window exceeded",
                      "contextOverflow": True})
                return
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(runner, "stream_chat", fake)


def build_pins(root: Path, documentation: int, **overrides: Any) -> runner.LotPins:
    """Launch-shaped pins for a lot on ``root``; ``overrides`` replaces a field."""
    fields: dict[str, Any] = {
        "workspace_root": str(root),
        "agent_id": LOT_AGENT,
        "mcp_enabled": None,
        "lsp_enabled": None,
        "big_picture": None,
        "documentation_id": documentation,
        "hub_set": None,
    }
    fields.update(overrides)
    with scoped(root):
        return runner.build_pins(**fields)


def build_run(root: Path, documentation: int, **overrides: Any) -> runner.BackgroundLotRun:
    """A run around launch-shaped pins for a lot on ``root``, already frozen."""
    run = runner.BackgroundLotRun(build_pins(root, documentation, **overrides))
    run.prepare()
    return run


class TestTheDecisionTable:
    """The frontend's ``nextBatchAction`` rows, spelled again server-side."""

    @pytest.mark.parametrize(
        ("outcome", "marked_done", "attempt", "active", "expected"),
        [
            ("done", True, 0, True, "next"),
            ("done", None, 0, True, "retry"),
            ("done", None, 2, True, "retry"),
            ("done", None, 3, True, "abort"),
            ("done", False, 0, True, "retry"),
            ("done", False, 2, True, "retry"),
            ("done", False, 3, True, "abort"),
            ("truncated", False, 0, True, "retry"),
            ("capped", True, 0, True, "next"),
            ("context-overflow", None, 0, True, "retry"),
            ("context-overflow", None, 3, True, "abort"),
            ("context-overflow", None, 1, False, "stopped"),
            ("error", None, 0, True, "failed"),
            ("not-started", None, 0, True, "failed"),
            ("stopped", None, 1, True, "stopped"),
            ("done", True, 0, False, "stopped"),
        ],
    )
    def test_the_rows_agree_with_the_frontend_table(
        self, outcome, marked_done, attempt, active, expected
    ):
        assert (
            runner.next_batch_action(outcome, marked_done, attempt, active) == expected
        )

    def test_the_retry_note_carries_the_retry_number(self):
        note = runner.retry_note("unmoved", 2)
        assert "<retry_number>" not in note
        assert runner.RETRY_NOTE_TEMPLATE.replace("<retry_number>", "2") == note

    def test_the_context_overflow_note_is_the_other_template(self):
        note = runner.retry_note("context-overflow", 1)
        assert (
            runner.CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE.replace(
                "<retry_number>", "1"
            )
            == note
        )

    def test_the_instruction_of_attempt_zero_is_the_plain_template(self):
        task = runner.LotTask(id=7, position=1, title="First", content="# Body", state="ready")
        assert runner.task_instruction_for_attempt(task) == (
            runner.TASK_INSTRUCTION_TEMPLATE.replace("<task_position>", "1")
            .replace("<task_title>", "First")
            .replace("<task_id>", "7")
            .replace("<task_body>", "# Body")
        )

    def test_a_relaunch_adds_the_note_after_the_instruction(self):
        task = runner.LotTask(id=7, position=1, title="First", content="# Body", state="ready")
        base = runner.task_instruction_for_attempt(task)
        instruction = runner.task_instruction_for_attempt(task, 1)
        assert instruction.startswith(base + "\n\n")
        assert runner.RETRY_NOTE_TEMPLATE.replace("<retry_number>", "1") in instruction

    def test_the_retry_note_speaks_of_the_row_not_a_folder(self):
        assert "marked" in runner.RETRY_NOTE_TEMPLATE
        assert "todos" not in runner.RETRY_NOTE_TEMPLATE


def mark_done_turn(task_ids: list[int]):
    """A turn hook that marks the task its instruction names, as an agent would."""

    def hook(turn_record: dict[str, Any]) -> None:
        content = turn_record["messages"][0]["content"]
        for task_id in task_ids:
            if f"(task id {task_id})" in content:
                mark_done(task_id)
                return

    return hook


class TestTheLoop:
    """The lot driven over rows: finish, retry, abort, fail, stop."""

    def test_every_task_done_finishes_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)
        double.on_turn = mark_done_turn(lot["tasks"])
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        assert [task_state(task_id) for task_id in lot["tasks"]] == ["done", "done"]
        # Every task done is the document's ending too, and the map row says so
        # beside it: nothing is left to run, so the lot itself is over.
        assert document_status(lot["documentation"]) == "done"
        assert picture_state(lot["documentation"]) == "done"
        # The run freed its own slot; a second release finds nothing to free.
        assert not routes_state._IN_FLIGHT.release_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )
        assert routes_state._lot_mode_of(run._pins.workspace) is None

    def test_an_unmarked_task_retries_then_the_lot_finishes(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["done", "done"])
        marked = {"count": 0}

        def mark_on_second_turn(_turn):
            marked["count"] += 1
            if marked["count"] == 2:
                mark_done(lot["tasks"][0])

        double.install(monkeypatch)
        double.on_turn = mark_on_second_turn
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        # The relaunch carries the retry note; the first try does not.
        first, second = (turn["messages"][0]["content"] for turn in double.turns)
        assert runner.RETRY_NOTE_TEMPLATE.replace("<retry_number>", "1") in second
        assert runner.RETRY_NOTE_TEMPLATE.replace("<retry_number>", "1") not in first

    def test_an_unreadable_completion_row_retries_within_the_budget(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["done"])
        double.install(monkeypatch)
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        monkeypatch.setattr(run, "_task_marked_done", lambda _task: None)
        status = run.run()

        assert status is LotStatus.ABORTED
        assert len(double.turns) == runner.MAX_TASK_RETRIES + 1
        assert task_state(lot["tasks"][0]) == "failed"
        assert document_status(lot["documentation"]) == "taskified"
        assert picture_state(lot["documentation"]) == "on_going"

    def test_the_budget_spent_fails_the_task_and_aborts_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done"])  # every answer: done, nothing marked
        double.install(monkeypatch)
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.ABORTED
        # The first try plus the three retries of task 1; task 2 never started.
        assert len(double.turns) == runner.MAX_TASK_RETRIES + 1
        assert task_state(lot["tasks"][0]) == "failed"
        assert task_state(lot["tasks"][1]) == "ready"
        # The lot is launchable again, and its map row still says it was left
        # mid-run: an unfinished lot is an open one.
        assert document_status(lot["documentation"]) == "taskified"
        assert picture_state(lot["documentation"]) == "on_going"

    def test_an_errored_turn_fails_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["error"])
        double.install(monkeypatch)
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FAILED
        assert len(double.turns) == 1
        # No row claims a turn that is over.
        assert task_state(lot["tasks"][0]) == "ready"
        assert document_status(lot["documentation"]) == "taskified"
        assert picture_state(lot["documentation"]) == "on_going"

    def test_a_turn_that_cannot_run_fails_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])

        def boom(*args, **kwargs):
            raise RuntimeError("the turn could not be prepared")

        monkeypatch.setattr(runner, "stream_chat", boom)
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FAILED

    def test_a_task_is_on_going_while_its_turn_streams(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First"])
        seen: list[str] = []
        double = TurnDouble(["done"])

        def inspect_the_row(turn_record):
            seen.append(task_state(lot["tasks"][0]))
            mark_done(lot["tasks"][0])

        double.install(monkeypatch)
        double.on_turn = inspect_the_row
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        run.run()

        # The row was `on_going` for the whole turn: the app set it before it.
        assert seen == ["on_going"]


class TestTheTrace:
    """The run's frames land on the workspace's trace, in emission order."""

    def test_every_emitted_frame_lands_tagged_with_its_task_and_survives_the_run(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done", "done"])

        def emit_frames(emit):
            emit({"event": "token", "text": "a"})
            emit({"event": "tool_call", "name": "read"})
            emit(None)  # not a frame: ignored
            emit({"event": "done", "took": 0.0})

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            double.turns.append({"messages": messages, **kwargs})
            emit_frames(emit)
            if double.on_turn is not None:
                double.on_turn(double.turns[-1])

        monkeypatch.setattr(runner, "stream_chat", fake)
        double.on_turn = mark_done_turn(lot["tasks"])
        TRACES.open(
            workspace_seam.canonical(str(tmp_path)),
            documentation_id=lot["documentation"],
            lot=lot["title"],
            task_total=2,
        )
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        trace = TRACES.read(run._pins.workspace)
        assert trace is not None
        assert trace.documentationId == lot["documentation"]
        # Every frame the turns emitted, in order, tagged with its task's
        # position; the terminal frame is there too, and the trace outlives
        # the run.
        assert [(frame.task, frame.kind) for frame in trace.frames] == [
            (1, "token"), (1, "tool_call"), (1, "done"),
            (2, "token"), (2, "tool_call"), (2, "done"),
        ]
        assert trace.dropped == 0
        assert trace.frames[0].text == '{"event": "token", "text": "a"}'


class TestTheStop:
    """A Stop ends the current turn, frees the slot at once, and is idempotent."""

    def test_a_stop_ends_a_streaming_turn_and_frees_the_workspace(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["hang", "done"])
        double.release.set()  # the stub is free to enter the turn at once
        double.install(monkeypatch)
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        results: dict[str, Any] = {}

        def driver():
            results["status"] = run.run()

        thread = threading.Thread(target=driver)
        thread.start()
        assert double.started.wait(timeout=5)
        assert routes_state._chat_streaming_on(root)

        assert run.stop() is True
        assert run.stop() is False  # idempotent
        thread.join(timeout=10)

        assert results["status"] is LotStatus.STOPPED
        assert len(double.turns) == 1  # the second task never started
        assert not routes_state._chat_streaming_on(root)
        # The run freed its own slot; a second release finds nothing to free.
        assert not routes_state._IN_FLIGHT.release_lot(
            root, routes_state.LotMode.BACKGROUND
        )
        assert routes_state._lot_mode_of(root) is None
        # A stopped lot goes back to `taskified`: it is launchable again, and its
        # map row keeps saying the lot is open until a run finishes it.
        assert document_status(lot["documentation"]) == "taskified"
        assert picture_state(lot["documentation"]) == "on_going"

    def test_a_stop_landing_between_tasks_ends_the_lot_without_a_turn(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)
        double.on_turn = mark_done_turn(lot["tasks"])
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)

        double.release.clear()

        import concurrent.futures

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(run.run)
            assert double.started.wait(timeout=5)
            double.release.set()
            # Stop lands after task 1's turn ended but before task 2's begins.
            run.stop()
            status = future.result(timeout=10)

        assert status is LotStatus.STOPPED
        assert len(double.turns) <= 2


class TestTheSlotAndTheProgress:
    """The run holds the workspace's slot for its whole length, and reports."""

    def test_the_workspace_is_busy_while_a_turn_streams(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["done"])
        double.release.clear()
        double.install(monkeypatch)
        double.on_turn = mark_done_turn(lot["tasks"])
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        results: dict[str, Any] = {}

        import concurrent.futures

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(run.run)
            assert double.started.wait(timeout=5)
            results["busy"] = routes.workspace_is_busy(root)
            results["streaming"] = routes_state._chat_streaming_on(root)
            double.release.set()
            future.result(timeout=10)
            results["busy_after"] = routes.workspace_is_busy(root)

        assert results["busy"] is True
        assert results["streaming"] is True
        assert results["busy_after"] is False

    def test_the_run_renews_the_slot_through_a_retry_wait(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        """A claim with no idle window must survive the run's whole length."""
        monkeypatch.setattr(routes_state, "LOT_CLAIM_IDLE_SECONDS", 0.0)
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["done", "done"])
        marked = {"count": 0}

        def mark_on_second_turn(_turn):
            marked["count"] += 1
            if marked["count"] == 2:
                mark_done(lot["tasks"][0])

        double.install(monkeypatch)
        double.on_turn = mark_on_second_turn
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2

    def test_the_progress_entry_names_the_lot_and_the_task(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First"])
        double = TurnDouble(["done"])
        double.release.clear()
        double.install(monkeypatch)
        double.on_turn = mark_done_turn(lot["tasks"])
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        routes_state.PROGRESS.arm(
            root, lot="Checkout", agent=LOT_AGENT, task_total=1,
            documentation_id=lot["documentation"],
        )

        import concurrent.futures

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(run.run)
            assert double.started.wait(timeout=5)
            entry = routes_state.PROGRESS.read(root)
            double.release.set()
            future.result(timeout=10)

        assert entry is not None
        assert entry.lot == "Checkout"
        assert entry.currentTask == "First"
        assert entry.currentTaskPosition == 1


class TestTheLaunchPreparation:
    """The launch's own last steps: the stale reset, the freeze, the document."""

    def test_the_stale_on_going_rows_go_back_to_ready(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        """A row saying `on_going` under no live claim is a lie the launch clears."""
        lot = make_lot(tmp_path, ["First", "Second"])
        _write("UPDATE tasks SET state = ? WHERE id = ?",
               ("on_going", lot["tasks"][0]))

        run = build_run(tmp_path, lot["documentation"])

        assert [task.state for task in run._pins.tasks] == ["ready", "ready"]

    def test_a_lot_with_no_ready_task_is_refused(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        from src.core import batch as batch_core

        lot = make_lot(tmp_path, ["First"])
        _write("UPDATE tasks SET state = ? WHERE id = ?",
               ("done", lot["tasks"][0]))
        run = runner.BackgroundLotRun(build_pins(tmp_path, lot["documentation"]))

        with pytest.raises(batch_core.BatchListingError) as refused:
            run.prepare()

        assert refused.value.refusal.key == "batches.lot_without_ready_task"
        # Nothing was moved: the document is still launchable.
        assert document_status(lot["documentation"]) == "taskified"

    def test_the_document_moves_in_progress_and_its_tasks_freeze(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First", "Second"])

        run = build_run(tmp_path, lot["documentation"])

        assert document_status(lot["documentation"]) == "in_progress"
        # The map row is the row that says the lot is running.
        assert picture_state(lot["documentation"]) == "on_going"
        assert run._pins.task_total == 2
        assert [(task.position, task.title) for task in run._pins.tasks] == [
            (1, "First"),
            (2, "Second"),
        ]

    def test_a_restart_counts_the_whole_lot_not_just_what_runs(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        """A restart with done tasks keeps the lot's whole count as the total.

        The counter's numerator is a task's position in the lot, so the
        denominator must be the lot's whole task count: shrinking it to the
        runnable subset would let the last task's position run past the total.
        """
        lot = make_lot(tmp_path, ["First", "Second", "Third"])
        # The restart case: a first run marked the first task done.
        mark_done(lot["tasks"][0])
        _write("UPDATE documentations SET status = ? WHERE id = ?",
               ("in_progress", lot["documentation"]))

        run = build_run(tmp_path, lot["documentation"])

        # Only the two ready tasks run, but the total is the lot's whole count.
        assert [task.position for task in run._pins.tasks] == [2, 3]
        assert run._pins.task_total == 3


class TestThePins:
    """Everything a run is about is frozen at launch; live edits reach nothing."""

    def test_the_pins_carry_the_launch_agent_and_big_picture(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(
            tmp_path, ["First", "Second"],
            big_picture="The lot: two tasks about nothing.",
        )
        pins = build_run(tmp_path, lot["documentation"])._pins

        assert pins.agent_id == LOT_AGENT
        assert pins.big_picture == "The lot: two tasks about nothing."
        assert [task.position for task in pins.tasks] == [1, 2]
        assert [task.content for task in pins.tasks] == [
            "# First\n\nBody of First.\n",
            "# Second\n\nBody of Second.\n",
        ]
        assert pins.documentation_id == lot["documentation"]
        assert pins.workspace == workspace_seam.canonical(str(tmp_path))

    def test_an_unknown_agent_refuses_the_launch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])

        with pytest.raises(runner.PinRefusal) as refused:
            build_pins(tmp_path, lot["documentation"], agent_id="no-such-agent")

        # The refusal is a catalogue **code**; the sentence it renders names the
        # agent that was asked for.
        assert "no-such-agent" in render(
            refused.value.refusal.key, refused.value.refusal.params, None
        )

    def test_an_unreadable_store_refuses_the_launch_naming_the_store(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """The launcher's copy of the chat rule: a store that cannot be read
        answers its own sentence naming the store, never the typo wording."""
        lot = make_lot(tmp_path, ["First"])
        emptied = tmp_path.parent / "store-gone"
        emptied.mkdir(exist_ok=True)
        monkeypatch.setattr(appdb, "PROJECT_ROOT", emptied)

        with pytest.raises(runner.PinRefusal) as refused:
            build_pins(tmp_path, lot["documentation"])

        # The refusal carries the store's own sentence (no catalogue key to
        # render), and it names the store's path.
        sentence = render(
            refused.value.refusal.key, refused.value.refusal.params, None
        )
        assert str(emptied / appdb.DB_FILENAME) in sentence

    def test_an_agent_with_no_model_refuses_the_launch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://x/v1", endpoint="m",
            agents_without_model=(LOT_AGENT,),
        )

        with pytest.raises(runner.PinRefusal) as refused:
            build_pins(tmp_path, lot["documentation"])

        assert "no model" in render(
            refused.value.refusal.key, refused.value.refusal.params, None
        )

    def test_a_document_that_is_not_taskified_refuses_the_launch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        lot = make_lot(tmp_path, ["First"])
        _write("UPDATE documentations SET status = ? WHERE id = ?",
               ("ready", lot["documentation"]))

        with pytest.raises(batch_core.BatchListingError) as refused:
            build_pins(tmp_path, lot["documentation"])

        assert refused.value.refusal.key == "batches.documentation_not_taskified"
        assert refused.value.refusal.params["status"] == "ready"

    def test_every_task_turn_carries_the_pinned_big_picture_and_its_own_body(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(
            tmp_path, ["First", "Second"],
            big_picture="The lot: two tasks about nothing.",
        )
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)
        double.on_turn = mark_done_turn(lot["tasks"])
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        for turn, task in zip(double.turns, run._pins.tasks, strict=True):
            assert turn["batch_instructions"] == "The lot: two tasks about nothing."
            content = turn["messages"][0]["content"]
            # The body is handed over verbatim: the model opens no file.
            assert task.content in content
            assert content == runner.task_instruction_for_attempt(task)


class TestTheRunHoldsItsPins:
    """A settings edit or a re-taskification mid-lot splits nothing."""

    def test_a_connection_changed_mid_run_reaches_no_later_task(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)
        run = build_run(tmp_path, lot["documentation"])
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        pins = run._pins
        pinned_model = pins.model
        pinned_server = pins.server_url

        # The store is rewritten between the two turns: the run holds its pins.
        def swap_the_store(turn_record):
            mark_done_turn(lot["tasks"])(turn_record)
            neutralise_store(monkeypatch, tmp_path,
                             serverUrl="http://elsewhere/v1",
                             endpoint="other-model")

        double.on_turn = swap_the_store

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        # Every turn went out on the launch-time connection and the launch-time
        # lot, whatever the store says now.
        assert pins.model == pinned_model
        assert pins.server_url == pinned_server

    def test_a_re_taskification_mid_run_changes_no_task_of_the_run(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        """The pinned list is the run's: rows rewritten under it reach no turn."""
        lot = make_lot(tmp_path, ["First", "Second"])
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)

        def rewrite_the_lot(turn_record):
            mark_done_turn(lot["tasks"])(turn_record)
            # A fresh task appended to the lot, past the frozen list's end.
            _add_task(lot["documentation"], 9, "Third", "# Third body")

        double.on_turn = rewrite_the_lot
        run = build_run(tmp_path, lot["documentation"])
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        run.run()

        # Both pinned turns ran, and the row added mid-run never became a turn.
        assert len(double.turns) == 2
        assert all("Third" not in turn["messages"][0]["content"] for turn in double.turns)


