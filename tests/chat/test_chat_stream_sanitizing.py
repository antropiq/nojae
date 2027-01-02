"""Nothing a model streams out reaches the browser raw.

The role tokens are filtered out of the frames as one stream, and the standing
system-message texts that teach about them never leak as instructions.
"""

import threading
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import chat as api_chat
from src.api.routes import config as api_config
from src.api.server import create_app
from src.core import chat as chat_core
from src.core.models import EndpointsConfig
from tests.chat import support
from tests.chat.support import DEFAULT_AGENT, config, sse_events
from tests.conftest import WorkspaceClient, endpoint_stub, workspace_params
from tests.llmkit_fakes import (
    CLOSE_DELIM,
    OPEN_DELIM,
    FakeStream,
    content_chunk,
    finish_chunk,
    reasoning_chunk,
    special_token,
    tool_call_chunk,
)


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


class TestControlTokenNotice:
    """The system message tells the model never to *generate* a raw run.

    The input sanitizer cannot prevent the asked-about-the-tokens cut:
    the model generates a raw run, the serving runtime tokenizes it as a
    single end-of-turn token, and the reply dies mid-sentence reading as
    a clean stop. The prevention that works is a standing chat-turn
    instruction -- this loop's own, appended in core/chat.py and nowhere
    else, so no other prompt carries it.
    """

    def _capture_system(self, monkeypatch, messages, **kwargs):
        seen = {}

        def capture(**kw):
            seen["messages"] = kw["messages"]
            return FakeStream([content_chunk("ok"), finish_chunk("stop")])

        monkeypatch.setattr("src.core.chat.stream_completion", capture)
        events = []
        chat_core.stream_chat(
            messages,
            "model-a",
            "http://server:8080/v1",
            events.append,
            **kwargs,
        )
        return seen["messages"][0]["content"]

    def test_every_turn_carries_the_notice(self, monkeypatch):
        system = self._capture_system(
            monkeypatch, [{"role": "user", "content": "what is im_start ?"}]
        )
        assert "raw delimiter-wrapped form" in system

    def test_a_caller_supplied_system_message_gets_the_notice_too(
        self, monkeypatch
    ):
        system = self._capture_system(
            monkeypatch,
            [
                {"role": "system", "content": "be terse"},
                {"role": "user", "content": "what is im_start ?"},
            ],
        )
        assert system.startswith("be terse")
        assert "raw delimiter-wrapped form" in system

    def test_the_notice_coexists_with_the_tool_notice(self, monkeypatch):
        system = self._capture_system(
            monkeypatch,
            [{"role": "user", "content": "hi"}],
            sysprompt="be terse",
            tools=[{"type": "function", "function": {"name": "read_file"}}],
            tool_executor=lambda name, args: "r",
        )
        assert "browser/console" in system  # TOOL_NOTICE still applied
        assert "raw delimiter-wrapped form" in system

    def test_the_notice_names_the_code_fence_loophole(self, monkeypatch):
        # The recorded break: the model followed the rule in prose -- its
        # reasoning even said so -- then reproduced the raw form inside a
        # fenced template example and was EOG-cut mid-fence. The notice
        # must close that exemption in words the model cannot re-read
        # around.
        system = self._capture_system(
            monkeypatch, [{"role": "user", "content": "what is a chat template?"}]
        )
        assert "code blocks" in system
        assert "no exemption" in system

    def test_the_notice_itself_is_not_a_smuggled_run(self):
        # The guard against the guard becoming the hole: the instruction
        # survives the sanitizer byte for byte, so it never spells the
        # very run it forbids the model from spelling.
        from src.core.chat import CONTROL_TOKEN_NOTICE
        from src.core.llmkit.sanitize import sanitize_content

        assert sanitize_content(CONTROL_TOKEN_NOTICE) == CONTROL_TOKEN_NOTICE


class TestStreamedDisplayIsSanitized:
    """What the panels (and the client's history) see is run-free.

    A token-shaped run arrives split across content deltas, so the
    frames must be filtered as one stream, not per frame: a model asked
    about these tokens must be able to answer without the raw sequence
    ever being painted or stored by the browser.
    """

    def _run_chunks(self, monkeypatch, chunks, **kwargs):
        monkeypatch.setattr(
            "src.core.chat.stream_completion", lambda **kw: FakeStream(chunks)
        )
        events: list[dict[str, Any]] = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}],
            "m",
            "http://s/v1",
            events.append,
            **kwargs,
        )
        return events

    def test_a_run_split_across_answer_chunks_never_reaches_a_token_frame(
        self, monkeypatch
    ):
        events = self._run_chunks(
            monkeypatch,
            [
                content_chunk("It is written "),
                content_chunk(OPEN_DELIM + "im_st"),
                content_chunk("art" + CLOSE_DELIM),
                content_chunk(" in ChatML"),
                finish_chunk("stop"),
            ],
        )
        streamed = "".join(e["text"] for e in events if e["event"] == "token")
        assert streamed == "It is written  in ChatML"
        assert [e for e in events if e["event"] == "done"]

    def test_reasoning_frames_are_filtered_as_one_stream(self, monkeypatch):
        events = self._run_chunks(
            monkeypatch,
            [
                reasoning_chunk("think about "),
                reasoning_chunk(special_token("q")[:4]),
                reasoning_chunk(special_token("q")[4:]),
                reasoning_chunk(" now"),
                finish_chunk("stop"),
            ],
        )
        thought = "".join(
            e["text"] for e in events if e["event"] == "reasoning_delta"
        )
        assert thought == "think about  now"

    def test_a_held_partial_survives_truncation_before_the_error(
        self, monkeypatch
    ):
        # The fragment is kept as streamed AND the benign held partial is
        # flushed before the terminal error frame -- nothing vanishes.
        events = self._run_chunks(
            monkeypatch, [content_chunk("x"), content_chunk(OPEN_DELIM)]
        )
        names = [e["event"] for e in events]
        assert names == ["token", "token", "error"]
        assert events[1]["text"] == OPEN_DELIM

    def test_tool_result_and_call_previews_reach_the_panel_run_free(
        self, monkeypatch
    ):
        streams = [
            FakeStream([
                tool_call_chunk(call_id="c1",
                                name=f"ech{special_token('x')}o",
                                arguments='{"x": 1}'),
                finish_chunk("stop"),
            ]),
            FakeStream([content_chunk("ok"), finish_chunk("stop")]),
        ]
        calls = []

        def fake(**kw):
            calls.append(kw)
            return streams[len(calls) - 1]

        monkeypatch.setattr("src.core.chat.stream_completion", fake)
        events: list[dict[str, Any]] = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}],
            "m",
            "http://s/v1",
            events.append,
            tools=[{"type": "function", "function": {"name": "x"}}],
            tool_executor=lambda name, args: f"result {special_token('s')} done",
        )
        call = next(e for e in events if e["event"] == "tool_call")
        result = next(e for e in events if e["event"] == "tool_result")
        assert call["tool"] == "echo"
        assert result["preview"] == "result  done"

    def test_tool_frames_carry_the_whole_text_beside_the_cut_previews(
        self, monkeypatch
    ):
        streams = [
            FakeStream([
                tool_call_chunk(call_id="c1", name="read_file",
                                arguments='{"path": "a.txt", "note": "' + "x" * 300 + '"}'),
                finish_chunk("stop"),
            ]),
            FakeStream([content_chunk("y" * 900), finish_chunk("stop")]),
        ]
        calls = []

        def fake(**kw):
            calls.append(kw)
            return streams[len(calls) - 1]

        monkeypatch.setattr("src.core.chat.stream_completion", fake)
        events: list[dict[str, Any]] = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi"}],
            "m",
            "http://s/v1",
            events.append,
            tools=[{"type": "function", "function": {"name": "read_file"}}],
            tool_executor=lambda name, args: "y" * 900,
        )
        call = next(e for e in events if e["event"] == "tool_call")
        result = next(e for e in events if e["event"] == "tool_result")
        # The badge's hover stays cut...
        assert call["argsPreview"].endswith("[truncated]")
        assert result["preview"].endswith("[truncated]")
        # ...and the whole text rides along for the panel's copy button.
        assert len(call["args"]) > len(call["argsPreview"])
        assert call["args"] == '{"path": "a.txt", "note": "' + "x" * 300 + '"}'
        assert result["result"] == "y" * 900

    def test_forwards_configured_api_key(self, monkeypatch, tmp_path):
        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            emit({"api_key_seen": api_key, "event": "done", "took": 0.0,
                  "ttft": 0.0, "tokens": 0, "tokensEstimated": False})

        app = create_app()
        monkeypatch.setattr(
            api_config,
            "load_endpoints_config",
            endpoint_stub(
                lambda agent: (
                    EndpointsConfig(
                        serverUrl="http://localhost:8080/v1",
                        apiKey="sk-42",
                        endpoint="model-a",
                    ),
                    None,
                )
            ),
        )
        monkeypatch.setattr(api_chat, "stream_chat", fake)
        with TestClient(app) as test_client:
            response = test_client.post(
                "/api/chat",
                params=workspace_params(tmp_path),
                headers={routes.SESSION_HEADER: str(uuid.uuid4())},
                json={"messages": [{"role": "user", "content": "hi"}],
                      "agentMode": DEFAULT_AGENT},
            )
        assert '"api_key_seen": "sk-42"' in response.text

    def test_agent_instructions_reach_the_chat_call(
        self, client, monkeypatch, tmp_path: Path
    ):
        # The **request's** workspace's AGENTS.md is injected on every request, so
        # a conversation starts knowing that project's conventions (spec §5.6
        # rule 31): the folder is named by the field, not by the process.
        (tmp_path / "AGENTS.md").write_text("# rules\n\nrun pytest first\n", encoding="utf-8")
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["instructions"] = agent_instructions
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        client.post(
            "/api/chat",
            params=workspace_params(tmp_path),
            json={"messages": [{"role": "user", "content": "hi"}]},
        )
        assert seen["instructions"].endswith("run pytest first")
        assert f"project root is {tmp_path}" in seen["instructions"]

    def test_agent_instructions_empty_without_the_file(
        self, client, monkeypatch, tmp_path: Path
    ):
        # No AGENTS.md at the named workspace: the configured prompt stands alone.
        seen = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["instructions"] = agent_instructions
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        client.post(
            "/api/chat",
            params=workspace_params(tmp_path),
            json={"messages": [{"role": "user", "content": "hi"}]},
        )
        assert seen["instructions"] == ""

    @pytest.mark.parametrize("first", ["a", "b"], ids=["a-first", "b-first"])
    def test_two_turns_in_two_workspaces_carry_their_own_instructions(
        self, client, monkeypatch, tmp_path: Path, first: str
    ):
        """Rule 31, stated as the contract it is: the **system message**, twice.

        The seam suite pins the route's kwarg; this runs the real
        :func:`src.core.chat.stream_chat` with only the LLM client stubbed, so
        what is asserted is the system message that would leave the process —
        each turn carrying its own workspace's ``AGENTS.md``, its own project
        root, and **nothing** of the other's. Both request orders are run,
        because "whichever folder was asked about last" is the one failure mode
        a process-wide location used to make unavoidable.
        """
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for name, root in (("ALPHA", alpha), ("BETA", beta)):
            root.mkdir()
            (root / "AGENTS.md").write_text(
                f"# rules of {name}\n\nonly {name} builds with make\n", encoding="utf-8"
            )

        captured: list[dict[str, Any]] = []
        monkeypatch.setattr(api_chat, "stream_chat", chat_core.stream_chat)
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kwargs: captured.append(kwargs) or iter([]),
        )

        order = (alpha, beta) if first == "a" else (beta, alpha)
        for root in order:
            marker = "ALPHA" if root is alpha else "BETA"
            other = "BETA" if root is alpha else "ALPHA"
            response = client.post(
                "/api/chat",
                params=workspace_params(root),
                json={"messages": [{"role": "user", "content": "hi"}]},
            )
            assert response.status_code == 200, response.text
            content = captured[-1]["messages"][0]["content"]
            assert f"# rules of {marker}" in content
            assert f"only {marker} builds with make" in content
            assert f"project root is {root}" in content
            assert other not in content
        assert len(captured) == 2

    def test_error_event_terminates_stream(self, client, monkeypatch):
        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            emit({"event": "error", "message": "boom"})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        frames = sse_events(response.text)
        assert [name for name, _ in frames] == ["error"]

    def test_truncation_flag_survives_the_sse_frame(self, client, monkeypatch):
        # The whole event dict is JSON-serialized into the frame, so the flag
        # the WorkBench view needs to mark the bubble reaches the browser.
        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            emit({"event": "error", "message": "cut short", "truncated": True})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        name, payload = sse_events(response.text)[0]
        assert name == "error"
        assert payload["message"] == "cut short"
        assert payload["truncated"] is True

    @pytest.mark.parametrize(
        "payload",
        [
            {"messages": []},
            {"messages": [{"role": "user", "content": "   "}]},
            {"messages": [{"role": "wizard", "content": "abracadabra"}]},
            {"messages": [{"role": "user"}]},
        ],
    )
    def test_invalid_bodies_return_422(self, client, payload):
        assert client.post("/api/chat", json=payload).status_code == 422

    def test_no_model_configured_returns_400(self, client, monkeypatch):
        monkeypatch.setattr(
            api_config,
            "load_endpoints_config",
            endpoint_stub(lambda agent: (config(None), None)),
        )
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        assert response.status_code == 400


class TestTheTurnResolvesThroughTheStore:
    """D7's switch, end to end through the chat route.

    ``_load_config`` is **not** patched for these cases: which server answers a
    turn is a fact about the store's rows, so the assertions are about what a
    chat request does with them.
    """

    @pytest.fixture
    def store_client(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
        """A real app whose ``stream_chat`` records the connection it was handed."""
        seen: dict[str, Any] = {}

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None,
                 agent_instructions=None, mode_instructions=None, **tools):
            seen.update({"model": model, "server_url": server_url, "api_key": api_key})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        monkeypatch.setattr(routes.turn, "_active_connector_ids", lambda: [])
        monkeypatch.setattr(routes.turn, "_active_server_ids", lambda: [])
        app = create_app()
        with TestClient(app) as test_client:
            # A chat turn names its folder (clws-02); the second tab below shares
            # this app, so it names the same test-owned workspace.
            yield WorkspaceClient(test_client, tmp_path), seen

    @staticmethod
    def _post(client, agent_mode: str = "code"):
        return client.post(
            "/api/chat",
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": agent_mode},
        )

    def test_the_next_turns_server_comes_from_the_agents_model_row(
        self, store_client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """Point the agent at another server's model, and the next turn moves."""
        from src.core import appdb
        from tests.conftest import neutralise_store

        client, seen = store_client
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://first-host/v1", endpoint="first-model",
        )
        assert self._post(client).status_code == 200
        assert seen["server_url"] == "http://first-host/v1"
        assert seen["model"] == "first-model"

        # A **second** server with its own model, written through the routes a
        # user's dialog uses, with the agent's `model_id` pointed at it.
        created = client.post(
            "/api/servers/add",
            json={"name": "Second", "url": "http://second-host/v1", "apiKey": ""},
        )
        server_id = next(
            server["id"] for server in created.json()["servers"]
            if server["name"] == "Second"
        )
        client.post(
            "/api/models/add", json={"serverId": server_id, "name": "second-model"}
        )
        second_model = next(
            model["id"] for server in appdb.load_servers()
            for model in server["models"] if model["name"] == "second-model"
        )
        appdb.connection().execute(
            "UPDATE agents SET model_id = ? WHERE id = 'code'", (second_model,)
        )

        assert self._post(client).status_code == 200
        assert seen["server_url"] == "http://second-host/v1"
        assert seen["model"] == "second-model"

    def test_a_save_inside_the_turn_cannot_split_it(
        self, store_client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """A turn resolves **once, at its start** (D7).

        The stub below rewrites the server row from inside the worker — as mid
        turn as a save can land — and records the connection it was *handed*. The
        row having moved must not reach that argument, which is exactly what
        replaces "refused while a chat reply streams" for these stores (§4.5).
        """
        from src.core import appdb
        from tests.conftest import neutralise_store

        client, seen = store_client
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://before-host/v1", endpoint="before-model",
        )

        seen_list: list[dict[str, Any]] = []

        def saving_stream(messages, model, server_url, emit, sampling=None,
                          cancel_event=None, pause_event=None, api_key="none",
                          sysprompt=None, agent_instructions=None,
                          mode_instructions=None, **tools):
            seen_list.append({"model": model, "server_url": server_url})
            if len(seen_list) == 1:
                appdb.connection().execute(
                    "UPDATE servers SET url = 'http://after-host/v1' "
                    "WHERE url = 'http://before-host/v1'"
                )
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", saving_stream)

        assert self._post(client).status_code == 200
        assert self._post(client).status_code == 200

        # The turn that was streaming answered on the connection it resolved ...
        assert seen_list[0]["server_url"] == "http://before-host/v1"
        # ... and the save was visible to the *next* turn, not that one.
        assert seen_list[1]["server_url"] == "http://after-host/v1"

    def test_an_agent_with_no_model_refuses_with_one_sentence_naming_it(
        self, store_client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """AC-3's server half: the same sentence the app bar and dialog show."""
        from src.config import agent_connection_refusal
        from src.core import appdb
        from tests.conftest import neutralise_store

        client, seen = store_client
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://x/v1", endpoint="m",
            agents_without_model=("code",),
        )

        response = self._post(client)

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert "no model" in detail
        assert appdb.resolve_agent("code")[0]["label"] in detail
        assert detail == agent_connection_refusal(appdb.resolve_agent("code")[0])
        # Nothing streamed: the worker was never handed a connection.
        assert seen == {}

    def test_a_save_from_the_other_tab_cannot_split_the_streaming_turn(
        self, store_client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """§5.5 rule 27, with the *other* tab doing the saving.

        The stored row moves through the store's own route — ``POST
        /api/models/save``, the write a second tab's dialog makes — while this
        tab's reply is mid-stream, and the reply keeps the model it started on.
        That is the whole of "a turn resolves once, at its start": the *other*
        side of the change is what no earlier case covered, and it is the case
        two tabs make reachable.

        The second ``TestClient`` is the second tab: same app, same store, a
        request of its own. Nothing is serialised between the two, which is why
        the turn has to hold its answer rather than re-read the row.
        """
        from src.core import appdb
        from tests.conftest import neutralise_store

        client, _seen = store_client
        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://host/v1", endpoint="model-before",
        )
        model_id = int(appdb.load_servers()[0]["models"][0]["id"])

        started = threading.Event()
        release = threading.Event()
        handed: list[dict[str, Any]] = []

        def slow_stream(messages, model, server_url, emit, sampling=None,
                        cancel_event=None, pause_event=None, api_key="none",
                        sysprompt=None, agent_instructions=None,
                        mode_instructions=None, **tools):
            handed.append({"model": model, "server_url": server_url})
            started.set()
            # Hold the reply open across the other tab's save: a turn that
            # re-read the row would answer with the *new* name here.
            release.wait(timeout=5)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", slow_stream)
        other_tab = TestClient(client.app)

        answered: dict[str, Any] = {}

        def run_turn() -> None:
            # TestClient buffers a whole SSE body before answering, so the turn
            # has to be driven from another thread for the save to land mid-stream.
            answered["response"] = self._post(client)

        worker = threading.Thread(target=run_turn)
        worker.start()
        assert started.wait(timeout=5), "the turn never started"

        saved = other_tab.post(
            "/api/models/save", json={"id": model_id, "name": "model-after"}
        )
        assert saved.status_code == 200, saved.text

        release.set()
        worker.join(timeout=10)

        assert answered["response"].status_code == 200
        # The streaming reply kept the model it started on ...
        assert handed == [{"model": "model-before", "server_url": "http://host/v1"}]
        # ... and the save was a success the *next* turn will see.
        assert appdb.load_servers()[0]["models"][0]["name"] == "model-after"
