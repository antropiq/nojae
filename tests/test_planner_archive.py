"""The Planner's archive write: one move, handed to the planner connector.

The route judges no transition and reads no row — the connector owns the state
machine — so every case here is about the **handing**: what the route calls the
hub with, what it answers when the connector answers, and what it refuses when
the connector is off, absent or dead. The hub is a double, so no connector
process runs and nothing is written.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.core.messages import render
from tests.conftest import NO_HUB, WorkspaceClient, set_workspace_hubs

#: The specification the cases archive, and the connector's own refusal sentence.
DOCUMENTATION = 7
REFUSAL = (
    "A documentation cannot go from in_progress to archived (the state machine "
    "has no such move). The row is untouched."
)


class PlannerHub:
    """The MCP hub double: it offers one verb, and answers what a case scripts.

    An ``answer`` that is an exception is **raised** by the call, which is how a
    timeout or a dead client reaches the route.
    """

    def __init__(self, answer: Any, *, offers_verb: bool = True) -> None:
        self.answer = answer
        self.offers_verb = offers_verb
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    def active_tool_defs(
        self, connector_ids: list[str]
    ) -> tuple[list[Any], dict[str, str]]:
        if not self.offers_verb:
            return [], {}
        return [], {"set_documentation_status": connector_ids[0]}

    def call_tool_sync(
        self, connector_id: str, name: str, arguments: dict[str, Any]
    ) -> str:
        self.calls.append((connector_id, name, arguments))
        if isinstance(self.answer, BaseException):
            raise self.answer
        return self.answer


@pytest.fixture
def archive_client(tmp_path: Path) -> Any:
    """The app over a folder of its own, whose planner connector is on."""
    with TestClient(create_app()) as client:
        yield WorkspaceClient(client, tmp_path)


def archive(client: Any, hub: Any, *, body: dict[str, Any] | None = None,
            language: str | None = None) -> Any:
    """One ``POST /api/planner/archive`` over a workspace holding ``hub``."""
    set_workspace_hubs(client.app, root=client.root, mcp=hub)
    headers = {"Accept-Language": language} if language else {}
    payload = {"documentation": DOCUMENTATION} if body is None else body
    return client.post("/api/planner/archive", json=payload, headers=headers)


def declare_planner_off(root: Path) -> None:
    """Record the connector's switch in the workspace's own declaration."""
    folder = root / ".nojae"
    folder.mkdir(exist_ok=True)
    (folder / "mcp-settings.json").write_text(
        json.dumps({"planner": {"enable": False}}), encoding="utf-8"
    )


def unreachable(language: str | None = None) -> str:
    """The route's own "the connector is not answering" sentence."""
    return render("planner.archive_connector_unreachable", {}, language)


class TestTheMoveIsHandedToTheConnector:
    """The route's whole job: one tool call, and its answer read back."""

    def test_the_moved_document_is_the_answer_and_the_verb_is_called_once(
        self, archive_client: Any
    ):
        hub = PlannerHub(json.dumps({"id": DOCUMENTATION, "status": "archived"}))

        answered = archive(archive_client, hub)

        assert answered.status_code == 200
        assert answered.json() == {
            "documentation": DOCUMENTATION, "status": "archived",
        }
        assert hub.calls == [(
            "planner", "set_documentation_status",
            {"documentation_id": DOCUMENTATION, "status": "archived"},
        )]

    def test_the_connectors_refusal_is_relayed_verbatim(self, archive_client: Any):
        hub = PlannerHub(f"Error: {REFUSAL}")

        refused = archive(archive_client, hub)

        assert refused.status_code == 422
        assert refused.json()["detail"] == REFUSAL

    def test_a_missing_id_is_refused_before_anything_is_admitted(
        self, archive_client: Any
    ):
        hub = PlannerHub(json.dumps({"id": DOCUMENTATION, "status": "archived"}))

        for body in ({}, {"documentation": 0}):
            refused = archive(archive_client, hub, body=body)
            assert refused.status_code == 422, body
            assert refused.json()["detail"] == render(
                "planner.archive_missing", {}, None
            )
        assert hub.calls == []


class TestTheConnectorCannotBeReachedAtAll:
    """Switched off, absent, or dead: a sentence, and nothing written."""

    def test_a_switched_off_connector_is_refused_and_the_hub_is_not_called(
        self, archive_client: Any, tmp_path: Path
    ):
        declare_planner_off(tmp_path)
        hub = PlannerHub(json.dumps({"id": DOCUMENTATION, "status": "archived"}))

        refused = archive(archive_client, hub)

        assert refused.status_code == 422
        assert refused.json()["detail"] == render(
            "planner.archive_connector_off", {}, None
        )
        assert hub.calls == []

    def test_the_apps_own_refusal_follows_the_request(self, archive_client: Any,
                                                      tmp_path: Path):
        declare_planner_off(tmp_path)

        refused = archive(archive_client, PlannerHub("{}"), language="fr")

        assert refused.status_code == 422
        assert refused.json()["detail"] == render(
            "planner.archive_connector_off", {}, "fr"
        )
        assert refused.json()["detail"] != render(
            "planner.archive_connector_off", {}, None
        )

    def test_a_hub_offering_no_status_verb_is_refused(self, archive_client: Any):
        hub = PlannerHub("{}", offers_verb=False)

        refused = archive(archive_client, hub, language="de")

        assert refused.status_code == 422
        assert refused.json()["detail"] == unreachable("de")
        assert hub.calls == []

    def test_a_workspace_with_no_manager_at_all_is_refused(self, archive_client: Any):
        refused = archive(archive_client, NO_HUB)

        assert refused.status_code == 422
        assert refused.json()["detail"] == unreachable()

    def test_a_call_that_raises_is_refused_rather_than_a_server_error(
        self, archive_client: Any
    ):
        hub = PlannerHub(RuntimeError("the connector session is gone"))

        refused = archive(archive_client, hub)

        assert refused.status_code == 422
        assert refused.json()["detail"] == unreachable()
