"""Integration guards: the exclusivity matrix, the progress contract end-to-end.

The lot slot is one per **workspace** across both modes (spec 5.5): a lot of
either mode on A refuses any new lot on A, whatever its lot folder, and refuses
nothing on B. This module drives the matrix through the two HTTP surfaces that
take the slot — the foreground claim/release pair and the background launch —
and closes the progress contract: exactly the fields one running lot answers
with, per requested workspace, and the workspace's slot freed on **every**
ending, however it ends.

The turns are stubbed at ``stream_chat``, so nothing here reaches a network;
the endings are the runner's own (a moved task finishes, an unmoved lot
aborts, an errored turn fails, a Stop stops), driven over real lot folders.
"""

import json
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.routes import background as runner
from src.api.routes import state as routes_state
from src.api.server import create_app
from src.core import appdb
from tests.conftest import (
    WorkspaceClient,
    neutralise_store,
    scoped,
    workspace_params,
)

LOT_AGENT = "code"

#: The stamp a row this suite writes by hand carries — UTC, ISO-8601.
NOW = datetime.now(UTC).isoformat(timespec="seconds")


def make_lot(
    root: Path, titles: list[str], *, title: str = "Checkout"
) -> dict[str, Any]:
    """One ``taskified`` documentation with a map and one task per title."""
    document = appdb.planning_add_documentation(root, title, "# Spec")
    documentation_id = document["id"]
    _add_task(documentation_id, 0, "The map", "# The map\n", picture=True)
    ids = [
        _add_task(documentation_id, index, name, f"# {name}\n\nBody of {name}.\n")
        for index, name in enumerate(titles, start=1)
    ]
    appdb._write(
        "UPDATE documentations SET status = ? WHERE id = ?",
        ("ready", documentation_id),
    )
    appdb._write(
        "UPDATE documentations SET status = ? WHERE id = ?",
        ("taskified", documentation_id),
    )
    return {"documentation": documentation_id, "tasks": ids}


def _add_task(
    documentation_id: int, position: int, title: str, content: str = "",
    *, picture: bool = False,
) -> int:
    """One task row of a lot, written through the store's write seam."""
    appdb._write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (documentation_id, title, content, position, 1 if picture else 0, "ready",
         NOW, NOW),
    )
    found = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ? AND position = ?"),
        (documentation_id, position),
    )
    return found[0][0]


def declare_connectors(root: Path, enabled: set[str]) -> None:
    """Record the lot's connector switches in the workspace's declaration.

    The two ids are reserved, so the file may carry their **switch** and nothing
    else — a definition there is not read. Absence means on, so only a
    switched-off connector needs an entry.
    """
    folder = root / ".nojae"
    folder.mkdir(exist_ok=True)
    declaration = {
        connector_id: {"enable": connector_id in enabled}
        for connector_id in ("fedit", "planner")
        if connector_id not in enabled
    }
    (folder / "mcp-settings.json").write_text(
        json.dumps(declaration), encoding="utf-8"
    )


def mark_done(turn_record: dict[str, Any], task_ids: list[int]) -> None:
    """Mark the task the turn's instruction names, as the task runner would."""
    content = turn_record["messages"][0]["content"]
    for task_id in task_ids:
        if f"(task id {task_id})" in content:
            appdb._write(
                "UPDATE tasks SET state = ? WHERE id = ?", ("done", task_id)
            )
            return


class TurnDouble:
    """The ``stream_chat`` stub: records each turn, plays ``done``.

    A turn ends when ``release`` is set (by the case, or by the fixture's
    teardown whatever the case asserted), when the run's own cancel handle is
    set (a Stop), or when both — so no case can wedge a teardown. ``on_turn``
    runs inside the turn before its ``done`` frame.
    """

    def __init__(self) -> None:
        self.turns: list[dict[str, Any]] = []
        self.started = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.on_turn = None

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            self.turns.append({"messages": messages, **kwargs})
            self.started.set()
            cancel = kwargs["cancel_event"]
            while not (self.release.wait(timeout=0.05) or cancel.is_set()):
                continue
            if cancel.is_set():
                # The run's Stop reached the turn: it ends unstreamed.
                return
            if self.on_turn is not None:
                self.on_turn(self.turns[-1])
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(runner, "stream_chat", fake)


@pytest.fixture(autouse=True)
def fast_delays(monkeypatch: pytest.MonkeyPatch) -> None:
    """Zero the relaunch schedule: guard cases never sleep the frontend's waits."""
    monkeypatch.setattr(runner, "RELAUNCH_DELAYS_SECONDS", [0.0, 0.0, 0.0])


@pytest.fixture
def lot_root(tmp_path: Path):
    """Make ``tmp_path`` the workspace: the cases build their lots inside it."""
    with scoped(tmp_path):
        yield tmp_path


@pytest.fixture
def guard_client(lot_root: Path, monkeypatch: pytest.MonkeyPatch) -> Any:
    """The app over the case's workspace, configured, connectors on, stubbed turns."""
    neutralise_store(monkeypatch, lot_root,
                     serverUrl="http://test-server:8080/v1",
                     endpoint="test-model")
    declare_connectors(lot_root, {"fedit", "planner"})
    double = TurnDouble()
    double.install(monkeypatch)
    with TestClient(create_app()) as client:
        wrapper = WorkspaceClient(client, lot_root)
        wrapper.double = double  # type: ignore[attr-defined]
        type(wrapper).SESSION_ROUTES = (
            *WorkspaceClient.SESSION_ROUTES,
            "/api/batch/background/launch",
        )
        try:
            yield wrapper
        finally:
            # Whatever the case left behind, no held turn or live run may
            # outlive it: a failed assertion must not wedge the teardown.
            double.release.set()
            routes_state._IN_FLIGHT.release_lot(str(lot_root))
            wait_until(lambda: not routes_state._chat_streaming_on(str(lot_root)))


def launch(client: Any, **fields: Any):
    """One ``POST /api/batch/background/launch`` carrying the fields given.

    No agent travels here: a lot runs as the built-in Task runner, which the
    server resolves for itself.
    """
    body: dict[str, Any] = {}
    body.update(fields)
    return client.post("/api/batch/background/launch", json=body)


def claim(client: Any, about: Any = None):
    """One ``POST /api/batch/lot/claim`` — the foreground launch's slot gate."""
    params = workspace_params(about) if about is not None else None
    return client.post("/api/batch/lot/claim", params=params)


def release(client: Any, about: Any = None):
    """One ``POST /api/batch/lot/release``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.post("/api/batch/lot/release", params=params)


def progress(client: Any, about: Any = None):
    """One ``GET /api/batch/background/progress``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/batch/background/progress", params=params)


def stop(client: Any, about: Any = None):
    """One ``POST /api/batch/background/stop``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.post("/api/batch/background/stop", params=params)


def wait_until(predicate, timeout: float = 5.0) -> bool:
    """Poll ``predicate`` until true, or the timeout passes."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return bool(predicate())


def wait_for_slot(workspace: Any, taken: bool) -> bool:
    """Wait until the workspace's slot reads ``taken`` or ``free``."""
    return wait_until(
        lambda: (routes_state._lot_mode_of(str(workspace)) is not None) is taken
    )


def wait_for_run_end(client: Any, workspace: Any) -> None:
    """Wait until no chat turn streams, so teardown finds no live run."""
    assert wait_until(lambda: not routes_state._chat_streaming_on(str(workspace)))


def second_workspace(tmp_path: Path) -> Path:
    """A sibling folder to ask about: a workspace with no lot on it."""
    other = tmp_path / "project-b"
    other.mkdir(exist_ok=True)
    return other


class TestTheExclusivityMatrix:
    """One slot per workspace, both modes: A refuses A, A never refuses B."""

    def test_a_foreground_lot_blocks_a_second_foreground_launch_naming_it(
        self, guard_client: Any, lot_root: Path
    ):
        assert claim(guard_client).status_code == 200

        refused = claim(guard_client)

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(lot_root.resolve()) in detail
        assert "foreground" in detail

    def test_a_foreground_lot_blocks_a_background_launch_naming_it(
        self, guard_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        assert claim(guard_client).status_code == 200

        refused = launch(guard_client, documentation=lot["documentation"])

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(lot_root.resolve()) in detail
        assert "foreground" in detail

    def test_a_background_lot_blocks_a_foreground_launch_naming_it(
        self, guard_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["First"])
        routes_state._IN_FLIGHT.claim_lot(str(lot_root), routes_state.LotMode.BACKGROUND)

        refused = claim(guard_client)

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(lot_root.resolve()) in detail
        assert "background" in detail
        routes_state._release_lot(str(lot_root))

    def test_a_background_lot_blocks_a_second_background_launch_with_its_own_sentence(
        self, guard_client: Any, lot_root: Path
    ):
        """A second lot on the same workspace: the slot is what refuses it.

        Another documentation, so the launch's own gates all pass and only the
        workspace's slot stands in the way.
        """
        lot = make_lot(lot_root, ["First"])
        other = make_lot(lot_root, ["Other first"], title="Other")
        guard_client.double.release.clear()
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        assert wait_for_slot(lot_root, taken=True)

        refused = launch(guard_client, documentation=other["documentation"])

        assert refused.status_code == 409
        assert refused.json()["detail"] == (
            "A batch is already running in background on this workspace"
        )

        guard_client.double.release.set()
        wait_for_run_end(guard_client, lot_root)

    def test_a_background_lot_blocks_nothing_on_another_workspace(
        self, guard_client: Any, lot_root: Path, tmp_path: Path
    ):
        """A lot on A refuses nothing on B, in either mode."""
        other = second_workspace(tmp_path)
        lot = make_lot(lot_root, ["First"])
        guard_client.double.release.clear()
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        assert wait_for_slot(lot_root, taken=True)

        # A foreground claim on B: accepted while A holds its own lot.
        assert claim(guard_client, about=other).status_code == 200
        release(guard_client, about=other)

        # B answers "nothing running here" while A's lot runs.
        assert progress(guard_client, about=other).json() == {"running": False}

        guard_client.double.release.set()
        wait_for_run_end(guard_client, lot_root)

    def test_every_refusal_holds_nothing_and_the_launch_then_succeeds(
        self, guard_client: Any, lot_root: Path
    ):
        """After each refusal the same launch goes through: refusals hold nothing."""
        lot = make_lot(lot_root, ["First"])

        # A refused foreground claim against a planted foreground holder...
        routes_state._IN_FLIGHT.claim_lot(str(lot_root), routes_state.LotMode.FOREGROUND)
        assert claim(guard_client).status_code == 409
        routes_state._release_lot(str(lot_root))
        # ...holds nothing: the slot is free once the holder let go, and the
        # very same claim now succeeds.
        assert claim(guard_client).status_code == 200
        release(guard_client)

        # A refused background launch against a planted foreground holder...
        routes_state._IN_FLIGHT.claim_lot(str(lot_root), routes_state.LotMode.FOREGROUND)
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 409
        routes_state._release_lot(str(lot_root))
        assert routes_state._lot_mode_of(lot_root) is None
        # ...holds nothing: the very same launch now succeeds.
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        wait_for_run_end(guard_client, lot_root)


class TestTheProgressContract:
    """The fields one running lot answers with, per requested workspace."""

    def test_the_answer_carries_exactly_the_fields_the_state_keeps(
        self, guard_client: Any, lot_root: Path, tmp_path: Path
    ):
        other = second_workspace(tmp_path)
        lot = make_lot(lot_root, ["First", "Second"])
        guard_client.double.release.clear()
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(lambda: progress(guard_client).json().get("running"))

        payload = progress(guard_client).json()

        assert payload == {
            "running": True,
            "lot": "Checkout",
            "documentationId": lot["documentation"],
            "agent": payload["agent"],
            "taskTotal": 2,
            "currentTask": payload["currentTask"],
            "currentTaskPosition": 1,
            "status": "running",
            "workspace": str(lot_root.resolve()),
        }
        assert payload["agent"]
        assert payload["currentTask"]
        # Every other workspace: "nothing running here".
        assert progress(guard_client, about=other).json() == {"running": False}

        guard_client.double.release.set()
        wait_for_run_end(guard_client, lot_root)

    @pytest.mark.parametrize(
        ("outcome", "expected"),
        [("finished", "finished"), ("stopped", "stopped"),
         ("failed", "failed"), ("aborted", "aborted")],
    )
    def test_the_slot_frees_on_every_ending_of_a_real_run(
        self, guard_client: Any, lot_root: Path, outcome: str,
        expected: str, monkeypatch: pytest.MonkeyPatch,
    ):
        """One real background run per ending; the slot frees at every one.

        Each ending is the runner's own, driven over real store rows: a marked
        task finishes, an errored turn fails, an unmarked task spends the retry
        budget and aborts, and a Stop ends a streaming turn. After each, the
        workspace answers "nothing running here" and its slot is free for a new
        lot, which then launches.
        """
        lot = make_lot(lot_root, ["First", "Second", "Third"])
        task_ids = lot["tasks"]

        def done_turn(messages, model, server_url, emit, sampling=None, **kwargs):
            """Every turn done; the task the instruction names is marked."""
            mark_done({"messages": messages}, task_ids)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        if outcome == "failed":
            def failing_turn(messages, model, server_url, emit, sampling=None, **kwargs):
                emit({"event": "error", "message": "LLM call failed: boom"})

            first_turn = failing_turn
        elif outcome == "aborted":
            # Nothing is marked: the retry budget spends and the lot aborts.
            def unmarked_turn(messages, model, server_url, emit, sampling=None, **kwargs):
                emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                      "tokensEstimated": False})

            first_turn = unmarked_turn
        elif outcome == "stopped":
            # The turn hangs until the Stop's cancel lands.
            started = threading.Event()

            def hanging_turn(messages, model, server_url, emit, sampling=None, **kwargs):
                started.set()
                while not kwargs["cancel_event"].wait(timeout=0.05):
                    continue

            first_turn = hanging_turn
        else:
            first_turn = done_turn

        monkeypatch.setattr(runner, "stream_chat", first_turn)
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        if outcome == "stopped":
            assert started.wait(timeout=5)
            assert stop(guard_client).json()["stopped"] is True

        assert wait_until(
            lambda: wait_for_slot(lot_root, taken=False)
            and progress(guard_client).json() == {"running": False}
        ), f"the workspace was never freed after a {outcome} ending"
        wait_for_run_end(guard_client, lot_root)
        assert routes_state.PROGRESS.final_status(str(lot_root)) == expected

        # The freed workspace is launchable again: a fresh lot runs and finishes
        # on a stub whose turns each mark their task. A finished lot leaves its
        # document `done`, so the rows and the status go back for the second run.
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id IN (?, ?, ?)", ("ready", *task_ids)
        )
        appdb._write(
            "UPDATE documentations SET status = ? WHERE id = ?",
            ("taskified", lot["documentation"]),
        )
        monkeypatch.setattr(runner, "stream_chat", done_turn)
        assert launch(guard_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(
            lambda: wait_for_slot(lot_root, taken=False)
            and progress(guard_client).json() == {"running": False}
        )
        wait_for_run_end(guard_client, lot_root)
        assert routes_state.PROGRESS.final_status(str(lot_root)) == "finished"


class TestSignIndependence:
    """A background lot's turns ride no tab session (spec 6.4).

    The runner's turns are internal to the run: it never reads a browser's
    session, so nothing a tab does or loses gates them.
    """

    def test_the_runner_drives_a_whole_lot_without_any_client(
        self, guard_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """No HTTP call, no session header: the run completes on its own."""
        lot = make_lot(lot_root, ["First", "Second"])

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            mark_done({"messages": messages}, lot["tasks"])
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(runner, "stream_chat", fake)
        routes_state._claim_lot(str(lot_root), routes_state.LotMode.BACKGROUND)
        routes_state.PROGRESS.arm(
            str(lot_root), lot="Checkout", agent="code", task_total=2,
            documentation_id=lot["documentation"],
        )
        pins = runner.build_pins(
            str(lot_root), LOT_AGENT, None, None, None, lot["documentation"], None,
        )
        run = runner.BackgroundLotRun(pins)
        run.prepare()

        status = run.run()

        assert status == "finished"
        assert routes_state._lot_mode_of(str(lot_root)) is None
        assert progress(guard_client).json() == {"running": False}


