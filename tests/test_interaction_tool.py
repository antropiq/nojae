"""The ``ask_user`` call parked inside a turn's tool loop.

Every case here runs the real ``stream_chat`` loop with a scripted model that
asks and then answers, so what is pinned is the loop's own behaviour around the
park: it stops inside the call, the question reaches the reply's stream once, and
each of the four endings leaves the slot free.
"""

import itertools
import json
import threading
import time
from typing import Any

import pytest

from src.api.routes.chat import _merge_ask_user
from src.api.routes.turn import MCP_TOOL_NAMES_KWARG
from src.core import chat as chat_core
from src.core import interaction
from tests.llmkit_fakes import (
    FakeStream,
    content_chunk,
    finish_chunk,
    tool_call_chunk,
)

#: A slot no two tests share, so a leftover is never another test's premise.
_names = itertools.count()

#: How long a test waits for a parked turn to reach a frame or to end. A guard
#: against a hung thread, never a duration the behaviour depends on.
_GUARD_SECONDS = 10

#: A label that only survives a verbatim reading: a paraphrase loses it.
_LABEL = "In the database, pinned to the active workspace"


@pytest.fixture
def slot():
    """One free ``(folder, session)`` pair, released once the test is over."""
    pair = (f"folder-{next(_names)}", f"session-{next(_names)}")
    yield pair
    interaction.release(*pair)


# --- the harness -------------------------------------------------------------


class _Turn:
    """One reply running the real loop against a scripted model, in a thread.

    The loop blocks inside the tool call while the question is pending, so the
    turn has to run beside the test: each round's request is recorded when the
    model is called, which is what tells "parked" from "carried on".
    """

    def __init__(
        self,
        slot: tuple[str, str],
        rounds: list[list[dict[str, Any]]],
        pause: threading.Event | None = None,
        cancel: threading.Event | None = None,
    ) -> None:
        self.folder, self.session = slot
        self.pause = pause or threading.Event()
        self.cancel = cancel or threading.Event()
        self._rounds = [list(chunks) for chunks in rounds]
        self._lock = threading.Lock()
        self._frames: list[dict[str, Any]] = []
        self._requests: list[list[dict[str, Any]]] = []
        self.worker = threading.Thread(target=self._run, daemon=True)

    # -- the run -------------------------------------------------------------

    def start(self) -> None:
        self.worker.start()

    def _run(self) -> None:
        # Through the route's own merge, so the turn is offered the tool the way
        # a real post offers it.
        tool_kwargs = _merge_ask_user(
            {}, self.folder, self.session, self.emit, self.pause, self.cancel
        )
        chat_core.stream_chat(
            [{"role": "user", "content": "commit the changes?"}],
            "model-a",
            "http://server:8080/v1",
            self.emit,
            max_tool_iterations=25,
            cancel_event=self.cancel,
            pause_event=self.pause,
            **tool_kwargs,
        )

    def emit(self, event: Any) -> None:
        with self._lock:
            self._frames.append(event)

    def scripted_round(self, **kwargs: Any) -> FakeStream:
        """One round of the scripted model: the request is recorded, chunks flow."""
        with self._lock:
            self._requests.append([dict(message) for message in kwargs["messages"]])
            chunks = self._rounds.pop(0) if self._rounds else [finish_chunk("stop")]
        return FakeStream(chunks)

    # -- what the test reads --------------------------------------------------

    def frames(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._frames)

    def requests(self) -> list[list[dict[str, Any]]]:
        with self._lock:
            return [list(round_messages) for round_messages in self._requests]

    def frame(self, kind: str) -> dict[str, Any]:
        found = self.find(kind)
        assert found is not None, f"no {kind} frame: {self.kinds()}"
        return found

    def find(self, kind: str) -> dict[str, Any] | None:
        return next((f for f in self.frames() if f.get("event") == kind), None)

    def kinds(self) -> list[str]:
        return [str(f.get("event")) for f in self.frames()]

    def tool_results(self) -> list[str]:
        return [
            str(f.get("result")) for f in self.frames() if f.get("event") == "tool_result"
        ]

    def tokens(self) -> str:
        return "".join(
            str(f.get("text")) for f in self.frames() if f.get("event") == "token"
        )

    def wait_for(self, predicate, description: str) -> None:
        deadline = time.monotonic() + _GUARD_SECONDS
        while time.monotonic() < deadline:
            if predicate():
                return
            time.sleep(0.01)
        raise AssertionError(f"timed out waiting for {description}")

    def wait_for_frame(self, kind: str) -> None:
        self.wait_for(
            lambda: self.find(kind) is not None, f"a {kind} frame to reach the reply"
        )

    def wait_for_rounds(self, count: int) -> None:
        self.wait_for(
            lambda: len(self.requests()) >= count, f"{count} model round(s) to run"
        )

    def join(self) -> None:
        self.worker.join(_GUARD_SECONDS)
        assert not self.worker.is_alive(), "the turn outlived its stream"


def _start_turn(
    monkeypatch: pytest.MonkeyPatch,
    slot: tuple[str, str],
    rounds: list[list[dict[str, Any]]],
    pause: threading.Event | None = None,
    cancel: threading.Event | None = None,
) -> _Turn:
    """The turn above, with the scripted model wired into the real loop."""
    turn = _Turn(slot, rounds, pause=pause, cancel=cancel)
    monkeypatch.setattr(
        "src.core.chat.stream_completion", turn.scripted_round
    )
    turn.start()
    return turn


def _ask_round(
    question: str = "Stage and commit the changes?",
    options: tuple[str, ...] = ("Yes", "No"),
    call_id: str = "call-1",
) -> list[dict[str, Any]]:
    """One round in which the model states the question and asks it."""
    return [
        content_chunk("I need your choice. "),
        tool_call_chunk(
            call_id=call_id,
            name=interaction.TOOL_NAME,
            arguments=json.dumps({"question": question, "options": list(options)}),
        ),
        finish_chunk("tool_calls"),
    ]


def _answer_round(text: str = "Done.") -> list[dict[str, Any]]:
    """One round of plain answer: what a turn carries on with looks like."""
    return [content_chunk(text), finish_chunk("stop")]


def _slot_is_free(folder: str, session: str) -> bool:
    """Is this slot free for a question? Nothing unsettled may be on it."""
    try:
        interaction.ask(folder, session, "Slot free?", ["Yes", "No"])
    except interaction.QuestionRefusal:
        return False
    return True


def _tool_kwargs() -> dict[str, Any]:
    """A turn's tool kwargs as the hubs' merge would have returned them."""

    def hub_executor(name: str, arguments: dict[str, Any]) -> str:
        return f"hub:{name}"

    return {
        "tools": [
            {"type": "function", "function": {"name": "console_run", "parameters": {}}}
        ],
        "tool_executor": hub_executor,
        "tool_servers": {"console_run": "console"},
        "uncapped_tool_names": set(),
        MCP_TOOL_NAMES_KWARG: {"console_run"},
    }


# --- the park ----------------------------------------------------------------


class TestTheTurnParksInsideTheCall:
    def test_the_round_does_not_go_back_to_the_model_until_answered(
        self, slot, monkeypatch
    ):
        folder, session = slot
        turn = _start_turn(monkeypatch, slot, [_ask_round(), _answer_round()])
        turn.wait_for_frame("interaction")
        # The call is still inside the registry's wait: the slot is held.
        assert not _slot_is_free(folder, session)
        assert len(turn.requests()) == 1, "the reply carried on while it was parked"
        assert not [f for f in turn.frames() if f.get("event") == "tool_result"]
        interaction.answer(folder, session, turn.frame("interaction")["id"], "Yes")
        turn.join()
        assert turn.kinds()[-1] == "done"
        assert len(turn.requests()) == 2

    def test_the_label_comes_back_verbatim_and_the_reply_continues(
        self, slot, monkeypatch
    ):
        folder, session = slot
        turn = _start_turn(
            monkeypatch,
            slot,
            [_ask_round(options=("Yes", _LABEL)), _answer_round("Committed.")],
        )
        turn.wait_for_frame("interaction")
        interaction.answer(folder, session, turn.frame("interaction")["id"], _LABEL)
        turn.join()
        expected = interaction.ANSWER_SENTENCE.format(label=_LABEL)
        assert turn.tool_results() == [expected]
        assert turn.tokens().endswith("Committed.")
        # The model is re-fed the answer in this same turn's history.
        fed = turn.requests()[1]
        tool_messages = [m for m in fed if m["role"] == "tool"]
        assert tool_messages[-1]["content"] == expected
        assert any(m.get("tool_calls") for m in fed), "the call is still in history"


class TestTheQuestionFrame:
    def test_it_is_emitted_once_before_the_wait_with_id_text_and_labels(
        self, slot, monkeypatch
    ):
        folder, session = slot
        turn = _start_turn(monkeypatch, slot, [_ask_round(), _answer_round()])
        turn.wait_for_frame("interaction")
        frame = turn.frame("interaction")
        assert frame["id"]
        assert frame["question"] == "Stage and commit the changes?"
        assert frame["options"] == ["Yes", "No"]
        kinds = turn.kinds()
        # Before the wait: the badge of the call is already out, its result not.
        assert kinds.index("tool_call") < kinds.index("interaction")
        interaction.answer(folder, session, frame["id"], "Yes")
        turn.join()
        assert turn.kinds().count("interaction") == 1
        assert turn.kinds().index("interaction") < turn.kinds().index("tool_result")

    def test_no_token_frame_carries_the_question(self, slot, monkeypatch):
        folder, session = slot
        turn = _start_turn(monkeypatch, slot, [_ask_round(), _answer_round()])
        turn.wait_for_frame("interaction")
        interaction.answer(folder, session, turn.frame("interaction")["id"], "Yes")
        turn.join()
        assert turn.tokens() == "I need your choice. Done."


class TestACallOutsideTheCapsIsRefusedQuietly:
    @pytest.mark.parametrize(
        "question, options, expected",
        [
            pytest.param(
                "q" * (interaction.QUESTION_CAP + 1),
                ("Yes", "No"),
                f"{interaction.QUESTION_CAP}-character question cap",
                id="over-long-question",
            ),
            pytest.param(
                "Which one?",
                ("Yes", "l" * (interaction.OPTION_LABEL_CAP + 1)),
                f"{interaction.OPTION_LABEL_CAP}-character option cap",
                id="over-long-label",
            ),
            pytest.param(
                "Which one?",
                ("Only one",),
                f"at least {interaction.MIN_OPTIONS} options",
                id="one-option",
            ),
            pytest.param(
                "Which one?",
                tuple(f"Choice {n}" for n in range(interaction.MAX_OPTIONS + 1)),
                f"at most {interaction.MAX_OPTIONS} options",
                id="seven-options",
            ),
        ],
    )
    def test_the_refusal_names_the_cap_and_no_frame_is_emitted(
        self, slot, monkeypatch, question: str, options: tuple[str, ...], expected: str
    ):
        turn = _start_turn(
            monkeypatch,
            slot,
            [_ask_round(question=question, options=options), _answer_round()],
        )
        turn.wait_for_rounds(2)
        turn.join()
        result = turn.tool_results()[0]
        assert expected in result
        assert not [f for f in turn.frames() if f.get("event") == "interaction"]
        assert turn.kinds()[-1] == "done"
        assert _slot_is_free(*slot)


class TestTheDismissal:
    def test_the_call_answers_with_the_fixed_sentence(self, slot, monkeypatch):
        folder, session = slot
        turn = _start_turn(
            monkeypatch, slot, [_ask_round(), _answer_round("Wrapping up.")]
        )
        turn.wait_for_frame("interaction")
        interaction.dismiss(folder, session, turn.frame("interaction")["id"])
        turn.join()
        assert turn.tool_results() == [interaction.DISMISSAL_SENTENCE]
        assert turn.kinds()[-1] == "done"
        assert _slot_is_free(*slot)

    def test_a_second_question_this_turn_is_refused_without_a_frame(
        self, slot, monkeypatch
    ):
        folder, session = slot
        turn = _start_turn(
            monkeypatch,
            slot,
            [_ask_round(call_id="call-1"), _ask_round(call_id="call-2"),
             _answer_round()],
        )
        turn.wait_for_frame("interaction")
        interaction.dismiss(folder, session, turn.frame("interaction")["id"])
        turn.join()
        assert turn.tool_results() == [
            interaction.DISMISSAL_SENTENCE,
            interaction.DECLINED_REFUSAL,
        ]
        assert turn.kinds().count("interaction") == 1
        assert turn.kinds()[-1] == "done"
        assert _slot_is_free(*slot)


class TestTheTwoFlagsEndThePark:
    def test_a_pause_keeps_the_partial_reply_and_feeds_nothing_back(
        self, slot, monkeypatch
    ):
        pause = threading.Event()
        turn = _start_turn(
            monkeypatch, slot, [_ask_round(), _answer_round()], pause=pause
        )
        turn.wait_for_frame("interaction")
        pause.set()
        turn.join()
        kinds = turn.kinds()
        assert kinds[-1] == "pause_ack"
        assert "done" not in kinds
        assert turn.tokens() == "I need your choice. "
        assert len(turn.requests()) == 1, "the park was fed back to the model"
        assert _slot_is_free(*slot)

    def test_a_cancel_stops_the_worker_which_does_not_outlive_the_stream(
        self, slot, monkeypatch
    ):
        cancel = threading.Event()
        turn = _start_turn(
            monkeypatch, slot, [_ask_round(), _answer_round()], cancel=cancel
        )
        turn.wait_for_frame("interaction")
        cancel.set()
        turn.join()
        assert turn.kinds()[-1] == "tool_result"
        assert len(turn.requests()) == 1
        assert _slot_is_free(*slot)


@pytest.mark.parametrize("ending", ["answered", "dismissed", "paused", "cancelled"])
class TestEveryEndingFreesTheSlot:
    def test_nothing_is_left_parked_on_the_slot(self, slot, monkeypatch, ending: str):
        flag = threading.Event()
        turn = _start_turn(
            monkeypatch,
            slot,
            [_ask_round(), _answer_round()],
            pause=flag if ending == "paused" else None,
            cancel=flag if ending == "cancelled" else None,
        )
        turn.wait_for_frame("interaction")
        question_id = turn.frame("interaction")["id"]
        if ending == "answered":
            interaction.answer(*slot, question_id, "Yes")
        elif ending == "dismissed":
            interaction.dismiss(*slot, question_id)
        else:
            flag.set()
        turn.join()
        assert _slot_is_free(*slot)


class TestTheMerge:
    def test_the_question_joins_the_tools_and_is_attributed_to_its_row(self, slot):
        folder, session = slot
        merged = _merge_ask_user(
            _tool_kwargs(), folder, session, lambda event: None,
            threading.Event(), threading.Event(),
        )
        names = [tool["function"]["name"] for tool in merged["tools"]]
        assert names == ["console_run", interaction.TOOL_NAME]
        assert merged["tool_servers"][interaction.TOOL_NAME] == (
            interaction.CONNECTOR_ID
        )
        # Not an MCP tool: the skills gate must not read it as file reach.
        assert merged[MCP_TOOL_NAMES_KWARG] == {"console_run"}

    def test_one_executor_answers_the_question_and_leaves_the_others_alone(
        self, slot
    ):
        folder, session = slot
        frames: list[Any] = []
        hubbed = _merge_ask_user(
            _tool_kwargs(), folder, session, frames.append,
            threading.Event(), threading.Event(),
        )
        assert hubbed["tool_executor"]("console_run", {}) == "hub:console_run"
        # Cancelled up front: the wait ends at once, so nothing parks here.
        cancel = threading.Event()
        cancel.set()
        parked = _merge_ask_user(
            {}, folder, session, frames.append, threading.Event(), cancel
        )
        asked = parked["tool_executor"](
            interaction.TOOL_NAME, {"question": "Which one?", "options": ["A", "B"]}
        )
        assert asked == interaction.UNANSWERED_SENTENCE
        assert [frame["event"] for frame in frames] == ["interaction"]
        assert _slot_is_free(folder, session)

    def test_a_turn_with_nothing_else_answers_no_other_name(self, slot):
        folder, session = slot
        merged = _merge_ask_user(
            {}, folder, session, lambda event: None,
            threading.Event(), threading.Event(),
        )
        with pytest.raises(KeyError):
            merged["tool_executor"]("console_run", {})
        assert _slot_is_free(folder, session)
