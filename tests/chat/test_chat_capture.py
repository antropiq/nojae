"""The drafting thread is stamped at the end of the turn that locked the document.

The trigger is one site: the wrapper every MCP tool call runs through. What these
cases pin is the consequence — the thread the app already holds (the turns the
browser posted plus the reply that turn streamed) lands on the locked row, with the
message the model wrote *after* the lock in it, and a turn that locked nothing
stamps nothing.

Every case drives the real ``POST /api/chat`` with the LLM client stubbed, so no
test reaches a model endpoint; the connector is a double on the workspace's own hub
set, which is the path a real request takes.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from src.api import routes
from src.api.routes import chat as api_chat
from src.core import appdb
from tests.chat import support
from tests.chat.support import PNG_DATA_URL, sse_events
from tests.conftest import set_workspace_hubs


class PlannerHub:
    """The workspace's connector manager, answering the planning connector's verbs.

    ``answers`` maps a tool name to the text the connector would reply, so a case
    states whether the move succeeded (a document with ``locked``) or was refused
    (a sentence).
    """

    installed = True

    def __init__(self, answers: dict[str, str]) -> None:
        self.answers = answers
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def status(self) -> list[Any]:
        return []

    def active_tool_defs(self, ids: list[str]):
        tools = [
            {"type": "function", "function": {"name": name}} for name in self.answers
        ]
        return tools, dict.fromkeys(self.answers, "planner")

    def call_tool_sync(self, connector_id, name, arguments, timeout=30.0) -> str:
        self.calls.append((name, arguments))
        return self.answers[name]


def lock_answer(documentation_id: int) -> str:
    """What ``set_documentation_status`` answers when the move was the lock."""
    return json.dumps({"id": documentation_id, "status": "ready", "locked": True})


def refusal_answer() -> str:
    """What a refused move answers: a sentence, never a document."""
    return "Error: A documentation cannot go from taskified to ready (not_allowed)."


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, naming this test's own folder on every request."""
    yield from support.client(monkeypatch, tmp_path)


@pytest.fixture
def planner(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """The workspace's hub set carrying a planning connector double.

    ``planner(answers)`` installs the double and answers it, so a case can state
    what the connector says before the turn runs.
    """

    def install(answers: dict[str, str]) -> PlannerHub:
        hub = PlannerHub(answers)
        set_workspace_hubs(client.app, tmp_path, mcp=hub)
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["planner"])
        return hub

    return install


def _history(documentation_id: int) -> str:
    """The stored thread of one document, read past the accessors."""
    found = appdb._read(
        "SELECT conversation_history FROM documentations WHERE id = ?",
        (documentation_id,),
    )
    return found[0][0]


def _stub_turn(
    monkeypatch: pytest.MonkeyPatch,
    tool: str,
    arguments: dict[str, Any],
    *,
    before: str = "",
    after: str = "",
) -> None:
    """A turn that calls ``tool``, speaking before and after the call."""

    def fake(messages, model, server_url, emit, sampling=None, **kwargs):
        if before:
            emit({"event": "token", "text": before})
        answered = kwargs["tool_executor"](tool, arguments)
        emit({"event": "tool_result", "id": "1", "ok": not answered.startswith("Error")})
        if after:
            emit({"event": "token", "text": after})
        emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
              "tokensEstimated": False})

    monkeypatch.setattr(api_chat, "stream_chat", fake)


def _post(client, text: str = "write the spec, then lock it"):
    response = client.post(
        "/api/chat",
        json={"messages": [{"role": "user", "content": text}], "agentMode": "architect"},
    )
    assert response.status_code == 200, response.text
    return response


class TestTheTurnThatLocks:
    def test_the_row_keeps_the_thread_including_what_came_after_the_lock(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"set_documentation_status": lock_answer(document["id"])})
        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
            before="Drafting the spec.\n",
            after="Locked: the spec is final.",
        )

        _post(client)

        stored = json.loads(_history(document["id"]))
        assert stored["format"] == "nojae-chat-session"
        assert isinstance(stored["version"], int)
        assert stored["agentMode"] == "architect"
        assert [turn["role"] for turn in stored["messages"]] == ["user", "assistant"]
        assert stored["messages"][0]["content"] == "write the spec, then lock it"
        # The message the model wrote *after* the lock is part of the thread.
        assert "Locked: the spec is final." in stored["messages"][1]["content"]

    def test_a_turn_that_locked_nothing_captures_nothing(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        """Content written without a lock leaves the column untouched."""
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"update_documentation": json.dumps({"id": document["id"]})})
        _stub_turn(
            monkeypatch,
            "update_documentation",
            {"documentation_id": document["id"], "content": "# Spec, revised"},
        )

        _post(client)

        assert _history(document["id"]) == ""

    def test_a_refused_lock_captures_nothing(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        """A move the connector refused wrote no row, so there is no row to stamp."""
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"set_documentation_status": refusal_answer()})
        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
        )

        _post(client)

        assert _history(document["id"]) == ""

    def test_a_failed_capture_leaves_the_turn_completed(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        """The document is the artifact; the copy of one never fails its turn."""
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"set_documentation_status": lock_answer(document["id"])})
        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
            after="Locked.",
        )

        def refuse(*args, **kwargs):
            raise appdb.AppStoreError(None)

        monkeypatch.setattr(appdb, "planning_save_conversation_history", refuse)
        response = _post(client)

        assert [name for name, _payload in sse_events(response.text)][-1] == "done"
        assert _history(document["id"]) == ""

    def test_two_documents_locked_in_one_turn_both_get_the_thread(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        first = appdb.planning_add_documentation(tmp_path, "One", "# One")
        second = appdb.planning_add_documentation(tmp_path, "Two", "# Two")
        planner({"set_documentation_status": lock_answer(first["id"])})

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            executor = kwargs["tool_executor"]
            for document in (first, second):
                executor(
                    "set_documentation_status",
                    {"documentation_id": document["id"], "status": "ready"},
                )
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        _post(client)

        assert _history(first["id"]) != ""
        assert _history(second["id"]) == _history(first["id"])

    def test_an_image_part_is_stored_as_a_named_placeholder(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"set_documentation_status": lock_answer(document["id"])})
        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
        )

        response = client.post(
            "/api/chat",
            json={
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": "here is the mockup"},
                            {"type": "image_url", "image_url": {"url": PNG_DATA_URL}},
                        ],
                    }
                ],
                "agentMode": "architect",
            },
        )
        assert response.status_code == 200, response.text

        stored = _history(document["id"])
        assert "base64" not in stored
        assert "[image:" in stored

    def test_a_re_lock_replaces_the_capture(
        self, client, tmp_path: Path, planner, monkeypatch: pytest.MonkeyPatch
    ):
        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        planner({"set_documentation_status": lock_answer(document["id"])})

        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
            after="first lock",
        )
        _post(client, "first question")
        _stub_turn(
            monkeypatch,
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
            after="second lock",
        )
        _post(client, "second question")

        stored = json.loads(_history(document["id"]))
        assert [turn["content"] for turn in stored["messages"]] == [
            "second question",
            "second lock",
        ]


class TestALotRunStampsNothing:
    def test_a_whole_lot_run_never_stamps(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """A task turn writes tasks: the run's turn carries no lock recorder."""
        from src.api.routes import background as runner
        from src.core import conversation_capture

        document = appdb.planning_add_documentation(tmp_path, "Checkout", "# Spec")
        hub = PlannerHub({"set_documentation_status": lock_answer(document["id"])})
        stamps: list[Any] = []
        monkeypatch.setattr(
            conversation_capture, "stamp", lambda *args: stamps.append(args)
        )
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: ["planner"])
        pins = type(
            "Pins",
            (),
            {
                "hub_set": type("HubSet", (), {"mcp": hub, "lsp": None})(),
                "mcp_enabled": None,
                "lsp_enabled": None,
                "mode": None,
                "agent_row": {},
            },
        )()

        executor = runner._turn_kwargs(pins)[0]["tool_executor"]
        executor(
            "set_documentation_status",
            {"documentation_id": document["id"], "status": "ready"},
        )

        # The run's turn has no lock recorder, so nothing is ever stamped.
        assert hub.calls
        assert stamps == []
        assert _history(document["id"]) == ""
