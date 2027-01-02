"""The four gates that decide whether a turn is offered ``ask_user`` at all.

Every case posts a real chat turn and reads the tool list the model is sent,
because the requirement is about that list: a turn a gate refuses does not carry
the name at all, so the model is never tempted to call it.
"""

from typing import Any

import pytest

from src.api.routes import chat as api_chat
from src.core import interaction, workspace
from src.core.mcphub import set_externals_enabled
from tests.chat import support
from tests.conftest import NO_HUB, set_workspace_hubs


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Any):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


class HubStub:
    """A connector hub with the user's own tools; the app's row lists nothing."""

    installed = True

    def status(self) -> list[Any]:
        return []

    def active_tool_defs(self, ids):
        return [{"type": "function", "function": {"name": "console_run"}}], {
            "console_run": "console"
        }

    def call_tool_sync(self, connector_id, name, arguments, timeout=None):
        return "ok"


class _Turns:
    """The route under test, plus the kwargs its turns hand the model."""

    def __init__(self, client: Any, hub: HubStub, seen: dict[str, Any]) -> None:
        self.client = client
        self.hub = hub
        self.seen = seen

    def offered(self, **extra: Any) -> list[str]:
        """Post one turn and return the tool names the model is sent."""
        body = {"messages": [{"role": "user", "content": "hi"}]}
        body.update(extra)
        response = self.client.post("/api/chat", json=body)
        assert response.status_code == 200, response.text
        return [d["function"]["name"] for d in self.seen.get("tools", [])]

    def asks(self, **extra: Any) -> bool:
        return interaction.TOOL_NAME in self.offered(**extra)


@pytest.fixture
def turns(client: Any, monkeypatch: pytest.MonkeyPatch) -> _Turns:
    """A live MCP hub and a ``stream_chat`` that records what it was handed."""
    hub = HubStub()
    set_workspace_hubs(client.app, client.root, mcp=hub, lsp=NO_HUB)
    seen: dict[str, Any] = {}

    def fake(messages, model, server_url, emit, sampling=None, **kwargs):
        seen.clear()
        seen.update(kwargs)
        emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
              "tokensEstimated": False})

    monkeypatch.setattr(api_chat, "stream_chat", fake)
    return _Turns(client, hub, seen)


def switch_interaction_off(root: str) -> None:
    """Throw the app's own switch off in the workspace a turn runs on."""
    with workspace.scope(root):
        assert set_externals_enabled({interaction.CONNECTOR_ID: False}) == []


class TestTheOfferedSchema:
    def test_it_is_offered_when_every_gate_is_open(self, turns):
        assert turns.asks() is True
        # The offered schema is the contract's own, not a stub's approximation.
        offered = [d for d in turns.seen["tools"] if d["function"]["name"] == "ask_user"]
        assert offered == [interaction.ASK_USER_TOOL]

    def test_the_question_is_attributed_to_the_interaction_row(self, turns):
        turns.offered()
        assert turns.seen["tool_servers"][interaction.TOOL_NAME] == (
            interaction.CONNECTOR_ID
        )


class TestEachGateWithholdsIt:
    def test_the_switch_off_in_settings_withholds_it(self, turns):
        switch_interaction_off(turns.client.root)
        assert turns.asks() is False

    def test_an_open_hub_gate_never_grants_an_unticked_row(self, turns):
        turns.client.post("/api/agents/add", json={
            "id": "wide-open", "label": "Wide open", "mcpEnable": True,
        })
        switch_interaction_off(turns.client.root)
        assert turns.asks(agentMode="wide-open") is False

    def test_an_agent_with_the_hub_gate_closed_is_not_offered_it(self, turns):
        turns.client.post("/api/agents/add", json={
            "id": "silent", "label": "Silent", "mcpEnable": False,
        })
        assert turns.asks(agentMode="silent") is False

    def test_a_conversation_that_omits_the_row_is_not_offered_it(self, turns):
        assert turns.asks(mcpEnabled=["console"]) is False

    def test_a_lot_turn_is_not_offered_it(self, turns):
        assert turns.asks(fromLot=True) is False

    def test_an_empty_conversation_allowlist_is_not_offered_it(self, turns):
        assert turns.asks(mcpEnabled=[]) is False


class TestTheToolsAreResolvedOnce:
    def test_a_switch_thrown_during_a_turn_changes_only_the_next_one(self, turns,
                                                                    monkeypatch):
        """G4: the question a turn already asked is not retracted by a save."""
        inner = turns.seen

        def saving_stream(messages, model, server_url, emit, sampling=None, **kwargs):
            # A settings save lands while this turn is running.
            switch_interaction_off(turns.client.root)
            inner.clear()
            inner.update(kwargs)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", saving_stream)
        offered = turns.offered()
        assert interaction.TOOL_NAME in offered, "the turn lost its tool mid-flight"
        assert inner["tool_servers"][interaction.TOOL_NAME] == interaction.CONNECTOR_ID
        assert turns.asks() is False, "the next turn should hear the new switch"
