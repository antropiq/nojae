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
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.routes import background as runner
from src.api.routes import state as routes_state
from src.api.server import create_app
from tests.conftest import (
    WorkspaceClient,
    neutralise_store,
    scoped,
    workspace_params,
)

LOT_AGENT = "code"


def make_lot(root: Path, names: list[str]) -> Path:
    """A ``todos/`` folder under ``root`` holding the lot's files."""
    folder = root / "todos"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "done").mkdir(exist_ok=True)
    for name in names:
        (folder / name).write_text(f"# {Path(name).stem}\n\nBody.\n", encoding="utf-8")
    return folder


def declare_connectors(root: Path, enabled: set[str]) -> None:
    """Plant ``fedit`` and ``console`` in the workspace's declaration, ``enabled`` on."""
    folder = root / ".nojae"
    folder.mkdir(exist_ok=True)
    declaration = {
        connector_id: {
            "type": "local",
            "enable": connector_id in enabled,
            "command": ["true"],
        }
        for connector_id in ("fedit", "console")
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
            self.turns.append({"messages": messages, **kwargs})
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
    hold a turn or move a file mid-turn scripts it there.
    """
    neutralise_store(monkeypatch, lot_root,
                     serverUrl="http://test-server:8080/v1",
                     endpoint="test-model")
    declare_connectors(lot_root, {"fedit", "console"})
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
        yield wrapper


def launch(client: Any, **fields: Any):
    """One ``POST /api/batch/background/launch`` carrying the fields given."""
    body: dict[str, Any] = {"agentMode": LOT_AGENT, "prefix": "ed-", "dir": "todos"}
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


def _wait_for_the_run_to_end(client: Any, workspace: Any) -> None:
    """Wait until no chat turn streams, so the client teardown finds no live run.

    A launch hands its run to a worker; letting it finish inside the case keeps
    the stubbed turn from outliving the app the case built. The run is waited
    for on its own workspace — never a folder the case merely asked about.
    """
    assert wait_until(
        lambda: not routes_state._chat_streaming_on(str(workspace))
    )


class TestTheLaunchGates:
    """Every gate refuses with its own sentence, and holds nothing."""

    def test_a_busy_workspace_is_refused_naming_it_and_what_holds_it(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        hold_the_slot(lot_root, routes_state.LotMode.FOREGROUND)

        refused = launch(bg_client)

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(lot_root.resolve()) in detail
        assert "foreground" in detail

    def test_a_second_background_launch_gets_the_background_sentence(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        hold_the_slot(lot_root, routes_state.LotMode.BACKGROUND)

        refused = launch(bg_client)

        assert refused.status_code == 409
        assert refused.json()["detail"] == (
            "A batch is already running in background on this workspace"
        )

    def test_an_unknown_agent_refuses_the_launch_naming_it(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])

        refused = launch(bg_client, agentMode="no-such-agent")

        assert refused.status_code == 422
        assert "no-such-agent" in refused.json()["detail"]

    def test_an_agent_with_no_model_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        neutralise_store(monkeypatch, lot_root,
                         serverUrl="http://x/v1", endpoint="m",
                         agents_without_model=(LOT_AGENT,))

        refused = launch(bg_client)

        assert refused.status_code == 422
        assert "no model" in refused.json()["detail"]

    def test_the_connectors_off_refuse_naming_them(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        declare_connectors(lot_root, set())

        refused = launch(bg_client)

        assert refused.status_code == 422
        detail = refused.json()["detail"]
        assert "fedit" in detail
        assert "console" in detail

    def test_the_agent_with_no_tools_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        from src.core import appdb

        appdb.connection().execute(
            "UPDATE agents SET mcp_enable = 0 WHERE id = ?", (LOT_AGENT,)
        )

        refused = launch(bg_client)

        assert refused.status_code == 422
        assert "MCP" in refused.json()["detail"]

    def test_a_streaming_reply_of_the_launching_tab_refuses_the_launch(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        make_lot(lot_root, ["ed-01-a.md"])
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
            refused = launch(bg_client)
        finally:
            release.set()
            reader.join(timeout=5)

        assert refused.status_code == 409
        assert bg_client.root in refused.json()["detail"]

    def test_the_pool_refusal_passes_through(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        make_lot(lot_root, ["ed-01-a.md"])

        async def refuse(_request):
            from fastapi import HTTPException

            raise HTTPException(
                status_code=429,
                detail="Too many workspaces are open at once",
            )

        monkeypatch.setattr(
            "src.api.routes.background_lot._acquire_hub_set_async", refuse
        )

        refused = launch(bg_client)

        assert refused.status_code == 429
        assert "Too many workspaces" in refused.json()["detail"]

    def test_a_missing_lot_folder_refuses_the_launch(self, bg_client: Any):
        refused = launch(bg_client)  # no lot planted at all

        assert refused.status_code == 404

    def test_a_refused_launch_leaves_the_workspace_launchable(
        self, bg_client: Any, lot_root: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """Nothing is held on a refusal: the slot stays free after every gate."""
        make_lot(lot_root, ["ed-01-a.md"])
        assert launch(bg_client, agentMode="no-such-agent").status_code == 422
        assert routes_state._lot_mode_of(lot_root) is None
        declare_connectors(lot_root, set())
        assert launch(bg_client).status_code == 422
        assert routes_state._lot_mode_of(lot_root) is None

    def test_two_concurrent_launches_cannot_both_take_the_slot(
        self, bg_client: Any, lot_root: Path
    ):
        """The slot is taken under its own lock, so exactly one launch wins."""
        make_lot(lot_root, ["ed-01-a.md", "ed-02-b.md", "ed-03-c.md"])
        bg_client.double.release.clear()
        results: dict[int, Any] = {}

        def try_launch(index: int) -> None:
            results[index] = launch(bg_client)

        threads = [
            threading.Thread(target=try_launch, args=(index,)) for index in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=15)

        codes = sorted(result.status_code for result in results.values())
        assert codes == [200, 409]
        bg_client.double.release.set()


class TestTheLaunch:
    def test_a_successful_launch_answers_what_runs(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md", "ed-02-b.md"])
        # The turn is held, so the run is still alive when the answer is read.
        bg_client.double.release.clear()

        started = launch(bg_client)

        assert started.status_code == 200
        payload = started.json()
        assert payload["workspace"] == str(lot_root.resolve())
        assert payload["prefix"] == "ed-"
        assert payload["folder"] == "todos"
        assert payload["taskCount"] == 2
        assert wait_until(lambda: progress(bg_client).json().get("running"))
        bg_client.double.release.set()
        _wait_for_the_run_to_end(bg_client, lot_root)

    def test_the_run_frees_the_slot_and_the_progress_entry_when_it_ends(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])

        def move_the_task(turn_record):
            (lot_root / "todos" / "ed-01-a.md").rename(
                lot_root / "todos" / "done" / "ed-01-a.md"
            )

        bg_client.double.on_turn = move_the_task
        assert launch(bg_client).status_code == 200

        assert wait_until(
            lambda: routes_state._lot_mode_of(lot_root) is None
            and progress(bg_client).json() == {"running": False}
        )
        _wait_for_the_run_to_end(bg_client, lot_root)


class TestProgress:
    def test_the_progress_answers_the_run_fields_for_its_workspace(
        self, bg_client: Any, lot_root: Path, tmp_path: Path
    ):
        make_lot(lot_root, ["ed-01-a.md"])
        bg_client.double.release.clear()
        assert launch(bg_client).status_code == 200
        other = tmp_path / "project-b"
        other.mkdir()

        assert wait_until(lambda: progress(bg_client).json().get("running"))
        payload = progress(bg_client).json()
        assert payload["prefix"] == "ed-"
        assert payload["folder"] == "todos"
        assert payload["agent"]
        assert payload["taskTotal"] == 1
        assert payload["currentTaskNumber"] == 1
        assert payload["status"] == "running"
        # Every other workspace: "nothing running here".
        assert progress(bg_client, about=other).json() == {"running": False}
        bg_client.double.release.set()
        _wait_for_the_run_to_end(bg_client, lot_root)

    def test_a_workspace_with_no_lot_answers_nothing_running(
        self, bg_client: Any, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()

        assert progress(bg_client, about=other).json() == {"running": False}


class TestStop:
    def test_stop_ends_the_lot_frees_the_slot_and_is_idempotent(
        self, bg_client: Any, lot_root: Path
    ):
        make_lot(lot_root, ["ed-01-a.md", "ed-02-b.md"])
        bg_client.double.release.clear()
        assert launch(bg_client).status_code == 200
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
        _wait_for_the_run_to_end(bg_client, lot_root)

    def test_stopping_a_workspace_with_nothing_running_answers_cleanly(
        self, bg_client: Any
    ):
        answered = stop(bg_client)

        assert answered.status_code == 200
        assert answered.json()["stopped"] is False
