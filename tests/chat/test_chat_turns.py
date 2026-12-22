"""Two conversations, two workspaces, one tab: the route's in-flight slot."""

import threading
import time
import uuid
from pathlib import Path
from typing import Any

import pytest

from src.api import routes
from src.api.routes import chat as api_chat
from src.core.messages import render
from tests.chat import support
from tests.chat.support import model_per_agent, sse_events
from tests.conftest import workspace_params


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)

#: Sent as the header value to post a chat turn **without** one.
NO_SESSION = object()


def _session_of(client: Any, session: Any) -> dict[str, str]:
    """The header a call carries: the client's own tab unless one is named.

    ``NO_SESSION`` is the one request that names no tab at all, which is the
    case the refusal is about.
    """
    if session is NO_SESSION:
        return {}
    return {routes.SESSION_HEADER: session or getattr(client, "session", None)
            or str(uuid.uuid4())}


def _post_chat(client: Any, root: Path, agent_mode: str, session: Any = None):
    """One streaming request naming ``root``, answering as ``agent_mode``.

    ``session`` is the tab's ``nojae-session-id`` header; omitted, it is the
    client's own tab, so two calls are two turns of one tab.
    """
    return client.post(
        "/api/chat",
        params=workspace_params(root),
        headers=_session_of(client, session),
        json={
            "messages": [{"role": "user", "content": "hi"}],
            "agentMode": agent_mode,
        },
    )


def _pause(client: Any, root: Path, session: Any = None):
    """One Pause naming ``root`` for ``session``: the client's own tab by default."""
    return client.post(
        "/api/chat/pause",
        params=workspace_params(root),
        headers=_session_of(client, session),
    )


class TestTwoTurnsAtOnce:
    """Spec §5.3 rules 15-16: two conversations, two workspaces, no queue.

    The in-flight slot became per workspace in clws-04; this class is the
    contract that keeps it that way. Every stream is the existing stubbed
    shape — no test reaches a model endpoint — and the barriers prove the two
    workers really overlap rather than merely both finishing.
    """

    def test_two_workspaces_stream_at_once_each_on_its_own_model(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        both_streaming = threading.Barrier(2, timeout=10)
        models: list[str] = []

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            models.append(model)
            # Both workers have to be inside the turn at the same moment: a
            # serialised app breaks this barrier and the reply becomes an error.
            both_streaming.wait()
            for index in range(3):
                emit({"event": "token", "text": f"{model}:{index}"})
                time.sleep(0.01)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 3,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, root: Path, mode: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        threads = [
            threading.Thread(target=run, args=("a", alpha, "chat")),
            threading.Thread(target=run, args=("b", beta, "code")),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=15)

        assert not errors, errors
        assert set(results) == {"a", "b"}
        for label in ("a", "b"):
            assert results[label].status_code == 200, results[label].text
        assert sorted(models) == ["model-chat", "model-code"], (
            "the two turns did not both reach their own agent's model"
        )

        for label, own, other in (
            ("a", "model-chat", "model-code"),
            ("b", "model-code", "model-chat"),
        ):
            frames = sse_events(results[label].text)
            names = [name for name, _payload in frames]
            assert names[-1] == "done", (label, results[label].text)
            text = "".join(
                payload.get("text", "")
                for name, payload in frames
                if name == "token"
            )
            assert f"{own}:0" in text
            assert other not in text, (
                f"{label}'s stream carried frames from the other workspace"
            )

    def test_pause_reaches_only_its_own_workspace(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        alpha_started = threading.Event()
        beta_started = threading.Event()
        alpha_acked = threading.Event()
        release_beta = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            if model == "model-chat":
                assert pause_event is not None
                alpha_started.set()
                while not pause_event.is_set():
                    time.sleep(0.01)
                emit({"event": "token", "text": "alpha-partial"})
                emit({"event": "pause_ack", "partial": True})
                alpha_acked.set()
                return
            beta_started.set()
            # Held open across A's pause: if Pause reached this turn it would
            # never reach `done`.
            assert release_beta.wait(timeout=10)
            emit({"event": "token", "text": "beta-answer"})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 2,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, root: Path, mode: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        alpha_thread = threading.Thread(target=run, args=("a", alpha, "chat"))
        beta_thread = threading.Thread(target=run, args=("b", beta, "code"))
        alpha_thread.start()
        beta_thread.start()

        assert alpha_started.wait(timeout=10), "A's turn never started"
        assert beta_started.wait(timeout=10), "B's turn never started"

        paused = client.post(
            "/api/chat/pause", params=workspace_params(alpha)
        )
        assert paused.status_code == 200, paused.text
        assert paused.json() == {"paused": "requested"}
        assert alpha_acked.wait(timeout=10), "A's pause_ack never arrived"
        # B is still held open, so A's pause neither ended nor armed B's turn.
        assert not release_beta.is_set()

        release_beta.set()
        alpha_thread.join(timeout=15)
        beta_thread.join(timeout=15)

        assert not errors, errors
        assert [name for name, _p in sse_events(results["a"].text)] == [
            "token", "pause_ack",
        ]
        beta_frames = sse_events(results["b"].text)
        assert [name for name, _p in beta_frames] == ["token", "done"]
        assert beta_frames[0][1]["text"] == "beta-answer"

    def test_a_pause_on_a_quiet_workspace_409s_while_another_streams(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """Rule 15's other half: a quiet folder is not the busy tab's folder."""
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        started = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            started.set()
            assert release.wait(timeout=10)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        answered: dict[str, Any] = {}

        def run_beta() -> None:
            answered["beta"] = _post_chat(client, beta, "code")

        thread = threading.Thread(target=run_beta)
        thread.start()
        assert started.wait(timeout=10), "B's turn never started"

        refused = client.post(
            "/api/chat/pause",
            params=workspace_params(alpha),
            headers={"nojae-session-id": client.session, "Accept-Language": "fr"},
        )
        assert refused.status_code == 409, refused.text
        detail = refused.json()["detail"]
        # Acceptance 1 on this refusal: the folder is a parameter, the frame
        # around it is the catalogue's, in the language the request asked for.
        assert detail == render("chat.no_reply", {"root": str(alpha.resolve())}, "fr")
        assert str(beta.resolve()) not in detail

        release.set()
        thread.join(timeout=15)
        assert thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["beta"].text)] == ["done"]

    def test_a_write_lands_on_both_workspaces_while_one_streams(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """A reply in flight is not a write lock, on its folder or on a peer's."""
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        started = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            started.set()
            assert release.wait(timeout=10)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        answered: dict[str, Any] = {}

        def run_alpha() -> None:
            answered["alpha"] = _post_chat(client, alpha, "chat")

        thread = threading.Thread(target=run_alpha)
        thread.start()
        assert started.wait(timeout=10), "A's turn never started"

        # The other workspace's write is a peer's, not a guest's.
        written = client.post(
            "/api/fs/create",
            params=workspace_params(beta),
            json={"path": "b.txt", "dir": False},
        )
        assert written.status_code == 200, written.text
        assert (beta / "b.txt").is_file()

        # The same write against the streaming workspace lands too.
        landed = client.post(
            "/api/fs/create",
            params=workspace_params(alpha),
            json={"path": "a.txt", "dir": False},
        )
        assert landed.status_code == 200, landed.text
        assert (alpha / "a.txt").is_file()

        release.set()
        thread.join(timeout=15)
        assert [name for name, _p in sse_events(answered["alpha"].text)] == ["done"]

    def test_two_overlapping_replies_are_each_pauseable_and_a_third_folder_stays_free(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """Two replies in flight at once, each pauseable on its own folder.

        The point is the **overlap**: both workers are inside their turn together
        and the routes answer about the folder each request named while they are.
        Nothing here looks at the bookkeeping itself.
        """
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        gamma = tmp_path / "gamma"
        for root in (alpha, beta, gamma):
            root.mkdir()

        alpha_streaming = threading.Event()
        beta_streaming = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            assert pause_event is not None
            if model == "model-chat":
                alpha_streaming.set()
                while not pause_event.is_set():
                    time.sleep(0.01)
                emit({"event": "token", "text": "alpha-partial"})
                emit({"event": "pause_ack", "partial": True})
                return
            beta_streaming.set()
            while not pause_event.is_set():
                time.sleep(0.01)
            emit({"event": "token", "text": "beta-partial"})
            emit({"event": "pause_ack", "partial": True})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, root: Path, mode: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        alpha_thread = threading.Thread(target=run, args=("a", alpha, "chat"))
        beta_thread = threading.Thread(target=run, args=("b", beta, "code"))
        alpha_thread.start()
        beta_thread.start()

        assert alpha_streaming.wait(timeout=10), "A's turn never started"
        assert beta_streaming.wait(timeout=10), "B's turn never started"

        # A third folder has no reply, so its write is nobody's to refuse.
        written = client.post(
            "/api/fs/create",
            params=workspace_params(gamma),
            json={"path": "g.txt", "dir": False},
        )
        assert written.status_code == 200, written.text

        for root in (alpha, beta):
            paused = client.post("/api/chat/pause", params=workspace_params(root))
            assert paused.status_code == 200, paused.text
            assert paused.json() == {"paused": "requested"}

        alpha_thread.join(timeout=15)
        beta_thread.join(timeout=15)

        assert not errors, errors
        assert alpha_thread.is_alive() is False
        assert beta_thread.is_alive() is False
        assert [name for name, _p in sse_events(results["a"].text)] == [
            "token", "pause_ack",
        ]
        assert [name for name, _p in sse_events(results["b"].text)] == [
            "token", "pause_ack",
        ]

    def test_a_finished_reply_leaves_the_folder_free_for_the_next_one(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """A reply's retirement clears its own slot, so the folder is free again.

        The first turn ends and its ``finally`` retires the handle; the second
        turn on that same folder is then accepted, and it is the one Pause
        reaches.
        """
        root = tmp_path / "shared"
        root.mkdir()

        started: list[threading.Event] = []
        released: list[threading.Event] = []
        seen_lock = threading.Lock()

        def await_start(index: int) -> None:
            # The handle is published from the worker, so the caller waits for it.
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                with seen_lock:
                    if len(started) > index:
                        return
                time.sleep(0.01)
            raise AssertionError("the reply never started")

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            mine = threading.Event()
            go = threading.Event()
            with seen_lock:
                started.append(mine)
                released.append(go)
                ordinal = len(started)
            mine.set()
            assert go.wait(timeout=10), "the reply was never released"
            if ordinal == 2:
                assert pause_event is not None
                assert pause_event.wait(timeout=10), "Pause never reached the reply"
                emit({"event": "token", "text": "second-partial"})
                emit({"event": "pause_ack", "partial": True})
                return
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        answered: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str) -> None:
            try:
                answered[label] = _post_chat(client, root, "chat")
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        first_thread = threading.Thread(target=run, args=("first",))
        first_thread.start()
        await_start(0)
        released[0].set()
        first_thread.join(timeout=15)
        assert not errors, errors
        assert [name for name, _p in sse_events(answered["first"].text)] == ["done"]
        # Its slot went with it: nothing is pauseable on this folder now.
        assert client.post(
            "/api/chat/pause", params=workspace_params(root)
        ).status_code == 409

        second_thread = threading.Thread(target=run, args=("second",))
        second_thread.start()
        await_start(1)

        paused = client.post("/api/chat/pause", params=workspace_params(root))
        assert paused.status_code == 200, paused.text
        assert paused.json() == {"paused": "requested"}

        released[1].set()
        second_thread.join(timeout=15)
        assert not errors, errors
        assert second_thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["second"].text)] == [
            "token", "pause_ack",
        ]


class TestOneReplyPerTab:
    """One reply per tab per folder: the slot is the pair (folder, session).

    Two sessions on one folder each hold a reply; the same session's second post
    is refused in a sentence about **this tab**; and Pause addresses the pair,
    so it never reaches a sibling's reply.
    """

    def test_a_second_reply_from_the_same_session_is_refused_naming_this_tab(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        root = tmp_path / "alpha"
        root.mkdir()
        session = str(uuid.uuid4())

        started = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            assert pause_event is not None
            started.set()
            assert release.wait(timeout=10), "the first reply was never released"
            assert pause_event.is_set(), "Pause did not reach the first reply"
            emit({"event": "token", "text": "first-partial"})
            emit({"event": "pause_ack", "partial": True})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        answered: dict[str, Any] = {}

        def run_first() -> None:
            answered["first"] = _post_chat(client, root, "chat", session)

        thread = threading.Thread(target=run_first)
        thread.start()
        assert started.wait(timeout=10), "the first reply never started"

        refused = _post_chat(client, root, "code", session)
        assert refused.status_code == 409, refused.text
        detail = refused.json()["detail"]
        # The sentence is about this tab's own reply, never about the folder
        # being busy: a sibling tab would be accepted right here.
        assert "this tab" in detail
        assert str(root.resolve()) in detail

        paused = _pause(client, root, session)
        assert paused.status_code == 200, paused.text
        assert paused.json() == {"paused": "requested"}
        release.set()
        thread.join(timeout=15)
        assert thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["first"].text)] == [
            "token", "pause_ack",
        ]

    def test_two_sessions_on_one_folder_both_stream(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The folder is not the constraint: two pairs, two replies, no queue."""
        root = tmp_path / "alpha"
        root.mkdir()

        both_streaming = threading.Barrier(2, timeout=10)

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            # A serialised app breaks this barrier and both replies become errors.
            both_streaming.wait()
            emit({"event": "token", "text": model})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, mode: str, session: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode, session)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        threads = [
            threading.Thread(target=run, args=("a", "chat", str(uuid.uuid4()))),
            threading.Thread(target=run, args=("b", "code", str(uuid.uuid4()))),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=20)
            assert thread.is_alive() is False

        assert not errors, errors
        for label in ("a", "b"):
            assert results[label].status_code == 200, results[label].text
            assert [name for name, _p in sse_events(results[label].text)] == [
                "token", "done",
            ]
        # Each turn ran on its own agent's model: two conversations, not one.
        assert "model-chat" in results["a"].text
        assert "model-code" in results["b"].text

    def test_pause_reaches_only_the_session_that_asked(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """Two replies on one folder, one Pause: the sibling finishes whole."""
        root = tmp_path / "alpha"
        root.mkdir()
        session_paused = str(uuid.uuid4())
        session_whole = str(uuid.uuid4())

        both_started = threading.Barrier(2, timeout=10)
        streaming = threading.Event()
        released = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            both_started.wait()
            streaming.set()
            assert released.wait(timeout=10), "the replies were never released"
            assert pause_event is not None
            if model == "model-code":
                assert pause_event.wait(timeout=10), "Pause never reached its reply"
                emit({"event": "token", "text": "paused-partial"})
                emit({"event": "pause_ack", "partial": True})
                return
            assert not pause_event.is_set(), "Pause reached a sibling's reply"
            emit({"event": "token", "text": "whole"})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, mode: str, session: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode, session)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        threads = {
            "paused": threading.Thread(
                target=run, args=("paused", "code", session_paused)
            ),
            "whole": threading.Thread(
                target=run, args=("whole", "chat", session_whole)
            ),
        }
        for thread in threads.values():
            thread.start()

        # Both slots are held before the Pause asks: a claim lands before the
        # worker starts, but the pair has to be streaming to be addressable.
        assert streaming.wait(timeout=10), "the two replies never streamed"
        paused = _pause(client, root, session_paused)
        assert paused.status_code == 200, paused.text
        released.set()
        for thread in threads.values():
            thread.join(timeout=20)
            assert thread.is_alive() is False

        assert not errors, errors
        assert [name for name, _p in sse_events(results["paused"].text)] == [
            "token", "pause_ack",
        ]
        assert [name for name, _p in sse_events(results["whole"].text)] == [
            "token", "done",
        ]

    def test_a_pause_for_a_pair_that_holds_nothing_is_refused_and_stops_nothing(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        root = tmp_path / "alpha"
        root.mkdir()
        streaming = str(uuid.uuid4())
        sibling = str(uuid.uuid4())

        started = threading.Event()
        released = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            started.set()
            assert released.wait(timeout=10), "the reply was never released"
            assert pause_event is not None
            assert pause_event.is_set(), "the sibling's Pause stopped this reply"
            emit({"event": "token", "text": "paused-partial"})
            emit({"event": "pause_ack", "partial": True})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        answered: dict[str, Any] = {}

        def run() -> None:
            answered["reply"] = _post_chat(client, root, "chat", streaming)

        thread = threading.Thread(target=run)
        thread.start()
        assert started.wait(timeout=10), "the reply never started"

        refused = _pause(client, root, sibling)
        assert refused.status_code == 409, refused.text
        assert str(root.resolve()) in refused.json()["detail"]

        # That same reply is still going, and its own tab's Pause reaches it.
        assert _pause(client, root, streaming).status_code == 200
        released.set()
        thread.join(timeout=15)
        assert thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["reply"].text)] == [
            "token", "pause_ack",
        ]

    def test_the_seam_and_the_mode_answer_before_the_header(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """A request wrong about both the folder and the header hears the seam."""
        root = tmp_path / "alpha"
        root.mkdir()
        started = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            started.set()
            assert release.wait(timeout=10), "the reply was never released"
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        answered: dict[str, Any] = {}

        def run() -> None:
            answered["reply"] = _post_chat(client, root, "chat", str(uuid.uuid4()))

        thread = threading.Thread(target=run)
        thread.start()
        assert started.wait(timeout=10), "the reply never started"

        missing = _post_chat(client, tmp_path / "no-such-project", "chat", "garbled")
        assert missing.status_code == 422, missing.text
        assert "nojae-session-id" not in str(missing.json()["detail"])
        unknown = _post_chat(client, root, "nope", "garbled")
        assert unknown.status_code == 422, unknown.text
        assert "'nope'" in unknown.json()["detail"]

        release.set()
        thread.join(timeout=15)
        assert [name for name, _p in sse_events(answered["reply"].text)] == ["done"]

    def test_a_finished_reply_frees_only_its_own_session(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """One pair's end leaves the sibling's slot held."""
        root = tmp_path / "alpha"
        root.mkdir()
        finished = str(uuid.uuid4())
        streaming = str(uuid.uuid4())

        started = threading.Event()
        released = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            if model == "model-chat":
                emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                      "tokensEstimated": False})
                return
            started.set()
            assert released.wait(timeout=10), "the reply was never released"
            assert pause_event is not None
            assert pause_event.is_set(), "the sibling's Pause stopped this reply"
            emit({"event": "token", "text": "paused-partial"})
            emit({"event": "pause_ack", "partial": True})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        assert _post_chat(client, root, "chat", finished).status_code == 200
        answered: dict[str, Any] = {}

        def run() -> None:
            answered["reply"] = _post_chat(client, root, "code", streaming)

        thread = threading.Thread(target=run)
        thread.start()
        assert started.wait(timeout=10), "the second reply never started"

        # The finished pair is free again, the streaming one is not.
        assert _pause(client, root, finished).status_code == 409
        assert _pause(client, root, streaming).status_code == 200
        released.set()
        thread.join(timeout=15)
        assert thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["reply"].text)] == [
            "token", "pause_ack",
        ]


class TestTheHeaderIsRequired:
    """The tab's session is required: one addressing rule, never two.

    A chat POST or a Pause POST that names no tab is refused 422 naming the
    header, and the refused request owns nothing — no turn, no pause handle, no
    hub set. The seam and the agent mode still answer first.
    """

    def test_a_post_with_no_header_is_refused_and_starts_no_turn(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        root = tmp_path / "alpha"
        root.mkdir()
        called: list[int] = []
        acquired: list[int] = []

        async def counting_acquire(request: Any):
            acquired.append(1)
            return None, False

        def fake(*args: Any, **kwargs: Any) -> None:
            called.append(1)

        monkeypatch.setattr(api_chat, "_acquire_hub_set_async", counting_acquire)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        refused = _post_chat(client, root, "chat", NO_SESSION)

        assert refused.status_code == 422, refused.text
        assert routes.SESSION_HEADER in str(refused.json()["detail"])
        # No turn, no tool set, and no slot claimed on the folder.
        assert called == [], "a request naming no tab still reached the model"
        assert acquired == []
        assert _pause(client, root).status_code == 409

    def test_a_garbled_header_is_the_same_refusal(self, client, tmp_path: Path):
        root = tmp_path / "alpha"
        root.mkdir()
        missing = _post_chat(client, root, "chat", NO_SESSION)
        garbled = _post_chat(client, root, "chat", "not-a-uuid")
        assert garbled.status_code == 422, garbled.text
        assert garbled.json()["detail"] == missing.json()["detail"]

    def test_a_pause_with_no_header_is_refused_naming_it(
        self, client, tmp_path: Path
    ):
        root = tmp_path / "alpha"
        root.mkdir()
        refused = _pause(client, root, NO_SESSION)
        assert refused.status_code == 422, refused.text
        assert routes.SESSION_HEADER in str(refused.json()["detail"])

    def test_a_request_wrong_about_both_answers_the_seam(
        self, client, tmp_path: Path
    ):
        """The seam's sentence comes before the header's, as it always did."""
        missing = _post_chat(client, tmp_path / "no-such-project", "chat", NO_SESSION)
        assert missing.status_code == 422, missing.text
        assert routes.SESSION_HEADER not in str(missing.json()["detail"])

    @staticmethod
    def _held_stream(emit, started: threading.Event, release: threading.Event) -> None:
        started.set()
        assert release.wait(timeout=10), "the reply was never released"
        emit({"event": "token", "text": "first-partial"})
        emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
              "tokensEstimated": False})

    def test_a_busy_folder_never_masks_a_refusal_about_the_folder_itself(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The seam's 422 and the mode's 422 come first: neither is hidden."""
        root = tmp_path / "alpha"
        root.mkdir()
        started = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            self._held_stream(emit, started, release)

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        answered: dict[str, Any] = {}

        def run_first() -> None:
            answered["first"] = _post_chat(client, root, "chat")

        thread = threading.Thread(target=run_first)
        thread.start()
        assert started.wait(timeout=10), "the first reply never started"

        missing = _post_chat(client, tmp_path / "no-such-project", "chat")
        assert missing.status_code == 422, missing.text
        unknown = _post_chat(client, root, "nope")
        assert unknown.status_code == 422, unknown.text
        assert "'nope'" in unknown.json()["detail"]

        release.set()
        thread.join(timeout=15)
        assert thread.is_alive() is False
        assert [name for name, _p in sse_events(answered["first"].text)] == [
            "token", "done",
        ]

    def test_a_reply_on_another_folder_is_accepted_beside_it(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The constraint is the folder's: A streaming never refuses B."""
        alpha = tmp_path / "alpha"
        beta = tmp_path / "beta"
        for root in (alpha, beta):
            root.mkdir()

        both_streaming = threading.Barrier(2, timeout=10)

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            both_streaming.wait()
            emit({"event": "token", "text": model})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        model_per_agent(monkeypatch)
        monkeypatch.setattr(api_chat, "stream_chat", fake)

        results: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, root: Path, mode: str) -> None:
            try:
                results[label] = _post_chat(client, root, mode)
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        threads = [
            threading.Thread(target=run, args=("a", alpha, "chat")),
            threading.Thread(target=run, args=("b", beta, "code")),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=20)

        assert not errors, errors
        for label in ("a", "b"):
            assert results[label].status_code == 200, results[label].text
            assert [name for name, _p in sse_events(results[label].text)] == [
                "token", "done",
            ]

    def test_two_concurrent_posts_on_one_cold_folder_accept_exactly_one(
        self, client, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """Both requests reach the folder at the same moment: one wins.

        Real requests, overlapped. The barrier releases both posts together and
        the winner's own stream is held open until the loser has its answer, so
        the second post really meets a folder with a reply in flight. One
        stream, not two: a barrier inside the stub would need both posts to be
        accepted, which is the very thing this case rules out.
        """
        root = tmp_path / "alpha"
        root.mkdir()

        started = threading.Event()
        release = threading.Event()
        issued = threading.Barrier(2, timeout=10)

        def fake(messages, model, server_url, emit, sampling=None,
                 cancel_event=None, pause_event=None, api_key="none",
                 sysprompt=None, agent_instructions=None,
                 mode_instructions=None, **tools):
            started.set()
            # Held open until the loser has answered, so the race is real.
            assert release.wait(timeout=10), "the reply was never released"
            emit({"event": "token", "text": "won"})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        answers: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str) -> None:
            try:
                issued.wait()
                answers[label] = _post_chat(client, root, "chat")
            except BaseException as exc:  # noqa: BLE001 - surfaced below
                errors[label] = exc

        threads = {
            label: threading.Thread(target=run, args=(label,))
            for label in ("one", "two")
        }
        for thread in threads.values():
            thread.start()

        assert started.wait(timeout=10), "the accepted reply never streamed"
        # The winner's reply stays in flight until the loser has its answer, so
        # the second post really meets a busy folder.
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if any(answer.status_code == 409 for answer in answers.values()):
                break
            time.sleep(0.01)
        else:
            pytest.fail("the second post was not refused while the first streamed")
        release.set()
        for thread in threads.values():
            thread.join(timeout=20)
            assert thread.is_alive() is False
        assert not errors, errors

        statuses = sorted(answer.status_code for answer in answers.values())
        assert statuses == [200, 409], {
            label: (answer.status_code, answer.text) for label, answer in answers.items()
        }
        refused = next(a for a in answers.values() if a.status_code == 409)
        assert str(root.resolve()) in refused.json()["detail"]
        accepted = next(a for a in answers.values() if a.status_code == 200)
        assert [name for name, _p in sse_events(accepted.text)] == ["token", "done"]
