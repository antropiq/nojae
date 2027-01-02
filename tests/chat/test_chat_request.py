"""``POST /api/chat`` as the browser sees it: the body, the frames, the guards."""

from pathlib import Path
from typing import Any

import pytest

from src.api.routes import chat as api_chat
from src.core import chat as chat_core
from src.core import endpointretry
from src.core.llmkit import LLMRequestError
from tests.chat import support
from tests.chat.support import (
    PNG_DATA_URL,
    oversized_data_url,
    sse_events,
)
from tests.llmkit_fakes import FakeStream, content_chunk, finish_chunk, special_token


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


class TestChatEndpoint:
    def test_happy_path_streams_frames(self, client, monkeypatch):
        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            emit({"event": "token", "text": "Hel"})
            emit({"event": "token", "text": "lo"})
            emit({"event": "done", "took": 1.0, "ttft": 0.1, "tokens": 3,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        names = [name for name, _ in sse_events(response.text)]
        assert names == ["token", "token", "done"]

    def test_uses_first_configured_model_and_server(self, client, monkeypatch):
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["model"] = model
            seen["server_url"] = server_url
            seen["messages"] = messages
            seen["api_key"] = api_key
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        client.post(
            "/api/chat",
            json={"messages": [
                {"role": "user", "content": "a"},
                {"role": "assistant", "content": "b"},
                {"role": "user", "content": "c"},
            ]},
        )
        assert seen["model"] == "model-a"
        assert seen["server_url"] == "http://localhost:8080/v1"
        assert seen["api_key"] == "none"
        assert [m["role"] for m in seen["messages"]] == ["user", "assistant", "user"]

    def test_multimodal_message_forwarded_as_parts(self, client, monkeypatch):
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["messages"] = messages
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat",
            json={"messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": "describe"},
                    {"type": "image_url", "image_url": {"url": PNG_DATA_URL}},
                ],
            }]},
        )
        assert response.status_code == 200
        content = seen["messages"][0]["content"]
        assert content[0] == {"type": "text", "text": "describe"}
        assert content[1] == {"type": "image_url",
                              "image_url": {"url": PNG_DATA_URL}}

    def test_image_only_message_accepted(self, client, monkeypatch):
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["messages"] = messages
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat",
            json={"messages": [{
                "role": "user",
                "content": [{"type": "image_url",
                             "image_url": {"url": PNG_DATA_URL}}],
            }]},
        )
        assert response.status_code == 200
        assert len(seen["messages"][0]["content"]) == 1

    @pytest.mark.parametrize(
        "parts",
        [
            [],  # empty parts list
            [{"type": "text", "text": "   "}],  # blank text only
            [{"type": "text"}],  # text part without text
            [{"type": "image_url"}],  # image part without image_url
            # Not a data URL
            [{"type": "image_url", "image_url": {"url": "http://x/y.png"}}],
            # Disallowed media type
            [{"type": "image_url", "image_url":
              {"url": "data:image/svg+xml;base64,AAA="}}],
            # Not base64
            [{"type": "image_url", "image_url":
              {"url": "data:image/png;base64,!!!not base64!!!"}}],
            # Over the 10 MB decoded limit
            [{"type": "image_url", "image_url": {"url": oversized_data_url()}}],
        ],
    )
    def test_invalid_multimodal_bodies_return_422(self, client, parts):
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": parts}]}
        )
        assert response.status_code == 422

    def test_assistant_multimodal_content_returns_422(self, client):
        response = client.post(
            "/api/chat",
            json={"messages": [
                {"role": "assistant",
                 "content": [{"type": "text", "text": "hi"}]},
            ]},
        )
        assert response.status_code == 422


class TestChatIncomingSanitization:
    """The incoming door: no delimiter-wrapped control token gets *in*.

    The seam also strips on the way out, but history is re-posted every
    turn and a model asked about these tokens answers with them -- if the
    runs lived inside the app's message objects, they would ride every
    non-seam path (validation, UI state, logging) until the request was
    built. Cleaning at the model boundary removes them once, at entry.
    """

    def _capture(self, monkeypatch) -> dict[str, Any]:
        seen: dict[str, Any] = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["messages"] = messages
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        return seen

    def test_reposted_history_arrives_clean_at_the_core(self, client, monkeypatch):
        # The exact break in the field: an earlier answer *about* these
        # tokens comes back as history and would re-close every later
        # turn; at the boundary it is text again before anything reads it.
        seen = self._capture(monkeypatch)
        response = client.post(
            "/api/chat",
            json={"messages": [
                {"role": "user",
                 "content": f"what is {special_token('im_start')} ?"},
                {"role": "assistant",
                 "content": f"it is written {special_token('im_start')}"},
                {"role": "user", "content": "thanks"},
            ]},
        )
        assert response.status_code == 200
        contents = [m["content"] for m in seen["messages"]]
        assert contents == ["what is  ?", "it is written ", "thanks"]

    def test_multimodal_text_parts_arrive_clean(self, client, monkeypatch):
        seen = self._capture(monkeypatch)
        response = client.post(
            "/api/chat",
            json={"messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": f"a{special_token('evil')}b"},
                    {"type": "image_url", "image_url": {"url": PNG_DATA_URL}},
                ],
            }]},
        )
        assert response.status_code == 200
        assert seen["messages"][0]["content"][0] == {"type": "text", "text": "ab"}

    def test_a_message_of_only_control_tokens_is_refused_not_forwarded(
        self, client, monkeypatch
    ):
        # The sanitized "" must hit the emptiness rule, not reach the
        # model as a blank turn: refusing names the input as the problem.
        self._capture(monkeypatch)
        response = client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": special_token("evil")}]},
        )
        assert response.status_code == 422

    def test_a_blank_assistant_turn_does_not_brick_the_conversation(
        self, client, monkeypatch
    ):
        # The stream filter removed a run-only answer, so the client's
        # history legitimately carries an empty assistant turn. Refusing
        # it would answer every later continuation with a 422 the user
        # cannot clear from the UI -- the brick is worse than the artefact.
        seen = self._capture(monkeypatch)
        response = client.post(
            "/api/chat",
            json={"messages": [
                {"role": "user", "content": f"what is {special_token('evil')} ?"},
                {"role": "assistant", "content": ""},
                {"role": "user", "content": "continue"},
            ]},
        )
        assert response.status_code == 200
        assert [m["content"] for m in seen["messages"]] == [
            "what is  ?", "", "continue",
        ]

    def test_text_part_of_only_control_tokens_alone_is_refused(
        self, client, monkeypatch
    ):
        self._capture(monkeypatch)
        response = client.post(
            "/api/chat",
            json={"messages": [{
                "role": "user",
                "content": [{"type": "text", "text": special_token("evil")}],
            }]},
        )
        assert response.status_code == 422


class TestAWaitRidesTheRoute:
    """The refused-endpoint wait, end to end over the real route.

    The loop's own wait is pinned in ``test_chat_stream.py``; these two cases are
    about the seam between the route and that loop: what the route hands over,
    and that a waited turn still looks like one stream that finished.
    """

    @staticmethod
    def _refused(status: int) -> LLMRequestError:
        """One refused round, built from the seam's error type and its status."""
        return LLMRequestError(
            status=status,
            message="Bad Gateway",
            url="http://server:8080/v1/chat/completions",
        )

    def test_the_route_hands_over_the_accessor_not_its_numbers(
        self, client, monkeypatch
    ):
        """End to end: the browser's turn carries the guard, without a stub in
        the middle knowing about it.

        The route passes the **accessor** (so the keys are read at the decision,
        not at the turn's start) — an ordinary keyword whose value is a callable.
        A stub that spells the parameters out receives it and nothing else about
        the feature changes in its call shape.
        """
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["retry_budget"] = retry_budget
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        assert client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        ).status_code == 200
        # Not a number and not a snapshot of one: the route hands over the
        # accessor itself, which is what makes the keys read at the decision.
        assert seen["retry_budget"] is api_chat.network_fail_budget
        assert callable(seen["retry_budget"])

    def test_a_wait_crosses_the_sse_channel_without_ending_the_stream(
        self, client, monkeypatch
    ):
        """The real loop over the real route: one progress frame, then ``done``.

        ``reconnecting`` rides the browser's channel as an ordinary non-terminal
        frame — the generator must neither stop on it nor swallow it. What the UI
        *does* with it is tasks 05 and 06; here it is enough that a stream which
        waited still looks like one stream that finished.
        """
        calls: list[dict[str, Any]] = []

        def seam(**kw):
            calls.append(dict(kw))
            if len(calls) == 1:
                raise self._refused(502)
            return FakeStream([content_chunk("recovered"), finish_chunk("stop")])

        monkeypatch.setattr("src.core.chat.stream_completion", seam)
        # The real loop this time, so the frames are the ones a browser is sent.
        monkeypatch.setattr(api_chat, "stream_chat", chat_core.stream_chat)
        # A millisecond budget: the wait is real but costs nothing.
        monkeypatch.setattr(
            api_chat, "network_fail_budget",
            lambda: (1, endpointretry.WAIT_SLICE_SECONDS),
        )
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        frames = sse_events(response.text)
        names = [name for name, _payload in frames]
        assert len(calls) == 2
        assert names == ["reconnecting", "token", "done"]
        # The transport forwards the emitted dict as it is, so the ``done``
        # payload a browser reads already carries the turn's wait (task 04) —
        # the one waited second this case's millisecond budget allowed.
        assert frames[-1][1]["waited"] == pytest.approx(endpointretry.WAIT_SLICE_SECONDS)
