"""``POST /api/chat`` writes the composer's buffer: the turn it accepted.

The buffer is the app's to write, at the one moment a turn is accepted, so what
these cases hold is *which* turns land in it and which do not: the flush a request
carries, the gates that refuse before the write, the machine-written turns that
stay out, and the silence a store that cannot be written is allowed to keep.

Hermeticity is the suite's: the store is the autouse fixture's temporary one and
every folder is a throw-away ``tmp_path``.
"""

import threading
from pathlib import Path
from typing import Any

import pytest

from src.api.routes import chat as api_chat
from src.core import appdb
from src.core.messages import Refusal
from tests.chat import support
from tests.chat.support import DEFAULT_AGENT, PNG_DATA_URL, sse_events
from tests.conftest import workspace_params


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint."""
    yield from support.client(monkeypatch, tmp_path)


def _stream(messages: Any, model: str, server_url: str, emit: Any,
            sampling: Any = None, **kwargs: Any) -> None:
    """One reply that says a word and ends."""
    emit({"event": "token", "text": "answer"})
    emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
          "tokensEstimated": False})


def _turn(client: Any, root: Path, messages: list[dict[str, Any]],
          **fields: Any) -> Any:
    """One chat post naming ``root``, answered as the suite's default agent."""
    return client.post(
        "/api/chat",
        params=workspace_params(root),
        json={"messages": messages, "agentMode": DEFAULT_AGENT, **fields},
    )


def _buffer(root: Path) -> list[str]:
    """What ``root``'s buffer holds, oldest first."""
    return appdb.recall_entries(root)


class TestTheAcceptedTurn:
    def test_a_plain_turn_puts_its_text_in_the_buffer(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        response = _turn(client, tmp_path, [{"role": "user", "content": "hi"}])

        assert response.status_code == 200, response.text
        assert _buffer(tmp_path) == ["hi"]

    def test_a_flush_records_every_staged_row_in_flush_order(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        _turn(client, tmp_path, [
            {"role": "user", "content": "first"},
            {"role": "user", "content": "second"},
            {"role": "user", "content": "third"},
        ])

        assert _buffer(tmp_path) == ["first", "second", "third"]

    def test_only_the_trailing_user_run_of_a_thread_is_recorded(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The browser re-posts the thread; the earlier turns are not new asks."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        _turn(client, tmp_path, [
            {"role": "user", "content": "an earlier brief"},
            {"role": "assistant", "content": "understood"},
            {"role": "user", "content": "this one"},
        ])

        assert _buffer(tmp_path) == ["this one"]

    def test_the_entry_is_the_sanitised_text_that_went_out(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R3: the buffer holds the bytes the model was asked, not the raw keys."""
        from tests.llmkit_fakes import special_token

        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        _turn(client, tmp_path, [
            {"role": "user", "content": f"what is {special_token('im_start')} ?"},
        ])

        assert _buffer(tmp_path) == ["what is  ?"]


class TestARefusedTurnRecordsNothing:
    def test_a_body_with_no_agent_records_nothing(
        self, client: Any, tmp_path: Path
    ):
        response = client.http.post(
            "/api/chat",
            params=workspace_params(tmp_path),
            json={"messages": [{"role": "user", "content": "hi"}]},
        )

        assert response.status_code == 422, response.text
        assert _buffer(tmp_path) == []

    def test_a_blank_user_turn_records_nothing(self, client: Any, tmp_path: Path):
        response = _turn(client, tmp_path, [{"role": "user", "content": "   "}])

        assert response.status_code == 422, response.text
        assert _buffer(tmp_path) == []

    def test_a_second_turn_on_the_same_tab_records_nothing(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """The 409 that takes no slot records nothing either."""
        started = threading.Event()
        release = threading.Event()

        def held(messages: Any, model: str, server_url: str, emit: Any,
                 sampling: Any = None, **kwargs: Any) -> None:
            started.set()
            assert release.wait(timeout=10)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", held)

        answered: dict[str, Any] = {}
        thread = threading.Thread(
            target=lambda: answered.update(
                first=_turn(client, tmp_path, [{"role": "user", "content": "first"}])
            )
        )
        thread.start()
        assert started.wait(timeout=10), "the first turn never started"

        refused = _turn(client, tmp_path, [{"role": "user", "content": "second"}])

        assert refused.status_code == 409, refused.text
        # The turn that took the slot is in the buffer; the one it refused is not.
        assert _buffer(tmp_path) == ["first"]

        release.set()
        thread.join(timeout=15)
        assert _buffer(tmp_path) == ["first"]

    def test_an_image_only_turn_records_nothing(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R4: a turn with no text has nothing to remember."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        response = _turn(client, tmp_path, [{
            "role": "user",
            "content": [{"type": "image_url", "image_url": {"url": PNG_DATA_URL}}],
        }])

        assert response.status_code == 200, response.text
        assert _buffer(tmp_path) == []


class TestALotsTurnRecordsNothing:
    def test_a_lot_turn_is_skipped_and_the_same_text_sent_interactively_is_not(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R5: the instruction is machine-written; the user's own ask is not."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        lot = _turn(
            client, tmp_path,
            [{"role": "user", "content": "Wire the store"}], fromLot=True,
        )
        assert lot.status_code == 200, lot.text
        assert _buffer(tmp_path) == []

        interactive = _turn(
            client, tmp_path, [{"role": "user", "content": "Wire the store"}]
        )
        assert interactive.status_code == 200, interactive.text
        assert _buffer(tmp_path) == ["Wire the store"]


class TestWhatTheBufferAlreadyHolds:
    def test_re_sending_text_already_anywhere_leaves_the_buffer_identical(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R7: a set of distinct messages, in order of first appearance."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)
        _turn(client, tmp_path, [
            {"role": "user", "content": "first"},
            {"role": "user", "content": "second"},
        ])

        _turn(client, tmp_path, [{"role": "user", "content": "first"}])

        assert _buffer(tmp_path) == ["first", "second"]

    def test_an_edited_recall_enters_at_the_newest_end(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R8: the text that went out is what is remembered."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)
        _turn(client, tmp_path, [{"role": "user", "content": "first"}])

        _turn(client, tmp_path, [{"role": "user", "content": "first, but shorter"}])

        assert _buffer(tmp_path) == ["first", "first, but shorter"]


class TestAnOverLimitTurn:
    def test_it_is_answered_and_skipped_whole_while_the_rest_of_the_flush_lands(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """B5: never truncated, never a failed write."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)
        oversized = "x" * (appdb.MAX_ENTRY_CHARACTERS + 1)

        response = _turn(client, tmp_path, [
            {"role": "user", "content": oversized},
            {"role": "user", "content": "the short one"},
        ])

        assert response.status_code == 200, response.text
        assert [name for name, _payload in sse_events(response.text)][-1] == "done"
        assert _buffer(tmp_path) == ["the short one"]


class TestAStoreThatCannotBeWritten:
    def test_the_reply_streams_and_ends_done_anyway(
        self, client: Any, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ):
        """R11: the buffer is the convenience; the answer is the point."""
        monkeypatch.setattr(api_chat, "stream_chat", _stream)

        def refuse(*_args: Any, **_kwargs: Any) -> int:
            raise appdb.AppStoreError(
                Refusal("appdb.write_failed", {"path": "/nowhere", "error": "boom"})
            )

        monkeypatch.setattr(appdb, "recall_record", refuse)

        response = _turn(client, tmp_path, [{"role": "user", "content": "hi"}])

        assert response.status_code == 200, response.text
        assert [name for name, _payload in sse_events(response.text)] == [
            "token", "done",
        ]
