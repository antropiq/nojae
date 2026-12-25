"""The drafting thread a locked document keeps: the envelope, the trigger, the stamp.

The envelope is the session file's shape — one shape for a downloaded file and for
the ``conversation_history`` column — so what is asserted here is that shape, the
two reductions it makes (text only, bounded), and the one trigger: a lock the
connector answered as one, seen at the tool-call wrapper.
"""

import json
from pathlib import Path

import pytest

from mcp_connectors import planning_shared as shared
from src.core import appdb, conversation_capture
from src.core.conversation_capture import TurnLocks

# -- helpers ---------------------------------------------------------------------


def _lock_answer(documentation_id: int = 1) -> str:
    """The connector's own answer to a move to ``ready``."""
    return json.dumps({"id": documentation_id, "status": shared.READY, "locked": True})


def _refusal(text: str = "A documentation cannot go from taskified to ready.") -> str:
    """The connector's answer to a refused move: a sentence, not a document."""
    return f"Error: {text}"


def _reader_accepts(envelope: dict) -> bool:
    """Whether the workbench's session-file reader would load this envelope.

    The reader's rules, and no more: a known ``format``, a ``messages`` list of
    ``user``/``assistant`` turns, text content, no ``tool_calls``, at least one
    usable turn. Unknown extra keys are ignored — which is what makes the dropped
    count storable at all.
    """
    if envelope.get("format") != shared.SESSION_FORMAT:
        return False
    if not isinstance(envelope.get("version"), int):
        return False
    messages = envelope.get("messages")
    if not isinstance(messages, list) or not messages:
        return False
    for turn in messages:
        if not isinstance(turn, dict):
            return False
        if turn.get("role") not in ("user", "assistant"):
            return False
        if "tool_calls" in turn:
            return False
        content = turn.get("content")
        if isinstance(content, str):
            if not content.strip():
                return False
        elif isinstance(content, list):
            if not any(
                isinstance(part, dict) and isinstance(part.get("text"), str)
                for part in content
            ):
                return False
        else:
            return False
    return True


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """A project folder of this test's own, made on disk."""
    root = tmp_path / "project"
    root.mkdir()
    return root


def _history(documentation_id: int) -> str:
    """The stored thread of one document, read past the accessors."""
    found = appdb._read(
        "SELECT conversation_history FROM documentations WHERE id = ?",
        (documentation_id,),
    )
    return found[0][0]


# -- the envelope ----------------------------------------------------------------


class TestTheEnvelope:
    def test_it_is_the_session_shape_with_the_turn_s_agent(self):
        envelope = conversation_capture.session_envelope(
            [
                {"role": "user", "content": "write the spec"},
                {"role": "assistant", "content": "here it is"},
            ],
            "architect",
        )
        assert envelope["format"] == shared.SESSION_FORMAT
        assert envelope["version"] == shared.SESSION_VERSION
        assert envelope["agentMode"] == "architect"
        assert envelope["messages"] == [
            {"role": "user", "content": "write the spec"},
            {"role": "assistant", "content": "here it is"},
        ]
        assert _reader_accepts(envelope)

    def test_only_user_and_assistant_turns_survive(self):
        """A system message or a tool-loop turn would make the column unreadable."""
        envelope = conversation_capture.session_envelope(
            [
                {"role": "system", "content": "you are an architect"},
                {"role": "user", "content": "hi"},
                {"role": "tool", "tool_call_id": "1", "content": "the row"},
                {"role": "assistant", "content": "there"},
            ],
            None,
        )
        assert [turn["role"] for turn in envelope["messages"]] == ["user", "assistant"]
        assert "agentMode" not in envelope
        assert _reader_accepts(envelope)

    def test_a_turn_holding_no_text_is_dropped(self):
        assert conversation_capture.envelope_json(
            [{"role": "user", "content": "   "}, {"role": "assistant", "content": ""}],
            "code",
        ) is None

    def test_the_stored_form_is_json_the_reader_accepts(self):
        stored = conversation_capture.envelope_json(
            [{"role": "user", "content": "hi"}], "code"
        )
        assert stored is not None
        assert _reader_accepts(json.loads(stored))


class TestTextOnly:
    def test_an_image_part_becomes_a_named_placeholder(self):
        envelope = conversation_capture.session_envelope(
            [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "look at this"},
                        {
                            "type": "image_url",
                            "image_url": {"url": "data:image/png;base64," + "A" * 4000},
                            "name": "mockup.png",
                        },
                    ],
                }
            ],
            "architect",
        )
        content = envelope["messages"][0]["content"]
        assert "look at this" in content
        assert conversation_capture.IMAGE_PLACEHOLDER.format(name="mockup.png") in content
        assert "base64" not in json.dumps(envelope)

    def test_an_unnamed_image_is_still_named(self):
        envelope = conversation_capture.session_envelope(
            [
                {
                    "role": "user",
                    "content": [{"type": "image_url", "image_url": {"url": "data:x"}}],
                }
            ],
            "architect",
        )
        content = envelope["messages"][0]["content"]
        assert "image" in content and "data:x" not in content

    def test_the_row_grows_by_the_placeholder_not_by_the_image(self):
        """A screenshot's bytes never reach the install's one shared store."""
        payload = "data:image/png;base64," + "A" * 500_000
        stored = conversation_capture.envelope_json(
            [
                {
                    "role": "user",
                    "content": [{"type": "image_url", "image_url": {"url": payload}}],
                }
            ],
            "architect",
        )
        assert stored is not None
        assert len(stored.encode("utf-8")) < 400


class TestBounded:
    def test_an_over_cap_thread_keeps_its_newest_turns_within_the_cap(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        monkeypatch.setattr(shared, "MAX_CONVERSATION_HISTORY_BYTES", 600)
        thread = [
            {"role": "user", "content": f"question {index} " + "x" * 100}
            for index in range(20)
        ]
        envelope = conversation_capture.fit(
            conversation_capture.session_envelope(thread, "architect")
        )
        assert len(json.dumps(envelope, ensure_ascii=False).encode("utf-8")) <= 600
        assert envelope[conversation_capture.DROPPED_TURNS_KEY] == (
            20 - len(envelope["messages"])
        )
        assert envelope["messages"]
        # The turns kept are the ones that explain the document: the newest.
        assert envelope["messages"][-1]["content"].startswith("question 19 ")

    def test_the_drop_count_is_a_key_the_reader_ignores(self):
        assert conversation_capture.DROPPED_TURNS_KEY not in (
            "format",
            "version",
            "agentMode",
            "messages",
        )

    def test_a_thread_inside_the_cap_keeps_every_turn(self):
        envelope = conversation_capture.fit(
            conversation_capture.session_envelope(
                [{"role": "user", "content": "hi"},
                 {"role": "assistant", "content": "hello"}],
                "code",
            )
        )
        assert len(envelope["messages"]) == 2
        assert envelope[conversation_capture.DROPPED_TURNS_KEY] == 0


# -- the trigger -----------------------------------------------------------------


class TestTheTrigger:
    def test_a_successful_lock_is_recorded(self):
        locks = TurnLocks()
        locks.observe(
            "set_documentation_status",
            {"documentation_id": 7, "status": shared.READY},
            _lock_answer(7),
        )
        assert locks.documentation_ids == [7]

    def test_a_refused_move_is_not_a_lock(self):
        """A connector that answered a sentence wrote nothing."""
        locks = TurnLocks()
        locks.observe(
            "set_documentation_status",
            {"documentation_id": 7, "status": shared.READY},
            _refusal(),
        )
        assert locks.documentation_ids == []

    def test_another_verb_or_another_status_records_nothing(self):
        locks = TurnLocks()
        locks.observe(
            "update_documentation", {"documentation_id": 7}, _lock_answer(7)
        )
        locks.observe(
            "set_documentation_status",
            {"documentation_id": 7, "status": shared.DRAFT},
            _lock_answer(7),
        )
        assert locks.documentation_ids == []

    def test_a_call_naming_no_document_id_is_never_guessed(self):
        locks = TurnLocks()
        for arguments in (
            {"status": shared.READY},
            {"documentation_id": "7", "status": shared.READY},
            {"documentation_id": True, "status": shared.READY},
        ):
            locks.observe("set_documentation_status", arguments, _lock_answer())
        assert locks.documentation_ids == []

    def test_two_locks_in_one_turn_are_both_kept_and_a_repeat_is_not_doubled(self):
        locks = TurnLocks()
        for documentation_id in (7, 9, 7):
            locks.observe(
                "set_documentation_status",
                {"documentation_id": documentation_id, "status": shared.READY},
                _lock_answer(documentation_id),
            )
        assert locks.documentation_ids == [7, 9]

    def test_the_recording_executor_answers_exactly_what_the_hub_answered(self):
        locks = TurnLocks()
        executor = conversation_capture.recording(
            lambda name, arguments: _lock_answer(arguments["documentation_id"]), locks
        )
        answer = executor(
            "set_documentation_status",
            {"documentation_id": 4, "status": shared.READY},
        )
        assert json.loads(answer)["locked"] is True
        assert locks.documentation_ids == [4]

    def test_an_unreadable_answer_never_breaks_the_tool_call(self):
        locks = TurnLocks()
        executor = conversation_capture.recording(lambda name, arguments: "not json", locks)
        assert executor("set_documentation_status", {"documentation_id": 4}) == "not json"
        assert locks.documentation_ids == []


# -- the stamp -------------------------------------------------------------------


class TestTheStamp:
    def test_a_lock_leaves_the_row_holding_the_thread(self, folder: Path):
        documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")
        conversation_capture.stamp(
            str(folder),
            [documentation["id"]],
            [
                {"role": "user", "content": "write the spec"},
                {"role": "assistant", "content": "it is final"},
            ],
            "architect",
        )
        stored = json.loads(_history(documentation["id"]))
        assert stored["agentMode"] == "architect"
        assert stored["messages"] == [
            {"role": "user", "content": "write the spec"},
            {"role": "assistant", "content": "it is final"},
        ]
        assert _reader_accepts(stored)

    def test_no_lock_stamps_nothing(self, folder: Path):
        documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")
        conversation_capture.stamp(
            str(folder), [], [{"role": "user", "content": "hi"}], "architect"
        )
        assert _history(documentation["id"]) == ""

    def test_a_re_lock_replaces_the_capture(self, folder: Path):
        documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")
        conversation_capture.stamp(
            str(folder), [documentation["id"]], [{"role": "user", "content": "first"}],
            "architect",
        )
        conversation_capture.stamp(
            str(folder), [documentation["id"]], [{"role": "user", "content": "second"}],
            "architect",
        )
        stored = json.loads(_history(documentation["id"]))
        assert [turn["content"] for turn in stored["messages"]] == ["second"]

    def test_two_documents_locked_in_one_turn_both_get_the_thread(self, folder: Path):
        first = appdb.planning_add_documentation(folder, "One", "# One")
        second = appdb.planning_add_documentation(folder, "Two", "# Two")
        conversation_capture.stamp(
            str(folder),
            [first["id"], second["id"]],
            [{"role": "user", "content": "both"}],
            "architect",
        )
        assert _history(first["id"]) == _history(second["id"]) != ""

    def test_a_failed_capture_never_raises(
        self, folder: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """The lock is committed already; the copy is best-effort."""
        documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")

        def refuse(*args, **kwargs):
            raise appdb.AppStoreError(None)

        monkeypatch.setattr(appdb, "planning_save_conversation_history", refuse)
        conversation_capture.stamp(
            str(folder), [documentation["id"]], [{"role": "user", "content": "hi"}],
            "architect",
        )
        assert _history(documentation["id"]) == ""

    def test_a_thread_with_no_usable_turn_writes_nothing(self, folder: Path):
        documentation = appdb.planning_add_documentation(folder, "Checkout", "# Spec")
        conversation_capture.stamp(
            str(folder), [documentation["id"]], [{"role": "system", "content": "s"}],
            "architect",
        )
        assert _history(documentation["id"]) == ""
