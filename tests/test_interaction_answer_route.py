"""``POST /api/chat/answer``: the click that reaches the parked turn.

The route is the door, not the room: these cases plant the question themselves,
so what is pinned is what the door does with a pair that holds a question, a
pair that holds none, and an id that is not the one the slot holds. The park
itself belongs to ``tests/test_interaction_tool.py``; here a parked reply is a
thread blocking in ``interaction.wait``, which is all the route can see of it.
"""

import threading
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.routes import SESSION_HEADER
from src.api.server import create_app
from src.core import interaction
from src.core import workspace as workspace_seam
from src.core.messages import render
from tests.conftest import workspace_params

#: The route the whole suite is about.
ROUTE = "/api/chat/answer"

#: How long a case waits for a parked worker to come back: a guard against a hung
#: thread, never a duration the behaviour depends on.
_GUARD_SECONDS = 10

#: A label that only survives a verbatim reading.
_LABEL = "In the database, pinned to the active workspace"


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """The app, with the hubs redirected so a temp folder is a workspace.

    The redirect is what keeps the seam's deny-list out of the way: the workspace
    under test is a throw-away folder, and a committed prefix list must not decide
    whether it is one.
    """
    from src.core import lsphub, mcphub

    empty = tmp_path / "mcp-settings.json"
    empty.write_text("{}", encoding="utf-8")
    monkeypatch.setattr(mcphub.constants, "MCP_SETTINGS_PATH", empty)
    connectors = tmp_path / "lsp_connectors"
    connectors.mkdir()
    (connectors / "restricted-paths.txt").write_text("/etc\n", encoding="utf-8")
    monkeypatch.setattr(lsphub.constants, "LSP_CONNECTORS_DIR", connectors)
    monkeypatch.setattr(
        lsphub.constants, "LSP_RESTRICTED_PATHS", connectors / "restricted-paths.txt"
    )
    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def root(tmp_path: Path) -> str:
    """The folder the seam hands the route for ``tmp_path``."""
    resolved, refusal = workspace_seam.resolve(str(tmp_path))
    assert resolved is not None, refusal
    return resolved.root


@pytest.fixture
def slot(root: str) -> Iterator[tuple[str, str]]:
    """One free ``(folder, session)`` pair, released once the case is over."""
    pair = (root, str(uuid.uuid4()))
    yield pair
    interaction.release(*pair)


def park(
    folder: str, session: str,
) -> tuple[interaction.Pending, threading.Event, list[interaction.WaitEnd]]:
    """A question on the slot, and a thread parked in the wait that ends it.

    The worker does not release the slot: the real one does (in its own
    ``finally``), and this stand-in is here to show what the route wakes, not to
    re-run the turn's ending.
    """
    pending = interaction.ask(
        folder, session, "Where is the answer kept?", ["In the database", "On disk"]
    )
    woke = threading.Event()
    ends: list[interaction.WaitEnd] = []

    def run() -> None:
        ends.append(interaction.wait(pending))
        woke.set()

    threading.Thread(target=run, daemon=True).start()
    return pending, woke, ends


def post(
    client: TestClient,
    root: str,
    session: str,
    body: dict[str, Any],
    language: str | None = None,
) -> Any:
    """One answer request on this pair, in ``language`` when one is named."""
    headers = {SESSION_HEADER: session}
    if language is not None:
        headers["Accept-Language"] = language
    return client.post(
        ROUTE, params=workspace_params(root), headers=headers, json=body
    )


def waited_for(woke: threading.Event) -> None:
    """The parked worker came back out of the wait."""
    assert woke.wait(_GUARD_SECONDS), "the parked worker never came back"


# --- the click that lands -----------------------------------------------------


class TestTheClickThatLands:
    def test_an_answer_to_the_pending_question_wakes_the_worker_with_that_label(
        self, client: TestClient, slot: tuple[str, str]
    ):
        folder, session = slot
        pending, woke, ends = park(folder, session)
        response = post(client, folder, session, {"questionId": pending.question_id,
                                                 "label": _LABEL})
        assert response.status_code == 200, response.text
        waited_for(woke)
        assert ends == [interaction.WaitEnd.ANSWERED]
        assert pending.answer == _LABEL

    def test_a_close_wakes_the_worker_and_marks_the_slot_declined(
        self, client: TestClient, slot: tuple[str, str]
    ):
        folder, session = slot
        pending, woke, ends = park(folder, session)
        response = post(client, folder, session, {"questionId": pending.question_id,
                                                 "dismiss": True})
        assert response.status_code == 200, response.text
        waited_for(woke)
        assert ends == [interaction.WaitEnd.DISMISSED]
        assert interaction.declined(folder, session)


# --- the clicks that do not ----------------------------------------------------


class TestAnAnswerThatDoesNotLand:
    def test_a_pair_holding_no_question_is_refused_naming_it(self, client, slot):
        folder, session = slot
        response = post(client, folder, session, {"questionId": "not-asked",
                                                 "label": "Yes"})
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == render(
            "chat.answer.none_pending", {"root": folder}, None
        )

    def test_an_id_that_is_not_the_pending_one_is_refused(self, client, slot):
        folder, session = slot
        park(folder, session)
        response = post(client, folder, session, {"questionId": "some-other-id",
                                                 "label": "Yes"})
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == render(
            "chat.answer.other_question", {"root": folder}, None
        )

    @pytest.mark.parametrize("dismiss", [False, True], ids=["answer", "dismiss"])
    def test_a_question_already_settled_refuses_a_second_one_without_moving_it(
        self, client, slot, dismiss: bool
    ):
        """A late click changes nothing (W7): the settled answer stands."""
        folder, session = slot
        pending = interaction.ask(folder, session, "Which one?", ["Yes", "No"])
        settled = (
            interaction.dismiss(folder, session, pending.question_id)
            if dismiss
            else interaction.answer(folder, session, pending.question_id, "Yes")
        )
        assert settled is interaction.Settle.ANSWERED
        answer, dismissed = pending.answer, pending.dismissed
        body = (
            {"questionId": pending.question_id, "dismiss": True}
            if dismiss
            else {"questionId": pending.question_id, "label": "No"}
        )
        response = post(client, folder, session, body)
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == render(
            "chat.answer.already_answered", {"root": folder}, None
        )
        assert (pending.answer, pending.dismissed) == (answer, dismissed)

    def test_a_sibling_tab_cannot_answer_this_tabs_question(self, client, root):
        """The pair is the slot: another tab's answer is refused and changes nothing."""
        this, sibling = str(uuid.uuid4()), str(uuid.uuid4())
        pending, woke, _ends = park(root, this)
        refused = post(client, root, sibling, {"questionId": pending.question_id,
                                              "label": "On disk"})
        assert refused.status_code == 409, refused.text
        assert refused.json()["detail"] == render(
            "chat.answer.none_pending", {"root": root}, None
        )
        # The asking tab's question is still its own, and still answered by it.
        assert not pending.settled.is_set()
        assert post(client, root, this, {"questionId": pending.question_id,
                                        "label": "On disk"}).status_code == 200
        assert woke.wait(_GUARD_SECONDS)
        assert pending.answer == "On disk"


# --- what is refused before anything is looked up -------------------------------


class TestTheSeamAnswersFirst:
    def test_a_folder_that_resolves_to_a_refusal_never_reaches_the_registry(
        self, client: TestClient, tmp_path: Path
    ):
        gone = tmp_path / "no-such-project"
        response = client.post(
            ROUTE,
            params=workspace_params(gone),
            headers={SESSION_HEADER: str(uuid.uuid4())},
            json={"questionId": "not-asked", "label": "Yes"},
        )
        assert response.status_code == 422, response.text
        # The seam's own sentence — not the session header's, and not a 409 about
        # the folder a lookup would have reached.
        assert SESSION_HEADER not in str(response.json()["detail"])
        assert response.json()["detail"] == workspace_seam.resolve(str(gone))[1]

    def test_a_request_naming_no_tab_is_refused_by_the_seams_own_header_rule(
        self, client: TestClient, root: str
    ):
        response = client.post(
            ROUTE,
            params=workspace_params(root),
            json={"questionId": "not-asked", "label": "Yes"},
        )
        assert response.status_code == 422, response.text
        assert SESSION_HEADER in str(response.json()["detail"])

    @pytest.mark.parametrize(
        "body",
        [
            pytest.param({"questionId": "q", "label": "Yes", "dismiss": True},
                         id="both-ways"),
            pytest.param({"questionId": "q"}, id="neither"),
        ],
    )
    def test_a_body_naming_both_ways_or_neither_is_a_422(
        self, client: TestClient, slot: tuple[str, str], body: dict[str, Any]
    ):
        folder, session = slot
        response = post(client, folder, session, body)
        assert response.status_code == 422, response.text


# --- the refusals in the language asked for -------------------------------------


class TestTheRefusalsTravelInTheRequestLanguage:
    """Every refusal is a catalogue key, so it answers in the language asked for."""

    def test_a_pair_holding_no_question_refuses_in_french(
        self, client: TestClient, slot: tuple[str, str]
    ):
        folder, session = slot
        response = post(
            client, folder, session, {"questionId": "never", "label": "Yes"}, "fr"
        )
        assert response.json()["detail"] == render(
            "chat.answer.none_pending", {"root": folder}, "fr"
        )

    def test_an_id_that_is_not_the_pending_one_refuses_in_french(
        self, client: TestClient, slot: tuple[str, str]
    ):
        folder, session = slot
        park(folder, session)
        response = post(
            client, folder, session,
            {"questionId": "not-this-one", "label": "Yes"}, "fr",
        )
        assert response.json()["detail"] == render(
            "chat.answer.other_question", {"root": folder}, "fr"
        )

    def test_a_question_already_settled_refuses_in_french(
        self, client: TestClient, slot: tuple[str, str]
    ):
        folder, session = slot
        pending, _woke, _ends = park(folder, session)
        interaction.answer(folder, session, pending.question_id, "Yes")
        response = post(
            client, folder, session,
            {"questionId": pending.question_id, "label": "No"}, "fr",
        )
        assert response.json()["detail"] == render(
            "chat.answer.already_answered", {"root": folder}, "fr"
        )
