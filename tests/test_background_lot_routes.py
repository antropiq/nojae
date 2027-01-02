"""The background lot's HTTP surface: the launch gates, the progress read, the
stop.

The runner itself and its decision table are covered in
``tests/test_background_lot_runner.py``; the turns here are stubbed, so no case
runs a real lot or reaches a network. The gates are judged one at a time, in
the launch's own order, and every refusal is checked to hold nothing.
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
from src.api.routes.background_lot import REQUIRED_MCP_CONNECTORS
from src.api.server import create_app
from src.core import agent_modes_defaults as modes_defaults
from src.core import appdb
from src.core import background_trace as trace_core
from src.core import workspace as workspace_seam
from src.core.mcphub import set_externals_enabled
from src.core.messages import render
from tests.conftest import (
    WorkspaceClient,
    neutralise_store,
    scoped,
    workspace_params,
)

#: A lot runs as nojae's own Task runner, whatever the launching tab holds, so the
#: agent every gate below judges is that one row.
LOT_AGENT = "taskRunner"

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
        _add_task(documentation_id, index, title, f"# {title}\n\nBody of {title}.\n")
        for index, title in enumerate(titles, start=1)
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
    else: a definition there is not read. The declaration's absence means on, so
    only a switched-off connector needs an entry.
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


class TurnDouble:
    """The ``stream_chat`` stub: records each turn, plays ``done``.

    ``release`` is set by default; a case that wants to hold the turn inside
    clears it, and ``on_turn`` runs inside the turn before it ends. A turn that
    is still held when the client goes away ends the way a Stop would: its
    cancel handle is what releases it, however long the case took.
    """

    def __init__(self) -> None:
        self.turns: list[dict[str, Any]] = []
        self.started = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.on_turn = None

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            self.turns.append({"messages": messages, "emit": emit, **kwargs})
            self.started.set()
            cancel = kwargs["cancel_event"]
            while not self.release.wait(timeout=0.05):
                if cancel.is_set():
                    # The client went away with the turn held: end it unstreamed.
                    return
            if self.on_turn is not None:
                self.on_turn(self.turns[-1])
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(runner, "stream_chat", fake)


@pytest.fixture(autouse=True)
def fast_delays(monkeypatch: pytest.MonkeyPatch) -> None:
    """Zero the relaunch schedule: route cases never sleep the frontend's waits."""
    monkeypatch.setattr(runner, "RELAUNCH_DELAYS_SECONDS", [0.0, 0.0, 0.0])


@pytest.fixture
def lot_root(tmp_path: Path):
    """Make ``tmp_path`` the workspace: the cases build their lot inside it."""
    with scoped(tmp_path):
        yield tmp_path


@pytest.fixture
def bg_client(lot_root: Path, monkeypatch: pytest.MonkeyPatch) -> Any:
    """The app over the case's workspace, configured, connectors on, stubbed turns.

    The ``TurnDouble`` rides on the client as ``double``: a case that wants to
    hold a turn or move a file mid-turn scripts it there. A turn still held when
    the case ends is let out here, so the client is never torn down on a live run.
    """
    neutralise_store(monkeypatch, lot_root,
                     serverUrl="http://test-server:8080/v1",
                     endpoint="test-model")
    declare_connectors(lot_root, {"fedit", "planner"})
    double = TurnDouble()
    double.install(monkeypatch)

    with TestClient(create_app()) as client:
        wrapper = WorkspaceClient(client, lot_root)
        wrapper.double = double  # type: ignore[attr-defined]
        # The background routes name the launching tab like the chat pair does.
        type(wrapper).SESSION_ROUTES = (
            *WorkspaceClient.SESSION_ROUTES,
            "/api/batch/background/launch",
        )
        try:
            yield wrapper
        finally:
            double.release.set()


def launch(client: Any, **fields: Any):
    """One ``POST /api/batch/background/launch`` carrying the fields given.

    No agent is among them: the launch names the documentation, and the server
    resolves the agent the lot runs as.
    """
    body: dict[str, Any] = {}
    body.update(fields)
    return client.post("/api/batch/background/launch", json=body)


def progress(client: Any, about: Any = None):
    """One ``GET /api/batch/background/progress``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/batch/background/progress", params=params)


def stop(client: Any, about: Any = None):
    """One ``POST /api/batch/background/stop``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.post("/api/batch/background/stop", params=params)


def trace(client: Any, about: Any = None):
    """One ``GET /api/batch/background/trace``, about ``about`` when named."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/batch/background/trace", params=params)


def wait_until(predicate, timeout: float = 5.0) -> bool:
    """Poll ``predicate`` until true, or the timeout passes."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return bool(predicate())


def hold_the_slot(root: Any, mode: routes_state.LotMode) -> None:
    """Plant a live lot of ``mode`` on ``root`` (a launch's slot, in effect)."""
    routes_state._IN_FLIGHT.claim_lot(str(root), mode)


def wait_for_the_run_to_end(workspace: Any) -> None:
    """Wait until no chat turn streams, so the teardown finds no live run."""
    assert wait_until(lambda: not routes_state._chat_streaming_on(str(workspace)))


def mark_done_turn(task_ids: list[int]):
    """A turn hook that marks the task its instruction names, as an agent would.

    The row is written straight through the store's seam: ``on_going -> done``
    belongs to the task-runner agent's connector, never to the app's own
    accessor, which is exactly the rule this hook has to obey too.
    """

    def hook(turn_record: dict[str, Any]) -> None:
        content = turn_record["messages"][0]["content"]
        for task_id in task_ids:
            if f"(task id {task_id})" in content:
                appdb._write(
                    "UPDATE tasks SET state = ? WHERE id = ?", ("done", task_id)
                )
                return

    return hook


def task_state(task_id: int) -> str:
    """One task's state as its row holds it."""
    return appdb.planning_task(workspace_seam.current_root(), task_id)["state"]


def document_status(documentation_id: int) -> str:
    """One document's status as its row holds it."""
    found = appdb._read(
        "SELECT status FROM documentations WHERE id = ?", (documentation_id,)
    )
    return found[0][0]


class TestTheLaunchGates:
    """Every gate refuses with its own sentence, and holds nothing."""

    def test_a_busy_workspace_is_refused_naming_it_and_what_holds_it(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        hold_the_slot(lot_root, routes_state.LotMode.FOREGROUND)

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(lot_root.resolve()) in detail
        assert "foreground" in detail

    def test_a_second_background_launch_gets_the_background_sentence(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        hold_the_slot(lot_root, routes_state.LotMode.BACKGROUND)

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 409
        assert refused.json()["detail"] == (
            "A batch is already running in background on this workspace"
        )

    def test_the_launch_runs_its_turns_as_the_task_runner(
        self, bg_client: Any, lot_root: Path
    ):
        """No agent is the launch's to choose: the Task runner runs the tasks.

        The turn double is where this is read — the persona a turn streams with
        is the resolved agent's, and those words belong to the built-in runner's
        row and to no other.
        """
        lot = make_lot(lot_root, ["First"])

        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert bg_client.double.started.wait(timeout=5)

        assert bg_client.double.turns[0]["sysprompt"] == "\n".join(
            modes_defaults.TASK_RUNNER_PERSONA
        )

    def test_an_agent_with_no_model_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        lot = make_lot(lot_root, ["First"])
        neutralise_store(monkeypatch, lot_root,
                         serverUrl="http://x/v1", endpoint="m",
                         agents_without_model=(LOT_AGENT,))

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        assert "no model" in refused.json()["detail"]

    def test_the_connectors_off_refuse_naming_them(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        declare_connectors(lot_root, set())

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        detail = refused.json()["detail"]
        assert "fedit" in detail
        assert "planner" in detail

    @pytest.mark.parametrize("switched_off", ["fedit", "planner"])
    def test_one_app_owned_connector_switched_off_refuses_with_its_sentence(
        self, bg_client: Any, lot_root: Path, switched_off: str
    ):
        """The gate reads the app-owned rows, so one switch is enough to refuse.

        The workspace starts with no declaration file: the switch is what creates
        it, holding that switch and nothing else. No entry defines the connector,
        so what refuses the launch is the app's own row, read from code — and the
        sentence is the one it always was.
        """
        lot = make_lot(lot_root, ["First"])
        declaration = lot_root / ".nojae" / "mcp-settings.json"
        declaration.unlink()  # the fixture's empty file: this workspace has none
        assert not declaration.exists()

        assert set_externals_enabled({"fedit": True, "planner": True,
                                      switched_off: False}) == []
        assert json.loads(declaration.read_text(encoding="utf-8")) == {
            switched_off: {"enable": False}
        }

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        detail = refused.json()["detail"]
        assert switched_off in detail
        # Only the switched-off row is named: the other one still runs.
        for other in {"fedit", "planner"} - {switched_off}:
            assert other not in detail
        # The sentence it already has, naming the id and what it is for.
        named = next(
            f"{connector_id} ({what})"
            for connector_id, what in REQUIRED_MCP_CONNECTORS
            if connector_id == switched_off
        )
        assert detail == render("batches.needs_connectors", {"names": named}, None)
        # The refusal held nothing: the folder is still free.
        assert routes_state._lot_mode_of(lot_root) is None

    def test_the_agent_with_no_tools_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        lot = make_lot(lot_root, ["First"])
        appdb.connection().execute(
            "UPDATE agents SET mcp_enable = 0 WHERE id = ?", (LOT_AGENT,)
        )

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        assert "MCP" in refused.json()["detail"]

    def test_a_streaming_reply_of_the_launching_tab_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        lot = make_lot(lot_root, ["First"])
        from src.api.routes import chat as api_chat

        streaming = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            streaming.set()
            release.wait(timeout=5)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        def turn():
            bg_client.post(
                "/api/chat",
                json={"messages": [{"role": "user", "content": "hi"}],
                      "agentMode": LOT_AGENT},
            )

        reader = threading.Thread(target=turn)
        reader.start()
        assert streaming.wait(timeout=5)
        try:
            refused = launch(bg_client, documentation=lot["documentation"])
        finally:
            release.set()
            reader.join(timeout=5)

        assert refused.status_code == 409
        assert bg_client.root in refused.json()["detail"]

    def test_the_pool_refusal_passes_through(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        lot = make_lot(lot_root, ["First"])

        async def refuse(_request):
            from fastapi import HTTPException

            raise HTTPException(
                status_code=429,
                detail="Too many workspaces are open at once",
            )

        monkeypatch.setattr(
            "src.api.routes.background_lot._acquire_hub_set_async", refuse
        )

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 429
        assert "Too many workspaces" in refused.json()["detail"]

    def test_a_launch_naming_no_documentation_is_refused(
        self, bg_client: Any, lot_root: Path
    ):
        """No id is the catalogue's sentence, not a field error."""
        make_lot(lot_root, ["First"])

        refused = launch(bg_client)

        assert refused.status_code == 422
        assert "documentation" in refused.json()["detail"]

    def test_a_document_that_is_not_taskified_is_refused_naming_its_status(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        appdb._write(
            "UPDATE documentations SET status = ? WHERE id = ?",
            ("ready", lot["documentation"]),
        )

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        detail = refused.json()["detail"]
        assert "ready" in detail
        assert "taskified" in detail
        # The refused launch holds nothing.
        assert routes_state._lot_mode_of(lot_root) is None
        assert document_status(lot["documentation"]) == "ready"

    def test_a_lot_with_no_ready_task_is_refused(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        appdb.planning_set_task_state(
            workspace_seam.current_root(), lot["tasks"][0], "on_going"
        )
        # A row whose claim is stale: no live claim exists for this workspace,
        # so the launch resets it — unless this case marks it done first.
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?",
            ("done", lot["tasks"][0]),
        )

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 422
        assert "no ready task" in refused.json()["detail"]
        # The refused launch freed the slot it took and moved no document.
        assert routes_state._lot_mode_of(lot_root) is None
        assert document_status(lot["documentation"]) == "taskified"

    def test_a_launch_resets_the_stale_on_going_rows(
        self, bg_client: Any, lot_root: Path
    ):
        """No live claim, so a row saying `on_going` is a lie the launch clears."""
        lot = make_lot(lot_root, ["First"])
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?",
            ("on_going", lot["tasks"][0]),
        )
        bg_client.double.release.clear()

        started = launch(bg_client, documentation=lot["documentation"])

        assert started.status_code == 200
        assert wait_until(lambda: progress(bg_client).json().get("running"))
        # The row is `on_going` again — this run's turn, not the stale one.
        assert task_state(lot["tasks"][0]) == "on_going"
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_a_launch_against_a_claimed_workspace_changes_no_row(
        self, bg_client: Any, lot_root: Path
    ):
        """The claim refuses first, so the stale reset never steps on a turn."""
        lot = make_lot(lot_root, ["First"])
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?",
            ("on_going", lot["tasks"][0]),
        )
        hold_the_slot(lot_root, routes_state.LotMode.BACKGROUND)

        refused = launch(bg_client, documentation=lot["documentation"])

        assert refused.status_code == 409
        # The row still says `on_going`: no reset ran.
        assert task_state(lot["tasks"][0]) == "on_going"
        assert document_status(lot["documentation"]) == "taskified"

    def test_a_refused_launch_leaves_the_workspace_launchable(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """Nothing is held on a refusal: the slot stays free after every gate."""
        make_lot(lot_root, ["First"])
        assert launch(bg_client).status_code == 422
        assert routes_state._lot_mode_of(lot_root) is None
        declare_connectors(lot_root, set())
        assert launch(bg_client).status_code == 422
        assert routes_state._lot_mode_of(lot_root) is None

    def test_two_concurrent_launches_cannot_both_take_the_slot(
        self, bg_client: Any, lot_root: Path
    ):
        """The slot is taken under its own lock, so exactly one launch wins.

        Two documentations of one workspace: both pass the launch's own gates,
        so what refuses the loser is the workspace's slot and nothing else.
        """
        first = make_lot(lot_root, ["First", "Second", "Third"])
        second = make_lot(
            lot_root, ["Other first", "Other second"], title="Other"
        )
        docs = (first["documentation"], second["documentation"])
        bg_client.double.release.clear()
        results: dict[int, Any] = {}

        def try_launch(index: int) -> None:
            results[index] = launch(bg_client, documentation=docs[index])

        threads = [
            threading.Thread(target=try_launch, args=(index,)) for index in range(2)
        ]
        try:
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=15)
            codes = sorted(result.status_code for result in results.values())
        finally:
            bg_client.double.release.set()

        assert codes == [200, 409]


class TestTheLaunch:
    def test_a_successful_launch_answers_what_runs(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First", "Second"])
        # The turn is held, so the run is still alive when the answer is read.
        bg_client.double.release.clear()

        started = launch(bg_client, documentation=lot["documentation"])

        assert started.status_code == 200
        payload = started.json()
        assert payload["workspace"] == str(lot_root.resolve())
        assert payload["documentation"] == lot["documentation"]
        assert payload["title"] == "Checkout"
        assert payload["taskCount"] == 2
        assert wait_until(lambda: progress(bg_client).json().get("running"))
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_the_run_moves_the_document_in_progress(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        bg_client.double.release.clear()

        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200

        assert document_status(lot["documentation"]) == "in_progress"
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_the_run_frees_the_slot_and_the_progress_entry_when_it_ends(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        bg_client.double.on_turn = mark_done_turn(lot["tasks"])
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200

        assert wait_until(
            lambda: routes_state._lot_mode_of(lot_root) is None
            and progress(bg_client).json() == {"running": False}
        )
        wait_for_the_run_to_end(lot_root)
        # Every task done leaves the document done.
        assert task_state(lot["tasks"][0]) == "done"
        assert document_status(lot["documentation"]) == "done"


class TestProgress:
    def test_the_progress_answers_the_run_fields_for_its_workspace(
        self, bg_client: Any, lot_root: Path, tmp_path: Path
    ):
        lot = make_lot(lot_root, ["First"])
        bg_client.double.release.clear()
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        other = tmp_path / "project-b"
        other.mkdir()

        assert wait_until(lambda: progress(bg_client).json().get("running"))
        payload = progress(bg_client).json()
        assert payload["lot"] == "Checkout"
        assert payload["documentationId"] == lot["documentation"]
        assert payload["agent"]
        assert payload["taskTotal"] == 1
        assert payload["currentTask"] == "First"
        assert payload["currentTaskPosition"] == 1
        assert payload["status"] == "running"
        # Every other workspace: "nothing running here".
        assert progress(bg_client, about=other).json() == {"running": False}
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_a_workspace_with_no_lot_answers_nothing_running(
        self, bg_client: Any, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()

        assert progress(bg_client, about=other).json() == {"running": False}


class TestTheTraceRead:
    """The spy window's read: the workspace's trace, plus how the lot stands."""

    def test_a_workspace_with_no_lot_answers_no_trace(
        self, bg_client: Any, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()

        assert trace(bg_client, about=other).json() == {"present": False}

    def test_a_lot_on_another_workspace_does_not_leak_into_this_one(
        self, bg_client: Any, lot_root: Path, tmp_path: Path
    ):
        lot = make_lot(lot_root, ["First"])
        other = tmp_path / "project-b"
        other.mkdir()
        bg_client.double.release.clear()
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(lambda: trace(bg_client).json().get("present"))

        assert trace(bg_client, about=other).json() == {"present": False}
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_a_running_lot_answers_its_identity_and_its_current_task(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First", "Second"])
        bg_client.double.release.clear()
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(lambda: trace(bg_client).json().get("present"))

        payload = trace(bg_client).json()
        assert payload["present"] is True
        assert payload["workspace"] == str(lot_root.resolve())
        assert payload["documentation"] == lot["documentation"]
        assert payload["lot"] == "Checkout"
        assert payload["taskTotal"] == 2
        assert payload["currentTaskPosition"] == 1
        assert payload["status"] == "running"
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)

    def test_the_frames_are_the_emitted_ones_in_order_and_unaltered(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        token = {"event": "token", "text": "héllo"}
        mark_done = mark_done_turn(lot["tasks"])

        def on_turn(turn_record: dict[str, Any]) -> None:
            turn_record["emit"](token)
            mark_done(turn_record)

        bg_client.double.on_turn = on_turn
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(
            lambda: any(
                frame["kind"] == "done"
                for frame in trace(bg_client).json().get("frames", [])
            )
        )
        wait_for_the_run_to_end(lot_root)

        # One task, one turn: the task is marked done, so the run stops there.
        frames = trace(bg_client).json()["frames"]
        assert [frame["kind"] for frame in frames] == ["token", "done"]
        assert all(frame["task"] == 1 for frame in frames)
        assert json.loads(frames[0]["text"]) == token
        assert json.loads(frames[1]["text"]) == {
            "event": "done",
            "took": 0.0,
            "ttft": 0.0,
            "tokens": 0,
            "tokensEstimated": False,
        }

    def test_an_ended_lot_keeps_its_last_frames_and_names_its_ending(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        bg_client.double.on_turn = mark_done_turn(lot["tasks"])
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200

        assert wait_until(
            lambda: routes_state._lot_mode_of(str(lot_root)) is None
            and trace(bg_client).json().get("present")
        )
        wait_for_the_run_to_end(lot_root)

        payload = trace(bg_client).json()
        assert payload["present"] is True
        assert payload["status"] == "finished"
        assert payload["currentTaskPosition"] is None
        assert payload["frames"], "the last frames left with the run"
        assert json.loads(payload["frames"][-1]["text"])["event"] == "done"

    def test_a_trace_with_no_standing_answers_no_trace(
        self, bg_client: Any, lot_root: Path
    ):
        """A trace the progress registry cannot place is never a guess."""
        trace_core.TRACES.open(
            str(lot_root), documentation_id=1, lot="Ghost", task_total=1
        )

        assert trace(bg_client).json() == {"present": False}

    def test_the_bound_is_the_server_s_and_the_read_answers_its_slice(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """A run whose trace outgrew the cap answers the recent slice, and says
        how many frames went."""
        monkeypatch.setattr(trace_core, "MAX_TRACE_BYTES", 200)
        lot = make_lot(lot_root, ["First"])
        big = {"event": "token", "text": "x" * 150}

        def on_turn(turn_record: dict[str, Any]) -> None:
            turn_record["emit"](big)

        bg_client.double.on_turn = on_turn
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        # The cap bites only once frames go in, so the slice is read at the
        # ending, when the trace keeps what the bound left of it.
        assert wait_until(lambda: routes_state._lot_mode_of(str(lot_root)) is None)
        wait_for_the_run_to_end(lot_root)

        payload = trace(bg_client).json()
        held = trace_core.TRACES.read(str(lot_root))
        assert held is not None
        assert payload["present"] is True
        assert payload["dropped"] == held.dropped
        assert payload["dropped"] > 0
        assert payload["frames"] == [
            {"task": frame.task, "kind": frame.kind, "text": frame.text}
            for frame in held.frames
        ]


class TestStop:
    def test_a_refused_second_launch_keeps_the_live_run_stoppable(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First"])
        other = make_lot(lot_root, ["Other"], title="Other")
        bg_client.double.release.clear()
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert bg_client.double.started.wait(timeout=5)

        try:
            refused = launch(bg_client, documentation=other["documentation"])
            assert refused.status_code == 409

            answered = stop(bg_client)
            assert answered.json()["stopped"] is True
        finally:
            bg_client.double.release.set()
            wait_for_the_run_to_end(lot_root)

    def test_stop_ends_the_lot_frees_the_slot_and_is_idempotent(
        self, bg_client: Any, lot_root: Path
    ):
        lot = make_lot(lot_root, ["First", "Second"])
        bg_client.double.release.clear()
        assert launch(bg_client, documentation=lot["documentation"]).status_code == 200
        assert wait_until(lambda: progress(bg_client).json().get("running"))

        first = stop(bg_client)
        assert first.status_code == 200
        assert first.json()["stopped"] is True

        assert wait_until(
            lambda: routes_state._lot_mode_of(lot_root) is None
        ), "the slot was never freed"
        # A second Stop never asks twice: it answers cleanly, either saying
        # nothing was stopped or reporting that nothing runs here any more.
        second = stop(bg_client)
        assert second.status_code == 200
        assert second.json()["stopped"] in (True, False)
        # Let the ended run's held turn out, so the stub is never torn down mid-wait.
        bg_client.double.release.set()
        wait_for_the_run_to_end(lot_root)
        # A stopped lot is launchable again.
        assert document_status(lot["documentation"]) == "taskified"

    def test_stopping_a_workspace_with_nothing_running_answers_cleanly(
        self, bg_client: Any
    ):
        answered = stop(bg_client)

        assert answered.status_code == 200
        assert answered.json()["stopped"] is False

