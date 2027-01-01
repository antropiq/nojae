"""The composer's enhance ask: what ``POST /api/prompt-enhance`` owes the app.

The rewriting itself is :mod:`src.core.prompt_enhance`'s, and its rules are
judged in ``tests/test_prompt_enhance.py``. What lives here is the transport's
short list of promises:

* **the agent named by the body is the one asked.** The connection is resolved
  from that ``agentMode``, an unknown id is a 422 naming the field, and an agent
  with no model refuses with :func:`src.config.agent_connection_refusal`'s own
  sentence — never another agent's model answering for it.
* **the draft travels verbatim.** The route frames nothing and rewrites nothing:
  the user message the model is handed is the text the field held.
* **``translate`` is the only difference between the two asks** — the question
  adds one line and nothing else moves.
* **a blank draft is a 422**, and no call is made for it.
* **a failed step is an answer at 200** carrying its sentence, and the seam was
  called exactly once: one attempt, never a retry.
* **it is installation-scoped**: no folder field is asked for, so a request
  naming a folder that has gone still answers.

Hermetic: the only model is ``prompt_enhance.send`` re-pointed at a recorder, and
the store is this test's own temporary one.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.config import agent_connection_refusal
from src.core import appdb, prompt_enhance
from src.core.llmkit import LLMRequestError
from src.core.messages import render
from src.core.prompts import ENHANCE_PROMPT, ENHANCE_TRANSLATE_LINE
from tests.conftest import neutralise_store

#: The agent every request here names — one of the seeded rows.
AGENT = "code"

#: The endpoint this test's store points at.
SERVER = "http://enhance.test:8080/v1"


class Seam:
    """``prompt_enhance.send`` replaced by a recorder with a scripted answer.

    The module's own seam function is the one patchable name, so a test captures
    the request and chooses the answer without patching ``llmkit`` for the whole
    process.
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.calls: list[dict[str, Any]] = []
        self.answer: Any = "A rewritten message."
        self.failure: BaseException | None = None
        monkeypatch.setattr(prompt_enhance, "send", self._send)

    def _send(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        if self.failure is not None:
            raise self.failure
        return {"choices": [{"message": {"role": "assistant", "content": self.answer}}]}

    @property
    def system(self) -> str:
        """The question's system message, as the last call handed it over."""
        return self.calls[-1]["messages"][0]["content"]

    @property
    def draft(self) -> str:
        """The user message the draft arrived as, from the last call."""
        return self.calls[-1]["messages"][1]["content"]


@pytest.fixture
def seam(monkeypatch: pytest.MonkeyPatch) -> Seam:
    return Seam(monkeypatch)


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[TestClient]:
    """The app on this test's own store and its own configured connection."""
    neutralise_store(monkeypatch, tmp_path, serverUrl=SERVER, endpoint="enhance-model")
    with TestClient(create_app()) as test_client:
        yield test_client


def enhance(client: TestClient, **body: Any):
    """One enhance post: the named agent, the given draft, and its extras."""
    return client.post(
        "/api/prompt-enhance",
        json={"agentMode": AGENT, "draft": "fix this mesage", **body},
    )


class TestTheAgentNamedByTheBodyIsTheOneAsked:
    """One resolution per request, and no default to fall back to."""

    def test_the_answer_carries_the_rewritten_message(self, client, seam):
        seam.answer = "Please fix this message."
        response = enhance(client)
        assert response.status_code == 200, response.text
        assert response.json() == {
            "outcome": "ok",
            "text": "Please fix this message.",
            "sentence": None,
            "translated": False,
        }

    def test_the_call_runs_on_the_agents_connection(self, client, seam):
        enhance(client)
        call = seam.calls[-1]
        assert call["model"] == "enhance-model"
        assert call["server_url"] == SERVER

    def test_the_resolved_connection_travels_whole_into_the_ask(
        self, client, seam, monkeypatch, tmp_path
    ):
        """Key and sampling travel with model and server: nothing is dropped."""
        neutralise_store(
            monkeypatch,
            tmp_path,
            serverUrl=SERVER,
            endpoint="enhance-model",
            serverApiKey="sk-pin-1",
            temperature=0.7,
        )
        enhance(client)
        call = seam.calls[-1]
        assert call["api_key"] == "sk-pin-1"
        assert call["sampling"]["temperature"] == 0.7

    def test_the_draft_travels_verbatim(self, client, seam):
        enhance(client, draft="  add a test for\nthe composer  ")
        # The outside is padding, not the message; the framing is core's, and the
        # draft is the whole of the user message.
        assert seam.draft == "add a test for\nthe composer"
        assert len(seam.calls[-1]["messages"]) == 2

    def test_an_unknown_agent_names_it_and_calls_no_model(self, client, seam):
        response = client.post(
            "/api/prompt-enhance", json={"agentMode": "nobody", "draft": "hello"}
        )
        assert response.status_code == 422, response.text
        assert "nobody" in response.json()["detail"]
        assert seam.calls == []

    def test_an_agent_with_no_model_refuses_with_the_chat_refusal(
        self, client, seam, monkeypatch, tmp_path
    ):
        """The same sentence the composer, the app bar and a turn already say."""
        neutralise_store(monkeypatch, tmp_path, absent=True)
        response = enhance(client)
        assert response.status_code == 422, response.text
        row, _findings = appdb.resolve_agent(AGENT)
        assert response.json()["detail"] == agent_connection_refusal(row, None)
        assert seam.calls == []


class TestTranslateIsTheOnlyDifferenceBetweenTheTwoAsks:
    """``translate`` adds one line to the question, and nothing else moves."""

    def test_the_ordinary_ask_says_nothing_about_language(self, client, seam):
        enhance(client)
        assert seam.system.startswith(ENHANCE_PROMPT)
        assert ENHANCE_TRANSLATE_LINE not in seam.system

    def test_the_translated_ask_adds_the_english_line(self, client, seam):
        enhance(client, draft="écris une petite fonction", translate=True)
        assert seam.system == ENHANCE_PROMPT + ENHANCE_TRANSLATE_LINE
        assert seam.draft == "écris une petite fonction"

    def test_the_answer_says_whether_it_was_translated(self, client, seam):
        assert enhance(client, translate=True).json()["translated"] is True
        assert enhance(client).json()["translated"] is False


class TestTheDraftIsRefusedBeforeAnyCall:
    """Nothing to rewrite is a named request, not a question."""

    def test_a_blank_draft_is_a_422_naming_the_field(self, client, seam):
        response = enhance(client, draft="   ")
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == render("prompt.empty_draft", {}, None)
        assert seam.calls == []


class TestAFailedStepIsAnAnswerToRender:
    """One attempt, one sentence, at 200: the user presses the button again."""

    def test_a_refused_call_answers_with_the_endpoints_own_sentence(self, client, seam):
        seam.failure = LLMRequestError(401, "bad key", f"{SERVER}/chat/completions")
        response = enhance(client)
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["outcome"] == "failed"
        assert body["text"] == ""
        assert body["sentence"] == str(seam.failure)

    def test_an_empty_answer_is_named_rather_than_swallowed(self, client, seam):
        seam.answer = "   \n "
        response = enhance(client)
        assert response.status_code == 200
        assert response.json()["outcome"] == "failed"
        assert response.json()["sentence"] == prompt_enhance.BLANK_SENTENCE

    def test_the_seam_is_called_exactly_once(self, client, seam):
        seam.failure = prompt_enhance.FAILED_LEAD + "boom"
        enhance(client)
        assert len(seam.calls) == 1


class TestNoFolderIsAskedFor:
    """Installation-scoped, so a tab whose folder has gone can still ask."""

    def test_a_request_naming_a_folder_that_has_gone_still_answers(
        self, client, seam, tmp_path
    ):
        gone = tmp_path / "was-a-project"
        gone.mkdir()
        response = client.post(
            "/api/prompt-enhance",
            params={"workspace": str(gone)},
            json={"agentMode": AGENT, "draft": "hello"},
        )
        gone.rmdir()
        assert response.status_code == 200, response.text
        assert response.json()["outcome"] == "ok"
