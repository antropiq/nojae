"""Pause, and what a cancelled turn leaves behind.

Pause stops a turn at the next chunk boundary; a tab that went away cancels its
own turn and nobody else's.
"""

import json
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import pytest

from src.api import routes
from src.api.routes import chat as api_chat
from src.core import chat as chat_core
from tests.chat import support
from tests.chat.support import model_per_agent, sse_events
from tests.conftest import workspace_params
from tests.llmkit_fakes import FakeStream, content_chunk, finish_chunk, usage_chunk


#: The pause cases post a turn to the folder they name, then Pause the same tab.
#: ``test_chat_turns.py`` owns the pair for the in-flight slot's own cases.
def _session_of(client: Any, session: Any) -> dict[str, str]:
    """The header a call carries: the client's own tab unless one is named."""
    return {routes.SESSION_HEADER: session or getattr(client, "session", None)
            or str(uuid.uuid4())}


def _post_chat(client: Any, root: Path, agent_mode: str, session: Any = None):
    """One streaming request naming ``root``, answering as ``agent_mode``."""
    return client.post(
        "/api/chat",
        params=workspace_params(root),
        headers=_session_of(client, session),
        json={
            "messages": [{"role": "user", "content": "hi"}],
            "agentMode": agent_mode,
        },
    )


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


class TestChatPauseEndpoint:
    """``POST /api/chat/pause`` arms the flag of the one in-flight reply."""

    def test_no_reply_streaming_returns_409(self, client, tmp_path: Path):
        response = client.post("/api/chat/pause")
        assert response.status_code == 409
        detail = response.json()["detail"]
        assert "No chat reply is streaming" in detail
        # The answer is a fact about **this** folder: the workspace is named, so
        # a second tab's reply can never make this sentence read as global.
        assert str(tmp_path) in detail

    def test_pause_arms_the_flag_and_the_stream_ends_on_pause_ack(
        self, client, monkeypatch
    ):
        seen = {}
        started = threading.Event()
        released = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            seen["pause_event"] = pause_event
            started.set()
            # The route always hands the stream a flag; the default None only
            # exists so other fakes can omit it.
            assert pause_event is not None
            # Stands in for the core: the flag is what the real loop checks.
            while not pause_event.is_set():
                time.sleep(0.01)
            # Hold the reply open across both pause calls: the second one must
            # still see the handle, so no ack may go out before it landed.
            released.wait(timeout=5)
            emit({"event": "token", "text": "partial"})
            emit({"event": "usage", "tokens": 3, "decode": 0.2,
                  "contextTokens": 12, "contextEstimated": False})
            emit({"event": "pause_ack", "partial": True})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        def arm_pause():
            # The TestClient buffers a whole SSE body before returning, so the
            # reply below only ends once the flag is armed: the POST has to come
            # from another thread, exactly as it does in the browser.
            started.wait(timeout=5)
            arm_pause.results["first"] = client.post("/api/chat/pause")
            arm_pause.results["again"] = client.post("/api/chat/pause")
            released.set()

        arm_pause.results = {}
        poster = threading.Thread(target=arm_pause)
        poster.start()
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        poster.join(timeout=5)

        assert seen["pause_event"] is not None
        first = arm_pause.results["first"]
        assert first.status_code == 200
        assert first.json() == {"paused": "requested"}
        # Idempotent: a second call while the ack is pending says so.
        again = arm_pause.results["again"]
        assert again.status_code == 200
        assert again.json() == {"paused": "pending"}
        names = [name for name, _data in sse_events(response.text)]
        assert names == ["token", "usage", "pause_ack"]

    def test_handle_is_retired_once_the_reply_ended(self, client, monkeypatch):
        def fake(messages, model, server_url, emit, sampling=None, cancel_event=None,
                 pause_event=None, api_key="none", sysprompt=None, retry_budget=None,
                 agent_instructions=None, mode_instructions=None,
                 skills_instructions=None, tools=None, tool_executor=None,
                 tool_servers=None):
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        response = client.post(
            "/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}
        )
        assert response.status_code == 200
        assert [name for name, _ in sse_events(response.text)] == ["done"]
        assert client.post("/api/chat/pause").status_code == 409


class _CancelAwareStream(FakeStream):
    """An upstream that waits for the route's cancel flag, then yields once more.

    ``stream_chat`` checks the flag at the top of every chunk, so the chunk
    pulled after the client went away is what makes it call ``close()`` — the
    upstream half of "the turn is cancelled". ``more_after_gate`` models a reply
    that still had content to send ("between two frames"); ``False`` models one
    whose last content chunk had already gone ("after the last content chunk").
    Either way the terminal frame never leaves.
    """

    def __init__(self, holder: dict[str, Any], more_after_gate: bool) -> None:
        super().__init__([])
        self.holder = holder
        self.more_after_gate = more_after_gate
        self.closed_event = threading.Event()

    def __iter__(self):
        yield content_chunk("PARTIAL-DISCONNECTED-TOKEN ")
        cancel = self.holder["cancel"]
        assert cancel.wait(timeout=10), "the route never set its cancel flag"
        if self.more_after_gate:
            yield content_chunk("NEVER-DELIVERED ")
        yield finish_chunk("stop")

    def close(self) -> None:
        super().close()
        self.closed_event.set()


class _ReleasableStream(FakeStream):
    """A second reply held open until the test releases it."""

    def __init__(self, chunks, release: threading.Event, started: threading.Event) -> None:
        super().__init__(chunks)
        self.release = release
        self.started = started

    def __iter__(self):
        self.started.set()
        assert self.release.wait(timeout=10), "the second reply was never released"
        yield from super().__iter__()


class TestAClosedTabCancelsItsOwnTurnOnly:
    """D10 at the route: a vanished client cancels its turn, nobody else's.

    The behaviour already existed in the SSE generator's ``finally``; what these
    cases prove is that the per-workspace slot did not weaken it. A second
    workspace's reply is held open across the disconnect and then has to finish
    normally — the same pair of facts spec §5.3 rule 18 asks for.
    """

    @pytest.mark.parametrize(
        "more_after_gate",
        [True, False],
        ids=["between-two-frames", "after-last-content"],
    )
    def test_a_disconnect_cancels_only_that_workspace(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
        more_after_gate: bool,
    ):
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        holders: dict[str, dict[str, Any]] = {
            "model-chat": {},
            "model-code": {},
        }
        streams: dict[str, Any] = {}
        beta_started = threading.Event()
        release_beta = threading.Event()

        def completion(**kwargs):
            model = kwargs["model"]
            if model == "model-chat":
                stream = _CancelAwareStream(
                    holders[model], more_after_gate=more_after_gate
                )
            else:
                stream = _ReleasableStream(
                    [content_chunk("BETA-ANSWER"), finish_chunk("stop")],
                    release=release_beta,
                    started=beta_started,
                )
            streams[model] = stream
            return stream

        def captured(messages, model, server_url, emit, sampling=None, **kwargs):
            holders[model]["cancel"] = kwargs.get("cancel_event")
            return chat_core.stream_chat(
                messages, model, server_url, emit, sampling, **kwargs
            )

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", captured)
        monkeypatch.setattr("src.core.chat.stream_completion", completion)

        answered: dict[str, Any] = {}

        def run_beta() -> None:
            try:
                answered["beta"] = _post_chat(client, beta, "code")
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                answered["error"] = exc

        beta_thread = threading.Thread(target=run_beta)
        beta_thread.start()
        assert beta_started.wait(timeout=10), (
            "B's turn never started: "
            f"{answered.get('beta').text if 'beta' in answered else answered!r}"
        )

        # A's client reads one frame, then goes away between this frame and the
        # next one (or after the last content chunk, for the other id).
        with client.stream(
            "POST",
            "/api/chat",
            params=workspace_params(alpha),
            headers=_session_of(client, None),
            json={
                "messages": [{"role": "user", "content": "hi"}],
                "agentMode": "chat",
            },
        ) as response:
            assert response.status_code == 200
            for line in response.iter_lines():
                if line.startswith("data: "):
                    payload = json.loads(line[len("data: "):])
                    if payload.get("event") == "token":
                        break

        alpha_stream = streams["model-chat"]
        assert alpha_stream.closed_event.wait(timeout=10), (
            "the worker's upstream stream was never closed"
        )
        cancel = holders["model-chat"]["cancel"]
        assert cancel is not None
        assert cancel.is_set(), "the disconnect did not arm the turn's cancel flag"
        assert alpha_stream.close_calls >= 1
        # B is untouched: still streaming, and no terminal frame yet.
        assert release_beta.is_set() is False
        assert beta_thread.is_alive()

        release_beta.set()
        beta_thread.join(timeout=15)
        assert beta_thread.is_alive() is False
        beta_frames = sse_events(answered["beta"].text)
        assert [name for name, _p in beta_frames] == ["token", "done"]
        assert beta_frames[0][1]["text"] == "BETA-ANSWER"

        # The partial reply was kept nowhere: no chat/transcript table exists,
        # and no file in the workspace carries the fragment. The composer's buffer
        # of sent messages is not one — it holds what was asked, never a reply.
        from src.core import appdb

        tables = {
            row[0].lower()
            for row in appdb.connection().execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            )
        } - {"sent_messages"}
        assert not any(
            word in table
            for table in tables
            for word in ("chat", "message", "conversation", "transcript")
        ), tables
        for path in alpha.rglob("*"):
            if not path.is_file():
                continue
            try:
                text = path.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            assert "PARTIAL-DISCONNECTED-TOKEN" not in text, path
            assert "NEVER-DELIVERED" not in text, path


class TestStreamChatPause:
    """``pause_event`` interrupts a reply without throwing its context away.

    The ack must be terminal and unambiguous (no ``done``, no ``error``, no
    truncation frame — the pause itself closed the stream, so no finish_reason
    was ever expected), and it must carry the exact usage of the partial turn.
    """

    def _run(self, monkeypatch, generator, **kwargs):
        monkeypatch.setattr("src.core.chat.stream_completion", lambda **kw: generator)
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi?"}],
            "model-a",
            "http://server:8080/v1",
            events.append,
            **kwargs,
        )
        return events

    def test_paused_reply_ends_on_pause_ack(self, monkeypatch):
        pause = threading.Event()
        pause.set()
        events = self._run(
            monkeypatch,
            FakeStream([content_chunk("half an "), content_chunk("answer")]),
            pause_event=pause,
        )
        names = [e["event"] for e in events]
        # Nothing streamed (the flag was armed before the first chunk), but the
        # ack is still terminal and preceded by the usage frame.
        assert names == ["usage", "pause_ack"]
        assert events[-1]["partial"] is True
        assert "done" not in names and "error" not in names

    def test_pause_is_never_reported_as_a_truncation(self, monkeypatch):
        pause = threading.Event()
        pause.set()
        events = self._run(
            monkeypatch,
            FakeStream([content_chunk("partial")]),
            pause_event=pause,
        )
        assert not [e for e in events if e["event"] == "error"]
        assert not [e for e in events if e.get("truncated")]

    def test_pause_closes_the_upstream_stream(self, monkeypatch):
        pause = threading.Event()
        pause.set()
        stream = FakeStream([content_chunk("x")])
        self._run(monkeypatch, stream, pause_event=pause)
        assert stream.closed

    def test_pause_mid_stream_keeps_only_the_tokens_so_far(self, monkeypatch):
        # The check is per chunk: a flag armed after N chunks must stop the
        # loop there, not at the end of the stream.
        pause = threading.Event()

        def gen():
            for i in range(10):
                if i == 3:
                    pause.set()
                yield content_chunk(f"t{i}")

        events = self._run(monkeypatch, gen(), pause_event=pause)
        tokens = [e["text"] for e in events if e["event"] == "token"]
        assert tokens == ["t0", "t1", "t2"]
        assert events[-1]["event"] == "pause_ack"

    def test_partial_tokens_then_usage_then_the_ack(self, monkeypatch):
        # The flag is armed after the server's usage chunk: what streamed so
        # far is kept, the usage frame carries the exact cumulative figures,
        # and the ack terminates the reply (the chunk after the flag is gone).
        pause = threading.Event()

        def gen():
            yield content_chunk("par")
            yield usage_chunk(prompt=40, completion=8, total=48)
            pause.set()
            yield content_chunk("tially-streamed-but-skipped")

        events = self._run(monkeypatch, gen(), pause_event=pause)
        names = [e["event"] for e in events]
        assert names == ["token", "usage", "pause_ack"]
        usage = events[1]
        assert usage["tokens"] == 8
        assert usage["contextTokens"] == 48
        assert usage["contextEstimated"] is False
        assert not [e for e in events if e.get("text", "").startswith("tially")]

    class DrainThenArm:
        """A stream that arms ``event`` only once its chunks are all delivered.

        ``saw_finish_reason`` is delegated to the double underneath, so the race
        below is judged on what the stream really carried rather than on an
        attribute a stub declared up front.
        """

        def __init__(self, stream, event):
            self._stream = stream
            self._event = event

        def __iter__(self):
            yield from self._stream
            self._event.set()

        @property
        def saw_finish_reason(self):
            return self._stream.saw_finish_reason

        @property
        def closed(self):
            return self._stream.closed

        def close(self):
            self._stream.close()

    def test_flag_armed_after_the_last_chunk_still_ends_on_done(self, monkeypatch):
        # The race: the round streamed to its end with a real finish_reason and
        # the flag was armed only after that last chunk. The reply is complete,
        # so `done` wins — a round that carries its finish_reason was never
        # interrupted, whatever the flag says afterwards.
        pause = threading.Event()
        stream = self.DrainThenArm(
            FakeStream([content_chunk("whole answer"), finish_chunk("stop")]), pause
        )
        events = self._run(monkeypatch, stream, pause_event=pause)
        names = [e["event"] for e in events]
        assert names == ["token", "done"]

    def test_cancel_wins_over_a_pause_on_the_same_chunk(self, monkeypatch):
        # Stop after Pause: the client is gone, so nothing may be emitted —
        # the cancel check comes first at every pause site.
        cancel = threading.Event()
        cancel.set()
        pause = threading.Event()
        pause.set()
        stream = FakeStream([content_chunk("x")])
        events = self._run(
            monkeypatch, stream, cancel_event=cancel, pause_event=pause
        )
        assert events == []
        assert stream.closed

    def test_pause_while_tool_calls_stream_never_runs_them(self, monkeypatch):
        # The dangerous shape: tool-call arguments only half-streamed, so
        # executing them would feed the model invalid JSON of its own cutting.
        executed = []
        pause = threading.Event()

        def gen():
            yield {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call-1",
                                    "function": {
                                        "name": "execute_command",
                                        "arguments": '{"command": "ls',
                                    },
                                }
                            ]
                        }
                    }
                ]
            }
            pause.set()
            yield content_chunk("must not stream")

        events = self._run(
            monkeypatch,
            gen(),
            pause_event=pause,
            tools=[{"type": "function", "function": {"name": "execute_command"}}],
            tool_executor=lambda name, args: executed.append(name) or "ok",
        )
        assert executed == []
        assert not [e for e in events if e["event"] == "tool_call"]
        assert events[-1]["event"] == "pause_ack"

    def test_pause_asked_during_a_tool_run_ends_between_rounds(self, monkeypatch):
        # A running tool is allowed to finish (its `tool_result` still lands,
        # so the badge never sticks on "running"), and the next round is never
        # started. No extra `usage` frame: this round's figures went out as the
        # pre-tool one.
        pause = threading.Event()

        def executor(name, args):
            pause.set()
            return "done"

        chunks_round_one = [
            {
                "choices": [
                    {
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call-1",
                                    "function": {
                                        "name": "execute_command",
                                        "arguments": '{"command": "ls"}',
                                    },
                                }
                            ]
                        }
                    }
                ]
            },
            usage_chunk(prompt=10, completion=4, total=14),
        ]

        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kw: FakeStream(
                [*chunks_round_one, finish_chunk("tool_calls")]
            ),
        )
        events = []
        chat_core.stream_chat(
            [{"role": "user", "content": "hi?"}],
            "model-a",
            "http://server:8080/v1",
            events.append,
            pause_event=pause,
            tools=[{"type": "function", "function": {"name": "execute_command"}}],
            tool_executor=executor,
        )
        names = [e["event"] for e in events]
        # `usage` precedes the tool badges (it is emitted as soon as that
        # round stops generating), and the ack is the only terminal frame.
        assert names == ["usage", "tool_call", "tool_result", "pause_ack"]
