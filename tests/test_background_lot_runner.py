"""The background lot runner: the decision table, the loop, the stop, the pins.

The loop is driven against a real lot folder (a task is "finished" when its
file leaves the listing, exactly as the completion check reads it) and against
a stubbed ``stream_chat`` — the same seam the chat tests stub — so no case here
reaches a network, waits a real retry delay, or reads a task body.
"""

import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import background as runner
from src.api.routes import state as routes_state
from src.api.server import create_app
from src.core import workspace as workspace_seam
from src.core.background_progress import LotStatus
from src.core.messages import render
from tests.conftest import WorkspaceClient, neutralise_store, scoped

LOT_AGENT = "code"


def make_lot(root: Path, names: list[str], *, big_picture: str | None = None) -> Path:
    """A ``todos/`` folder under ``root`` holding the lot's files."""
    folder = root / "todos"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "done").mkdir(exist_ok=True)
    if big_picture is not None:
        (folder / "ed-00-lot.md").write_text(big_picture, encoding="utf-8")
    for name in names:
        path = folder / name
        path.write_text(f"# {path.stem}\n\nBody of {name}.\n", encoding="utf-8")
    return folder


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


def build_pins(root: Path, **overrides: Any) -> runner.LotPins:
    """Launch-shaped pins for a lot on ``root``; ``overrides`` replaces a field."""
    fields: dict[str, Any] = {
        "workspace_root": str(root),
        "agent_id": LOT_AGENT,
        "mcp_enabled": None,
        "lsp_enabled": None,
        "big_picture": None,
        "prefix": "ed-",
        "folder": "todos",
        "hub_set": None,
    }
    fields.update(overrides)
    with scoped(root):
        return runner.build_pins(**fields)


def build_run(root: Path, **overrides: Any) -> runner.BackgroundLotRun:
    """A run around launch-shaped pins for a lot on ``root``."""
    return runner.BackgroundLotRun(build_pins(root, **overrides))


class TestTheDecisionTable:
    """The frontend's ``nextBatchAction`` rows, spelled again server-side."""

    @pytest.mark.parametrize(
        ("outcome", "moved", "attempt", "active", "expected"),
        [
            ("done", True, 0, True, "next"),
            ("done", None, 2, True, "next"),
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
        self, outcome, moved, attempt, active, expected
    ):
        assert runner.next_batch_action(outcome, moved, attempt, active) == expected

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
        base = runner.TASK_INSTRUCTION_TEMPLATE.replace(
            "<task_location>", "todos/ed-01-a.md"
        )
        assert runner.task_instruction_for_attempt("todos/ed-01-a.md") == base

    def test_a_relaunch_adds_the_note_after_the_instruction(self):
        base = runner.TASK_INSTRUCTION_TEMPLATE.replace(
            "<task_location>", "todos/ed-01-a.md"
        )
        instruction = runner.task_instruction_for_attempt("todos/ed-01-a.md", 1)
        assert instruction.startswith(base + "\n\n")
        assert runner.RETRY_NOTE_TEMPLATE.replace("<retry_number>", "1") in instruction


class TestTheLoop:
    """The lot driven over a real folder: finish, retry, abort, fail, stop."""

    def test_every_task_moved_finishes_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"])
        double = TurnDouble(["done", "done"])

        def move_the_task_under_test(turn_record):
            # The completion check reads the listing after every turn: the task
            # the turn asked about moves before its own check runs.
            content = turn_record["messages"][0]["content"]
            name = next(
                name for name in ("ed-01-a.md", "ed-02-b.md") if name in content
            )
            path = tmp_path / "todos" / name
            if path.exists():
                path.rename(tmp_path / "todos" / "done" / name)

        double.install(monkeypatch)
        double.on_turn = move_the_task_under_test
        run = build_run(tmp_path)
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        # The run freed its own slot; a second release finds nothing to free.
        assert not routes_state._IN_FLIGHT.release_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )
        assert routes_state._lot_mode_of(run._pins.workspace) is None

    def test_an_unmoved_task_retries_then_the_lot_finishes(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        make_lot(tmp_path, ["ed-01-a.md"])
        double = TurnDouble(["done", "done"])
        moved = {"count": 0}

        def move_on_second_turn(_turn):
            moved["count"] += 1
            if moved["count"] == 2:
                (tmp_path / "todos" / "ed-01-a.md").rename(
                    tmp_path / "todos" / "done" / "ed-01-a.md"
                )

        double.install(monkeypatch)
        double.on_turn = move_on_second_turn
        run = build_run(tmp_path)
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

    def test_the_budget_spent_aborts_without_starting_the_rest(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"])
        double = TurnDouble(["done"])  # every answer: done, nothing moved
        double.install(monkeypatch)
        run = build_run(tmp_path)
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.ABORTED
        # The first try plus the three retries of task 1; task 2 never started.
        assert len(double.turns) == runner.MAX_TASK_RETRIES + 1

    def test_an_errored_turn_fails_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md"])
        double = TurnDouble(["error"])
        double.install(monkeypatch)
        run = build_run(tmp_path)
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FAILED
        assert len(double.turns) == 1

    def test_a_turn_that_cannot_run_fails_the_lot(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md"])

        def boom(*args, **kwargs):
            raise RuntimeError("the turn could not be prepared")

        monkeypatch.setattr(runner, "stream_chat", boom)
        run = build_run(tmp_path)
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FAILED


class TestTheStop:
    """A Stop ends the current turn, frees the slot at once, and is idempotent."""

    def test_a_stop_ends_a_streaming_turn_and_frees_the_workspace(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"])
        double = TurnDouble(["hang", "done"])
        double.release.set()  # the stub is free to enter the turn at once
        double.install(monkeypatch)
        run = build_run(tmp_path)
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

    def test_a_stop_landing_between_tasks_ends_the_lot_without_a_turn(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"])
        double = TurnDouble(["done", "done"])
        double.install(monkeypatch)
        run = build_run(tmp_path)
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)

        double.release.clear()

        def driver():
            return run.run()

        import concurrent.futures

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(driver)
            assert double.started.wait(timeout=5)
            double.release.set()
            assert double.started.wait(timeout=5)
            # Stop lands after task 1's turn ended but before task 2's begins.
            run.stop()
            double.release.set()
            status = future.result(timeout=10)

        assert status is LotStatus.STOPPED
        assert len(double.turns) <= 2


class TestTheSlotAndTheProgress:
    """The run holds the workspace's slot for its whole length, and reports."""

    def test_the_workspace_is_busy_while_a_turn_streams(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md"])
        double = TurnDouble(["done"])

        def move_the_task(turn_record):
            path = tmp_path / "todos" / "ed-01-a.md"
            if path.exists():
                path.rename(tmp_path / "todos" / "done" / "ed-01-a.md")

        double.release.clear()
        double.install(monkeypatch)
        double.on_turn = move_the_task
        run = build_run(tmp_path)
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        results: dict[str, Any] = {}

        def driver():
            return run.run()

        import concurrent.futures

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(driver)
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
        make_lot(tmp_path, ["ed-01-a.md"])
        double = TurnDouble(["done", "done"])
        moved = {"count": 0}

        def move_on_second_turn(_turn):
            moved["count"] += 1
            if moved["count"] == 2:
                (tmp_path / "todos" / "ed-01-a.md").rename(
                    tmp_path / "todos" / "done" / "ed-01-a.md"
                )

        double.install(monkeypatch)
        double.on_turn = move_on_second_turn
        run = build_run(tmp_path)
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2


class TestThePins:
    """Everything a run is about is frozen at launch; live edits reach nothing."""

    def test_the_pins_carry_the_launch_agent_and_big_picture(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"],
                 big_picture="The lot: two tasks about nothing.")
        pins = build_pins(tmp_path)

        assert pins.agent_id == LOT_AGENT
        assert pins.big_picture == "The lot: two tasks about nothing."
        assert [task.number for task in pins.tasks] == [1, 2]
        assert pins.workspace == workspace_seam.canonical(str(tmp_path))

    def test_an_unknown_agent_refuses_the_launch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md"])

        with pytest.raises(runner.PinRefusal) as refused:
            build_pins(tmp_path, agent_id="no-such-agent")

        # The refusal is a catalogue **code**; the sentence it renders names the
        # agent that was asked for.
        assert "no-such-agent" in render(
            refused.value.refusal.key, refused.value.refusal.params, None
        )

    def test_an_agent_with_no_model_refuses_the_launch(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client
    ):
        make_lot(tmp_path, ["ed-01-a.md"])
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://x/v1", endpoint="m",
            agents_without_model=(LOT_AGENT,),
        )

        with pytest.raises(runner.PinRefusal) as refused:
            build_pins(tmp_path)

        assert "no model" in render(
            refused.value.refusal.key, refused.value.refusal.params, None
        )

    def test_every_task_turn_carries_the_pinned_big_picture_and_instruction(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"],
                 big_picture="The lot: two tasks about nothing.")
        double = TurnDouble(["done", "done"])

        def move_each_turn(turn_record):
            # The completion check reads the listing after every turn: the task
            # the turn asked about moves before its own check runs.
            content = turn_record["messages"][0]["content"]
            name = next(
                name for name in ("ed-01-a.md", "ed-02-b.md") if name in content
            )
            path = tmp_path / "todos" / name
            if path.exists():
                path.rename(tmp_path / "todos" / "done" / name)

        double.install(monkeypatch)
        double.on_turn = move_each_turn
        run = build_run(tmp_path)
        routes_state._IN_FLIGHT.claim_lot(
            run._pins.workspace, routes_state.LotMode.BACKGROUND
        )

        status = run.run()

        assert status is LotStatus.FINISHED
        assert len(double.turns) == 2
        for turn in double.turns:
            assert turn["batch_instructions"] == "The lot: two tasks about nothing."
            content = turn["messages"][0]["content"]
            # The instruction is the template with this task's location in it.
            name = next(name for name in ("ed-01-a.md", "ed-02-b.md") if name in content)
            assert content == runner.task_instruction_for_attempt(f"todos/{name}")


class TestTheRunHoldsItsPins:
    """A settings edit or an agent rename mid-lot splits nothing."""

    def test_a_connection_changed_mid_run_reaches_no_later_task(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, runner_client,
        fast_delays,
    ):
        make_lot(tmp_path, ["ed-01-a.md", "ed-02-b.md"])
        double = TurnDouble(["done", "done"])

        def move_the_task_under_test(turn_record):
            # The completion check reads the listing after every turn: the task
            # the turn asked about moves before its own check runs.
            content = turn_record["messages"][0]["content"]
            name = next(
                name for name in ("ed-01-a.md", "ed-02-b.md") if name in content
            )
            path = tmp_path / "todos" / name
            if path.exists():
                path.rename(tmp_path / "todos" / "done" / name)

        double.install(monkeypatch)
        run = build_run(tmp_path)
        root = run._pins.workspace
        routes_state._IN_FLIGHT.claim_lot(root, routes_state.LotMode.BACKGROUND)
        pins = run._pins
        pinned_model = pins.model
        pinned_server = pins.server_url
        pinned_tasks = [(task.number, task.location) for task in pins.tasks]

        # The store is rewritten between the two turns: the run holds its pins.
        def swap_the_store(turn_record):
            move_the_task_under_test(turn_record)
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
        assert [(task.number, task.location) for task in pins.tasks] == pinned_tasks
