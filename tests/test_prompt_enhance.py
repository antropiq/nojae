"""The enhance ask's one call: :mod:`src.core.prompt_enhance` on its own.

The route is judged in ``tests/test_prompt_enhance_api.py``. What is judged here
is the module's own half, and it is short because the module is narrow:

* **one question, two asks.** The draft arrives as the user message and the agent's
  persona is in neither message — a persona would answer the draft instead of
  rewriting it — and ``translate`` adds the one English line and nothing else.
* **the three answers are distinguishable.** A rewritten message is ``ok``; a call
  the endpoint refused, a call that never got an answer, and an answer that said
  nothing are three ``failed`` sentences, each naming its own state.
* **nothing is re-written on the way back.** The answer is the model's text,
  stripped of the padding around it, and its ``usage`` is discarded.
* **one attempt.** No retry, no sleep, and one call whatever the answer.

Hermetic: ``send`` is the module's own seam, re-pointed at a recorder here.
"""

from typing import Any

import httpx
import pytest

from src.core import prompt_enhance
from src.core.llmkit import LLMRequestError
from src.core.prompts import ENHANCE_PROMPT, ENHANCE_TRANSLATE_LINE

#: The connection every case here runs on.
CONNECTION = prompt_enhance.Connection(
    model="the-model",
    server_url="http://enhance.test/v1",
    api_key="the-key",
    sampling={"temperature": 0.2},
)


class Seam:
    """``send`` replaced by a recorder with a scripted answer or failure."""

    def __init__(
        self,
        monkeypatch: pytest.MonkeyPatch,
        answer: Any = "Rewritten.",
        failure: BaseException | None = None,
    ) -> None:
        self.calls: list[dict[str, Any]] = []
        self.answer = answer
        self.failure = failure
        monkeypatch.setattr(prompt_enhance, "send", self._send)

    def _send(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        if self.failure is not None:
            raise self.failure
        # A mapping answer is a whole body; a string is the text to carry in one.
        if isinstance(self.answer, dict):
            return self.answer
        return {"choices": [{"message": {"role": "assistant", "content": self.answer}}]}


class TestTheQuestion:
    """The draft and nothing else, framed by :func:`core.prompts.enhance_messages`."""

    def test_the_draft_is_the_user_message_and_the_agent_has_no_voice(
        self, monkeypatch
    ):
        seam = Seam(monkeypatch, answer="Rewritten.")
        prompt_enhance.enhance(CONNECTION, "fix this mesage")
        system, user = seam.calls[0]["messages"]
        assert system["role"] == "system"
        assert system["content"].startswith(ENHANCE_PROMPT)
        assert user == {"role": "user", "content": "fix this mesage"}

    def test_translate_adds_one_line_and_moves_nothing_else(self, monkeypatch):
        seam = Seam(monkeypatch)
        prompt_enhance.enhance(CONNECTION, "salut")
        prompt_enhance.enhance(CONNECTION, "salut", translate=True)
        plain, translated = seam.calls[0]["messages"], seam.calls[1]["messages"]
        assert translated[0]["content"] == plain[0]["content"] + ENHANCE_TRANSLATE_LINE
        assert translated[1] == plain[1]

    def test_the_connection_travels_with_the_question(self, monkeypatch):
        seam = Seam(monkeypatch, answer="Rewritten.")
        prompt_enhance.enhance(CONNECTION, "hello")
        call = seam.calls[0]
        assert call["model"] == "the-model"
        assert call["server_url"] == "http://enhance.test/v1"
        assert call["api_key"] == "the-key"
        assert call["sampling"] == {"temperature": 0.2}

    def test_no_usage_number_travels_back(self, monkeypatch):
        Seam(monkeypatch, answer="Rewritten.")
        answer = prompt_enhance.enhance(CONNECTION, "hello")
        assert set(answer) == {"outcome", "text", "sentence"}


class TestTheThreeAnswers:
    """``ok`` carries the text; ``failed`` names which failure it was."""

    def test_a_rewritten_message_is_the_answer(self, monkeypatch):
        Seam(monkeypatch, answer="  Please fix this message.  ")
        answer = prompt_enhance.enhance(CONNECTION, "fix this mesage")
        # The padding around the model's text is the only thing stripped.
        assert answer == {
            "outcome": "ok",
            "text": "Please fix this message.",
            "sentence": None,
        }

    def test_a_refused_call_answers_the_endpoints_own_sentence(self, monkeypatch):
        refused = LLMRequestError(503, "overloaded", "http://enhance.test/v1/completions")
        Seam(monkeypatch, failure=refused)
        answer = prompt_enhance.enhance(CONNECTION, "hello")
        assert answer["outcome"] == "failed"
        assert answer["sentence"] == str(refused)
        assert answer["text"] == ""

    def test_a_call_that_never_answered_is_a_different_sentence(self, monkeypatch):
        Seam(monkeypatch, failure=httpx.TransportError("no route"))
        answer = prompt_enhance.enhance(CONNECTION, "hello")
        assert answer["sentence"].startswith(prompt_enhance.UNREACHABLE_LEAD)

    def test_an_answer_that_said_nothing_is_a_third_sentence(self, monkeypatch):
        Seam(monkeypatch, answer="   \n ")
        assert prompt_enhance.enhance(CONNECTION, "hello")["sentence"] == (
            prompt_enhance.BLANK_SENTENCE
        )

    def test_a_body_with_no_answer_at_all_reads_as_said_nothing(self, monkeypatch):
        for payload in ({}, {"choices": []}, {"choices": [{"message": {}}]}):
            Seam(monkeypatch, answer=payload)
            assert prompt_enhance.enhance(CONNECTION, "hello")["outcome"] == "failed"

    def test_a_broken_answer_is_a_named_failure_not_a_crash(self, monkeypatch):
        Seam(monkeypatch, failure=RuntimeError("boom"))
        answer = prompt_enhance.enhance(CONNECTION, "hello")
        assert answer["outcome"] == "failed"
        assert answer["sentence"].startswith(prompt_enhance.FAILED_LEAD)


class TestOneAttempt:
    """No retry, no sleep: one call and one answer, whatever came back."""

    @pytest.mark.parametrize("failure", [None, LLMRequestError(500, "x", "http://x/v1")])
    def test_the_seam_is_called_once(self, monkeypatch, failure):
        seam = Seam(monkeypatch, answer="Rewritten.", failure=failure)
        prompt_enhance.enhance(CONNECTION, "hello")
        assert len(seam.calls) == 1
