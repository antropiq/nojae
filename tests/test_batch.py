"""Tests for batch mode's backend surface: the two store-backed lot reads,
``batchContext``, and the claim a launch takes on its workspace.

**The lot is one workspace's lot**: every request here names its workspace through
:func:`~tests.conftest.workspace_params` — the harness's one spelling of the field
— so what is measured is the field, never a fallback. Every folder is a throw-away
``tmp_path`` one and every row is the suite's own temporary store, so nothing here
reads the repository's own planning rows or its ``nojae.db``.
"""

import ast
import inspect
import json
import threading
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from mcp_connectors import planning_shared
from src.api import routes
from src.api.routes import SESSION_HEADER
from src.api.routes import chat as api_chat
from src.api.routes import config as api_config
from src.api.routes import state as routes_state
from src.api.routes.background_lot import REQUIRED_MCP_CONNECTORS
from src.api.server import create_app
from src.core import agent_modes_defaults as modes_defaults
from src.core import appdb
from src.core import batch as batch_core
from src.core import chat as chat_core
from src.core import workspace as workspace_seam
from tests.conftest import (
    WorkspaceClient,
    endpoint_stub,
    neutralise_store,
    workspace_params,
)
from tests.test_workspace_seam import routes_tree_source

#: The checkout, for the one structural case below: it reads the API's sources as
#: text to check that both batch routes go through the seam's reader. Nothing
#: here touches this checkout's planning rows — every folder under test is a
#: ``tmp_path`` one (spec: "tests stay hermetic").
REPO_ROOT = Path(__file__).resolve().parent.parent


def route_registrations(source_text: str) -> list[dict[str, Any]]:
    """Every route the API registers, as ``{"verb", "path", "handler"}``.

    Read out of the decorator call rather than matched as a substring, so what is
    judged is the *registration* — a docstring naming a route cannot trip the
    guard, and a new route cannot hide from it. The same helper
    ``tests/test_workspace_seam.py`` uses, for the same reason.
    """
    found: list[dict[str, Any]] = []
    for node in ast.walk(ast.parse(source_text)):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for decorator in node.decorator_list:
            call = decorator if isinstance(decorator, ast.Call) else None
            if call is None or not isinstance(call.func, ast.Attribute):
                continue
            if not call.args or not isinstance(call.args[0], ast.Constant):
                continue
            route_path = call.args[0].value
            if isinstance(route_path, str):
                found.append(
                    {"verb": call.func.attr, "path": route_path, "handler": node}
                )
    return found



@pytest.fixture
def batch_client(tmp_path: Path):
    """The app, naming ``tmp_path`` on every request it makes.

    Wrapped in :class:`~tests.conftest.WorkspaceClient`: a suite whose client
    names its folder cannot send a workspace-scoped request that names none, so
    what these rows measure is the **field**. A row that wants a *second* folder
    passes its own ``workspace`` in ``params`` — the client keeps the caller's
    value — which is how the two-workspace cases below are built.
    """
    with TestClient(create_app()) as client:
        yield WorkspaceClient(client, tmp_path)


#: The stamp a row this suite writes by hand carries — UTC, ISO-8601, as the app
#: writes its own.
NOW = datetime.now(UTC).isoformat(timespec="seconds")


def add_task(
    documentation_id: int,
    position: int,
    title: str,
    content: str = "",
    *,
    picture: bool = False,
    state: str = "ready",
) -> int:
    """One task row of a lot, written through the store's write seam."""
    appdb._write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            documentation_id,
            title,
            content,
            position,
            1 if picture else 0,
            state,
            NOW,
            NOW,
        ),
    )
    found = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ? AND position = ?"),
        (documentation_id, position),
    )
    return found[0][0]


def set_status(documentation_id: int, status: str) -> None:
    """Write a documentation's status straight to the row."""
    appdb._write(
        "UPDATE documentations SET status = ? WHERE id = ?",
        (status, documentation_id),
    )


def make_lot(
    folder: Path,
    title: str = "Checkout",
    *,
    status: str = "taskified",
    tasks: tuple[str, ...] = ("First", "Second"),
    big_picture: str = "# Map",
) -> dict[str, Any]:
    """One documentation with its map and its tasks, and the ids involved.

    The rows are written through the app's own accessors and one insert, because
    a case about the *reads* should not depend on the connector's write verbs:
    what the reads answer is the point, and a row no verb could have written is
    still a row they must list.
    """
    document = appdb.planning_add_documentation(folder, title, "# Spec")
    documentation_id = document["id"]
    picture = add_task(documentation_id, 0, "The map", big_picture, picture=True)
    ids = [
        add_task(documentation_id, index, name, f"# {name}")
        for index, name in enumerate(tasks, start=1)
    ]
    if status != "draft":
        set_status(documentation_id, "ready")
    if status not in ("draft", "ready"):
        set_status(documentation_id, status)
    return {
        "documentation": documentation_id,
        "picture": picture,
        "tasks": ids,
        "title": title,
    }


def documentations(client: TestClient, *, about: Any = None):
    """One ``GET /api/batch/documentations``, about ``about`` when a row names another folder."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/batch/documentations", params=params)


def listing(client: TestClient, documentation: Any, *, about: Any = None):
    """One ``GET /api/batch/tasks``, about ``about`` when a row names another folder."""
    params: dict[str, Any] = {"documentation": str(documentation)}
    if about is not None:
        params.update(workspace_params(about))
    return client.get("/api/batch/tasks", params=params)


class TestTheDocumentationList:
    """The dropdown's source: the launchable documents, with their task count."""

    def test_taskified_and_in_progress_documents_are_offered_with_their_task_count(
        self, batch_client: TestClient, tmp_path: Path
    ):
        kept = make_lot(tmp_path, "Checkout", tasks=("First", "Second"))
        make_lot(tmp_path, "Still drafting", status="draft")
        make_lot(tmp_path, "Locked only", status="ready")
        make_lot(tmp_path, "Archived", status="archived")
        # A lot a run left behind is offered so it can be restarted; a lot a run
        # finished is not, because that is the state a completed lot ends in.
        running = make_lot(tmp_path, "Running", status="in_progress")
        make_lot(tmp_path, "Already ran", status="done")

        body = documentations(batch_client).json()

        assert body["workspace"] == str(tmp_path.resolve())
        # The map is context, not a step of the run: it is not counted.
        assert body["documentations"] == [
            {
                "id": kept["documentation"],
                "title": "Checkout",
                "taskCount": 2,
            },
            {
                "id": running["documentation"],
                "title": "Running",
                "taskCount": 2,
            },
        ]

    def test_the_list_names_the_agent_its_lots_run_in(
        self, batch_client: TestClient, tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """A lot has no agent of its own, and the client never spells one either.

        The runner's id is served with the lots it will run, which is what lets the
        dialog put the composer on it at the launch without naming it.
        """
        make_lot(tmp_path, tasks=("First",))
        neutralise_store(monkeypatch, tmp_path,
                         serverUrl="http://test-server:8080/v1",
                         endpoint="test-model")

        body = documentations(batch_client).json()

        assert body["runnerAgent"] == {
            "id": modes_defaults.TASK_RUNNER_MODE_ID,
            "label": modes_defaults.TASK_RUNNER_LABEL,
            "runnable": True,
        }

    def test_a_runner_agent_with_no_model_is_reported_as_unrunnable(
        self, batch_client: TestClient, tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ):
        """No model on the runner's row is a refused launch, said in the list."""
        make_lot(tmp_path, tasks=("First",))
        neutralise_store(monkeypatch, tmp_path,
                         serverUrl="http://test-server:8080/v1",
                         endpoint="test-model",
                         agents_without_model=(modes_defaults.TASK_RUNNER_MODE_ID,))

        body = documentations(batch_client).json()

        assert body["runnerAgent"]["runnable"] is False

    def test_a_workspace_nobody_planned_in_answers_an_empty_list(
        self, batch_client: TestClient
    ):
        """There is no folder to be missing: "nothing here yet" is a 200 and []."""
        response = documentations(batch_client)

        assert response.status_code == 200
        assert response.json()["documentations"] == []

    def test_each_workspace_is_offered_its_own_documents(
        self, batch_client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        make_lot(tmp_path, "Mine")
        make_lot(other, "Theirs")

        mine = documentations(batch_client).json()["documentations"]
        theirs = documentations(batch_client, about=other).json()["documentations"]

        assert [row["title"] for row in mine] == ["Mine"]
        assert [row["title"] for row in theirs] == ["Theirs"]

    def test_a_refused_workspace_is_the_seams_sentence(
        self, batch_client: TestClient, tmp_path: Path
    ):
        ghost = tmp_path / "gone-project"
        _resolved, sentence = workspace_seam.resolve(str(ghost))

        response = documentations(batch_client, about=ghost)

        assert response.status_code == 422
        assert response.json()["detail"] == sentence

    def test_the_read_serves_the_connectors_the_launch_gate_requires(
        self, batch_client: TestClient
    ):
        """The dialog's guard judges the gate's own list, served as data."""
        body = documentations(batch_client).json()

        assert body["requiredConnectors"] == [
            {"id": connector_id, "what": what}
            for connector_id, what in REQUIRED_MCP_CONNECTORS
        ]
        # The order is the gate's: it is what the sentence names, in that order.
        assert [row["id"] for row in body["requiredConnectors"]] == [
            connector_id for connector_id, _what in REQUIRED_MCP_CONNECTORS
        ]

    def test_the_served_list_does_not_depend_on_the_workspace(
        self, batch_client: TestClient, tmp_path: Path
    ):
        """The gate's list is the app's, so every workspace is served the same."""
        other = tmp_path / "project-b"
        other.mkdir()

        mine = documentations(batch_client).json()["requiredConnectors"]
        theirs = documentations(batch_client, about=other).json()["requiredConnectors"]

        assert mine == theirs


class TestTheLotRead:
    """The lot: the map's body and each task's identity — never a task body."""

    def test_the_lot_carries_the_map_body_and_each_task_identity(
        self, batch_client: TestClient, tmp_path: Path
    ):
        lot = make_lot(tmp_path, big_picture="# The map\n\nEvery step, in order.")

        body = listing(batch_client, lot["documentation"]).json()

        assert body["workspace"] == str(tmp_path.resolve())
        assert body["id"] == lot["documentation"]
        assert body["title"] == "Checkout"
        assert body["status"] == "taskified"
        assert body["bigPicture"]["content"] == "# The map\n\nEvery step, in order."
        assert [task["position"] for task in body["tasks"]] == [1, 2]
        assert [task["title"] for task in body["tasks"]] == ["First", "Second"]
        assert [task["id"] for task in body["tasks"]] == lot["tasks"]
        assert {task["state"] for task in body["tasks"]} == {"ready"}
        assert body["taskCount"] == 2

    def test_each_task_travels_with_its_body(
        self, batch_client: TestClient, tmp_path: Path
    ):
        """A task's markdown **is** its turn's message: the lot read hands it over."""
        lot = make_lot(tmp_path, tasks=("First",))
        appdb._write(
            "UPDATE tasks SET content = ? WHERE id = ?",
            ("# the body the turn sends verbatim", lot["tasks"][0]),
        )

        body = listing(batch_client, lot["documentation"]).json()

        assert body["tasks"][0]["content"] == "# the body the turn sends verbatim"
        assert body["tasks"][0]["contentSize"] > 0
        # The map's body travels beside them, and no task body hides anywhere else.
        assert body["bigPicture"]["content"] == "# Map"

    def test_a_lot_that_is_not_this_workspaces_is_refused_saying_so(
        self, batch_client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        theirs = make_lot(other, "Theirs")

        response = listing(batch_client, theirs["documentation"])

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert str(theirs["documentation"]) in detail
        # And it says what this workspace does hold instead.
        make_lot(tmp_path, "Mine")
        detail = listing(batch_client, theirs["documentation"]).json()["detail"]
        assert "Mine" in detail

    def test_an_unknown_documentation_is_refused(
        self, batch_client: TestClient, tmp_path: Path
    ):
        make_lot(tmp_path, "Mine")

        response = listing(batch_client, 9999)

        assert response.status_code == 422
        assert "9999" in response.json()["detail"]

    def test_a_read_naming_no_documentation_is_refused_in_the_catalogue(
        self, batch_client: TestClient, tmp_path: Path
    ):
        """The id is required; the refusal is a catalogue sentence, not a field error."""
        response = batch_client.get("/api/batch/tasks")

        assert response.status_code == 422
        assert "documentation" in response.json()["detail"]

    def test_the_lot_read_is_the_request_workspaces(
        self, batch_client: TestClient, tmp_path: Path
    ):
        """Two workspaces, two lots: each answers about itself, in either order."""
        other = tmp_path / "project-b"
        other.mkdir()
        mine = make_lot(tmp_path, "Mine", tasks=("Only one",))
        theirs = make_lot(other, "Theirs", tasks=("B1", "B2", "B3"))

        mine_body = listing(batch_client, mine["documentation"]).json()
        theirs_body = listing(
            batch_client, theirs["documentation"], about=other
        ).json()

        assert mine_body["taskCount"] == 1
        assert theirs_body["taskCount"] == 3
        assert mine_body["workspace"] != theirs_body["workspace"]


class TestTheLaunchRules:
    """Acceptance 18: a launch says what to do next, in two refusals."""

    def test_a_document_that_is_not_taskified_is_refused_naming_its_status(
        self, tmp_path: Path
    ):
        lot = make_lot(tmp_path, "Not yet", status="ready")

        with pytest.raises(batch_core.BatchListingError) as refused:
            batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert refused.value.status_code == 422
        assert refused.value.refusal.key == "batches.documentation_not_taskified"
        assert refused.value.refusal.params == {
            "title": "Not yet",
            "status": "ready",
        }

    def test_a_lot_with_no_ready_task_is_refused_naming_the_way_forward(
        self, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First",))
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?", ("done", lot["tasks"][0])
        )

        with pytest.raises(batch_core.BatchListingError) as refused:
            batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert refused.value.refusal.key == "batches.lot_without_ready_task"
        assert refused.value.refusal.params == {"title": "Checkout"}

    def test_a_taskified_lot_with_a_ready_task_is_launchable(self, tmp_path: Path):
        lot = make_lot(tmp_path, tasks=("First", "Second"))

        found = batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert found["id"] == lot["documentation"]
        assert found["status"] == "taskified"

    def test_an_in_progress_lot_is_launchable_so_a_stuck_lot_can_restart(
        self, tmp_path: Path
    ):
        """A run that died without closing its lot leaves it ``in_progress``."""
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        set_status(lot["documentation"], "in_progress")

        found = batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert found["id"] == lot["documentation"]
        assert found["status"] == "in_progress"

    def test_a_lot_holds_its_stale_on_going_rows_as_work(self, tmp_path: Path):
        """The ``on_going`` row of a dead run is work: the open resets it."""
        lot = make_lot(tmp_path, tasks=("First",))
        set_status(lot["documentation"], "in_progress")
        appdb.planning_set_task_state(str(tmp_path), lot["tasks"][0], "on_going")

        found = batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert found["id"] == lot["documentation"]

    def test_an_in_progress_lot_with_nothing_to_run_is_refused(self, tmp_path: Path):
        """A restart needs work: a lot whose rows are all ``done`` has none."""
        lot = make_lot(tmp_path, tasks=("First",))
        set_status(lot["documentation"], "in_progress")
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?", ("done", lot["tasks"][0])
        )

        with pytest.raises(batch_core.BatchListingError) as refused:
            batch_core.launchable_lot(str(tmp_path), lot["documentation"])

        assert refused.value.refusal.key == "batches.lot_without_ready_task"


def state_of(documentation_id: int, position: int) -> str:
    """One row of one lot, by its position: the map is the one at 0."""
    found = appdb._read(
        "SELECT state FROM tasks WHERE documentation_id = ? AND position = ?",
        (documentation_id, position),
    )
    return found[0][0]


def status_of(documentation_id: int) -> str:
    """One document's status, read from the row."""
    return appdb._read(
        "SELECT status FROM documentations WHERE id = ?", (documentation_id,)
    )[0][0]


def mark_tasks_done(lot: dict[str, Any]) -> None:
    """Every task of one lot ``done``, which is what its agent declares."""
    for task_id in lot["tasks"]:
        appdb._write("UPDATE tasks SET state = ? WHERE id = ?", ("done", task_id))


class TestTheRunsOwnWrites:
    """``open_lot`` and ``close_lot``: the two moves every lot run owes the store.

    The document's status and its map row are the lot's own state — the task rows
    say how far the run got — and both runners pay them through these two calls,
    so a foreground lot and a background one leave the same file behind.
    """

    def test_an_opened_lot_reads_as_running_in_both_of_its_rows(
        self, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First", "Second"))

        found = batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert found["status"] == "in_progress"
        assert found["bigPicture"]["state"] == "on_going"
        assert status_of(lot["documentation"]) == "in_progress"
        assert state_of(lot["documentation"], 0) == "on_going"
        # The steps are the run's to walk, and they start where they were.
        assert [task["state"] for task in found["tasks"]] == ["ready", "ready"]

    def test_a_launch_frees_the_rows_a_dead_run_left_behind(self, tmp_path: Path):
        """A row saying ``on_going`` with no live claim behind it is a stale one."""
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        appdb.planning_set_task_state(str(tmp_path), lot["tasks"][0], "on_going")

        found = batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert [task["state"] for task in found["tasks"]] == ["ready", "ready"]

    def test_a_restart_of_an_in_progress_lot_keeps_its_status_and_frees_its_rows(
        self, tmp_path: Path
    ):
        """The restart case: a lot a run left ``in_progress`` opens again as it was."""
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        batch_core.open_lot(str(tmp_path), lot["documentation"])
        # The run died mid-lot: one task's claim is stale, the rest never ran.
        appdb.planning_set_task_state(str(tmp_path), lot["tasks"][0], "on_going")

        found = batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert found["status"] == "in_progress"
        assert status_of(lot["documentation"]) == "in_progress"
        assert [task["state"] for task in found["tasks"]] == ["ready", "ready"]
        # The map was already the run's row, and stays it.
        assert state_of(lot["documentation"], 0) == "on_going"

    def test_a_lot_stopped_mid_run_reopens_with_its_map_still_open(
        self, tmp_path: Path
    ):
        """A stopped lot leaves its map ``on_going``, and a relaunch keeps it."""
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        batch_core.open_lot(str(tmp_path), lot["documentation"])
        stopped = batch_core.close_lot(str(tmp_path), lot["documentation"])
        assert stopped["status"] == "taskified"
        assert state_of(lot["documentation"], 0) == "on_going"

        found = batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert found["status"] == "in_progress"
        assert state_of(lot["documentation"], 0) == "on_going"

    def test_a_lot_with_nothing_to_run_is_refused_and_moves_nothing(
        self, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First",))
        mark_tasks_done(lot)

        with pytest.raises(batch_core.BatchListingError) as raised:
            batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert raised.value.status_code == 422
        assert status_of(lot["documentation"]) == "taskified"
        assert state_of(lot["documentation"], 0) == "ready"

    def test_a_document_that_is_not_taskified_is_refused_naming_its_status(
        self, tmp_path: Path
    ):
        lot = make_lot(tmp_path, "Finished", status="done", tasks=("First",))

        with pytest.raises(batch_core.BatchListingError) as raised:
            batch_core.open_lot(str(tmp_path), lot["documentation"])

        assert "not taskified" in str(raised.value)
        assert status_of(lot["documentation"]) == "done"

    def test_a_finished_lot_closes_its_map_and_its_document_together(
        self, tmp_path: Path
    ):
        """No task left to run is the whole rule: both rows move, at once."""
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        batch_core.open_lot(str(tmp_path), lot["documentation"])
        for task_id in lot["tasks"]:
            appdb.planning_set_task_state(str(tmp_path), task_id, "on_going")
        mark_tasks_done(lot)

        settled = batch_core.close_lot(str(tmp_path), lot["documentation"])

        assert settled["status"] == "done"
        assert status_of(lot["documentation"]) == "done"
        assert state_of(lot["documentation"], 0) == "done"

    def test_a_run_that_never_opened_its_document_leaves_it_alone(
        self, tmp_path: Path
    ):
        """A close reaching a lot that never got ``in_progress`` writes nothing."""
        lot = make_lot(tmp_path, tasks=("First",))

        settled = batch_core.close_lot(str(tmp_path), lot["documentation"])

        assert settled["status"] == "taskified"
        assert state_of(lot["documentation"], 0) == "ready"


def lot_open(client: TestClient, documentation: Any) -> Any:
    """One ``POST /api/batch/lot/open`` about the client's own workspace."""
    return client.post("/api/batch/lot/open", json={"documentation": documentation})


def lot_close(client: TestClient, documentation: Any) -> Any:
    """One ``POST /api/batch/lot/close`` about the client's own workspace."""
    return client.post("/api/batch/lot/close", json={"documentation": documentation})


class TestTheRunWritesOverTheWire:
    """The browser's loop asks for the same two writes the server-side run makes.

    A foreground lot has no server-side run to owe them to, so it asks for them
    over these two routes — and both routes reach the core calls above, which is
    why a lot launched from a tab and a lot launched in background leave the
    store in the same shape.
    """

    def test_the_open_write_moves_the_document_and_its_map(
        self, batch_client: TestClient, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First", "Second"))

        answer = lot_open(batch_client, lot["documentation"])

        assert answer.status_code == 200
        assert answer.json() == {
            "workspace": str(tmp_path.resolve()),
            "documentation": lot["documentation"],
            "status": "in_progress",
        }
        assert status_of(lot["documentation"]) == "in_progress"
        assert state_of(lot["documentation"], 0) == "on_going"

    def test_the_close_write_of_a_finished_lot_closes_the_lot(
        self, batch_client: TestClient, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        lot_open(batch_client, lot["documentation"])
        mark_tasks_done(lot)

        answer = lot_close(batch_client, lot["documentation"])

        assert answer.status_code == 200
        assert answer.json()["status"] == "done"
        assert status_of(lot["documentation"]) == "done"
        assert state_of(lot["documentation"], 0) == "done"

    def test_the_close_write_of_an_unfinished_lot_reopens_it(
        self, batch_client: TestClient, tmp_path: Path
    ):
        lot = make_lot(tmp_path, tasks=("First", "Second"))
        lot_open(batch_client, lot["documentation"])
        appdb._write(
            "UPDATE tasks SET state = ? WHERE id = ?", ("done", lot["tasks"][0])
        )

        answer = lot_close(batch_client, lot["documentation"])

        assert answer.json()["status"] == "taskified"
        assert status_of(lot["documentation"]) == "taskified"
        # Left mid-run: the map row keeps saying the lot is open.
        assert state_of(lot["documentation"], 0) == "on_going"

    def test_a_run_write_naming_no_documentation_is_refused(
        self, batch_client: TestClient
    ):
        refused = batch_client.post("/api/batch/lot/open", json={})

        assert refused.status_code == 422
        assert "documentation" in refused.json()["detail"]

    def test_the_run_writes_reach_no_other_workspaces_lot(
        self, batch_client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        theirs = make_lot(other, "Theirs")

        refused = lot_open(batch_client, theirs["documentation"])

        assert refused.status_code == 422
        assert status_of(theirs["documentation"]) == "taskified"
        assert state_of(theirs["documentation"], 0) == "ready"

    def test_a_lot_that_is_not_taskified_cannot_be_opened(
        self, batch_client: TestClient, tmp_path: Path
    ):
        lot = make_lot(tmp_path, "Draft", status="ready", tasks=("First",))

        refused = lot_open(batch_client, lot["documentation"])

        assert refused.status_code == 422
        assert "not taskified" in refused.json()["detail"]
        assert status_of(lot["documentation"]) == "ready"


class TestTheBatchModulesSurface:
    def test_the_store_reads_take_no_path_and_no_workspace_name(self):
        """The folder is the seam's: a read's own argument is an id and nothing else."""
        for read in (
            batch_core.documentations,
            batch_core.lot,
            batch_core.launchable_lot,
        ):
            names = list(inspect.signature(read).parameters)
            assert names[0] == "folder", read.__name__
            assert not {"path", "dir", "prefix", "workspace"}.intersection(names)

    def test_both_routes_ask_the_one_reader(self):
        """Structure, as code: neither read can fall back to another folder.

        A route that skipped :func:`require_workspace` would still answer — about
        whatever folder the process's interim default happens to be — and the
        cases above would only catch that for the folders they name. Read as an
        AST, so a docstring naming the helper cannot satisfy it.
        """
        source = routes_tree_source()
        handlers = {
            registration["path"]: registration["handler"]
            for registration in route_registrations(source)
            if registration["verb"] == "get"
            and registration["path"] in ("/batch/tasks", "/batch/documentations")
        }
        assert set(handlers) == {"/batch/tasks", "/batch/documentations"}
        for path, handler in handlers.items():
            called = {
                node.func.id
                for node in ast.walk(handler)
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            }
            assert "require_workspace" in called, path

    def test_no_other_batch_route_remains(self):
        """The batch surface, as a set: two reads, four run writes, four background.

        Read as the registrations the API tree holds, so a compat shim, a redirect
        or a resurrected prefix listing fails here rather than answering 404 in
        production.
        """
        registered = {
            (registration["verb"], registration["path"])
            for registration in route_registrations(routes_tree_source())
            if registration["path"].startswith("/batch")
        }
        assert registered == {
            ("get", "/batch/tasks"),
            ("get", "/batch/documentations"),
            ("post", "/batch/lot/claim"),
            ("post", "/batch/lot/open"),
            ("post", "/batch/lot/close"),
            ("post", "/batch/lot/release"),
            ("get", "/batch/background/progress"),
            ("get", "/batch/background/trace"),
            ("post", "/batch/background/launch"),
            ("post", "/batch/background/stop"),
        }

    def test_the_file_lot_rules_are_gone(self):
        """The retired reader and its vocabulary have no home in the module."""
        for retired in (
            "PREFIX_PATTERN",
            "parse_task_number",
            "DONE_SUBFOLDER",
            "task_lot",
            "resolve_lot_dir",
        ):
            assert not hasattr(batch_core, retired), retired


def claim_lot(client: TestClient, about: Any = None, session: str | None = None):
    """One ``POST /api/batch/lot/claim``, about ``about`` when a row names another folder.

    ``session`` is the tab's own header, which the lot slot never reads: the
    claim is the folder's. A case sends it to show exactly that.
    """
    params = workspace_params(about) if about is not None else None
    headers = {} if session is None else {SESSION_HEADER: session}
    return client.post("/api/batch/lot/claim", params=params, headers=headers)


def release_lot(client: TestClient, about: Any = None, session: str | None = None):
    """One ``POST /api/batch/lot/release``, about ``about`` when a row names another folder."""
    params = workspace_params(about) if about is not None else None
    headers = {} if session is None else {SESSION_HEADER: session}
    return client.post("/api/batch/lot/release", params=params, headers=headers)


class TestTheLotGate:
    """One lot per folder, refused at launch, naming the folder (§5.4).

    Two lots on one folder read each other's progress — each judges a task
    finished by reading a row the other is writing — so the second launch is
    refused. The rule is the folder's, never the tab's: a lot on A says nothing
    about B.
    """

    def test_a_second_lot_on_one_folder_is_refused_naming_it(
        self, batch_client: TestClient, tmp_path: Path
    ):
        assert claim_lot(batch_client).status_code == 200

        refused = claim_lot(batch_client)

        assert refused.status_code == 409
        assert str(tmp_path.resolve()) in refused.json()["detail"]

    def test_a_lot_on_one_folder_refuses_nothing_on_another(
        self, batch_client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        assert claim_lot(batch_client).status_code == 200

        assert claim_lot(batch_client, about=other).status_code == 200

    def test_a_lot_on_one_folder_refuses_no_chat_turn_on_another(
        self, chat_client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        seen: dict[str, Any] = {}
        _chat_stream_stub(monkeypatch, seen)
        other = tmp_path / "project-b"
        other.mkdir()
        assert claim_lot(chat_client).status_code == 200

        response = chat_client.post(
            "/api/chat",
            params=workspace_params(other),
            json={"messages": [{"role": "user", "content": "hi"}],
                  "agentMode": LOT_AGENT},
        )

        assert response.status_code == 200
        assert "event: done" in response.text

    def test_release_frees_the_folder_and_answers_whether_it_did(
        self, batch_client: TestClient
    ):
        assert claim_lot(batch_client).status_code == 200

        first = release_lot(batch_client)
        again = release_lot(batch_client)

        assert first.status_code == 200
        assert first.json()["released"] is True
        # A folder holding no claim: not an error, and it says so.
        assert again.status_code == 200
        assert again.json()["released"] is False
        # Free again, so the next launch is accepted.
        assert claim_lot(batch_client).status_code == 200

    def test_the_refusal_leaves_the_running_lot_in_place(
        self, batch_client: TestClient
    ):
        assert claim_lot(batch_client).status_code == 200
        assert claim_lot(batch_client).status_code == 409

        # The first lot's own release still works, and the folder is free again.
        assert release_lot(batch_client).json()["released"] is True
        assert claim_lot(batch_client).status_code == 200

    def test_a_claim_no_lot_is_behind_does_not_wedge_the_folder(
        self, batch_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        """A tab that reloaded mid-lot leaves a claim nothing releases."""
        monkeypatch.setattr(routes_state, "LOT_CLAIM_IDLE_SECONDS", 0.0)
        assert claim_lot(batch_client).status_code == 200

        assert claim_lot(batch_client).status_code == 200

    def test_a_streaming_task_turn_keeps_its_lots_claim_alive(
        self, chat_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        """A task turn may run for minutes, so a reply in flight outlives the window."""
        monkeypatch.setattr(routes_state, "LOT_CLAIM_IDLE_SECONDS", 0.0)
        streaming = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            streaming.set()
            release.wait(timeout=5)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        assert claim_lot(chat_client).status_code == 200

        def turn():
            chat_client.post(
                "/api/chat",
                json={"messages": [{"role": "user", "content": "task 1"}],
                      "agentMode": LOT_AGENT},
            )

        reader = threading.Thread(target=turn)
        reader.start()
        assert streaming.wait(timeout=5)
        try:
            refused = claim_lot(chat_client)
        finally:
            release.set()
            reader.join(timeout=5)

        assert refused.status_code == 409


class TestTheLotOnTopOfTheTabSessions:
    """A lot is the folder's; its turns are the launching tab's (§5.12-§5.15).

    The two facts live one level apart and neither moves: the **lot slot** is
    claimed by the folder alone (a second launch from any tab is refused naming
    it), while a task turn is an ordinary chat POST that carries the launching
    tab's session header — no separate plumbing, so Pause in that tab reaches
    the task's reply and the sibling tab's Pause reaches only its own.
    """

    def test_a_second_launch_from_another_tab_is_still_refused_naming_the_folder(
        self, batch_client: TestClient, tmp_path: Path
    ):
        """§5.13: the slot follows the folder, whichever tab asks for it."""
        assert claim_lot(batch_client, session=tab_session()).status_code == 200

        refused = claim_lot(batch_client, session=tab_session())

        assert refused.status_code == 409
        assert str(tmp_path.resolve()) in refused.json()["detail"]

    def test_a_lot_turn_and_a_sibling_conversation_both_stream_on_one_folder(
        self, chat_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        """§5.12/§5.14: two ids, two replies, one folder — the lot's among them."""
        lot_tab = tab_session()
        sibling_tab = tab_session()
        seen: list[dict[str, Any]] = []
        both_streaming = threading.Barrier(2, timeout=10)

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            seen.append({"instructions": kwargs.get("batch_instructions")})
            both_streaming.wait()
            emit({"event": "token", "text": "answer"})
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        assert claim_lot(chat_client, session=lot_tab).status_code == 200

        answers: dict[str, Any] = {}
        errors: dict[str, BaseException] = {}

        def run(label: str, session: str, extra: dict[str, Any]) -> None:
            try:
                answers[label] = _post_chat(chat_client, extra, session=session)
            except BaseException as exc:  # noqa: BLE001 — surfaced below
                errors[label] = exc

        threads = [
            threading.Thread(
                target=run,
                args=("lot", lot_tab, {"batchContext": "The lot: 2 tasks."}),
            ),
            threading.Thread(target=run, args=("sibling", sibling_tab, {})),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=15)

        assert not errors, errors
        for label in ("lot", "sibling"):
            assert "event: done" in answers[label].text
        # The lot's big picture rode on the task turn alone.
        assert {row["instructions"] for row in seen} == {
            "The lot: 2 tasks.", None,
        }

    def test_pause_in_the_launching_tab_reaches_the_task_turn_only(
        self, chat_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        """§5.14: a task turn is a reply of the pair, so Pause addresses it."""
        lot_tab = tab_session()
        sibling_tab = tab_session()
        started = threading.Event()
        paused = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            # The task turn waits for its tab's Pause; the sibling answers alone.
            if kwargs.get("batch_instructions"):
                assert kwargs["pause_event"] is not None
                started.set()
                while not kwargs["pause_event"].is_set():
                    time.sleep(0.01)
                paused.set()
                emit({"event": "token", "text": "partial task"})
                emit({"event": "pause_ack", "partial": True})
                return
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 1,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)
        assert claim_lot(chat_client, session=lot_tab).status_code == 200

        answers: dict[str, Any] = {}

        def turn() -> None:
            answers["task"] = _post_chat(
                chat_client, {"batchContext": "The lot: 2 tasks."}, session=lot_tab
            )

        reader = threading.Thread(target=turn)
        reader.start()
        assert started.wait(timeout=10), "the task turn never started"

        # The sibling tab's Pause reaches nothing of the lot's.
        assert _pause(chat_client, sibling_tab).status_code == 409
        # The launching tab's own Pause reaches the task's reply.
        answered = _pause(chat_client, lot_tab)
        assert answered.status_code == 200, answered.text
        assert paused.wait(timeout=10), "the task turn never saw its tab's Pause"

        reader.join(timeout=15)
        assert "event: pause_ack" in answers["task"].text


class TestTheWorkspaceLotSlot:
    """One slot per workspace, both modes: the unit is never the folder.

    A lot — foreground or background — on a workspace refuses any new lot there
    whatever its documentation, and refuses nothing on any other workspace.
    Within one mode the slot still holds exactly one claim, and a second
    background launch gets the background mode's own refusal sentence.
    """

    def _take(self, root: Any, mode: str) -> None:
        """Plant a live lot of ``mode`` on ``root`` (a runner's launch, in effect)."""
        routes_state._IN_FLIGHT.claim_lot(str(root), routes_state.LotMode(mode))

    def _free(self, root: Any) -> None:
        routes_state._IN_FLIGHT.release_lot(str(root))

    def test_a_foreground_claim_is_refused_by_a_background_slot_naming_it(
        self, batch_client: TestClient, tmp_path: Path
    ):
        self._take(tmp_path, "background")

        refused = claim_lot(batch_client)

        assert refused.status_code == 409
        detail = refused.json()["detail"]
        assert str(tmp_path.resolve()) in detail
        assert "background" in detail

    def test_a_background_claim_is_refused_by_a_foreground_slot_naming_it(
        self, batch_client: TestClient, tmp_path: Path
    ):
        assert claim_lot(batch_client).status_code == 200

        with pytest.raises(HTTPException) as held:
            routes_state._claim_lot(
                str(batch_client.root), routes_state.LotMode.BACKGROUND
            )

        assert held.value.status_code == 409
        detail = str(held.value.detail)
        assert str(tmp_path.resolve()) in detail
        assert "foreground" in detail

    def test_a_lot_on_one_workspace_refuses_nothing_on_another_both_ways(
        self, batch_client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        self._take(tmp_path, "background")

        assert claim_lot(batch_client, about=other).status_code == 200
        self._free(other)
        self._take(other, "background")

        assert claim_lot(batch_client, about=tmp_path).status_code == 409

    def test_a_second_background_claim_gets_the_background_sentence(
        self, batch_client: TestClient
    ):
        self._take(batch_client.root, "background")

        with pytest.raises(HTTPException) as held:
            routes_state._claim_lot(str(batch_client.root), routes_state.LotMode.BACKGROUND)

        assert held.value.status_code == 409
        assert held.value.detail == (
            "A batch is already running in background on this workspace"
        )

    def test_a_mode_named_release_frees_only_that_modes_claim(
        self, batch_client: TestClient
    ):
        assert claim_lot(batch_client).status_code == 200

        # A background-named release must not let go of the foreground claim...
        assert routes_state._release_lot(
            str(batch_client.root), routes_state.LotMode.BACKGROUND
        ) is False
        assert routes_state._lot_mode_of(str(batch_client.root)) is (
            routes_state.LotMode.FOREGROUND
        )
        # ...while the unscoped release the route uses still frees it.
        assert release_lot(batch_client).json()["released"] is True
        assert routes_state._lot_mode_of(str(batch_client.root)) is None

    def test_the_holder_verbs_read_which_mode_holds_the_slot(
        self, batch_client: TestClient
    ):
        assert routes_state._lot_mode_of(str(batch_client.root)) is None

        routes_state._claim_lot(str(batch_client.root), routes_state.LotMode.BACKGROUND)
        assert routes_state._lot_mode_of(str(batch_client.root)) is (
            routes_state.LotMode.BACKGROUND
        )

        routes_state._renew_lot(str(batch_client.root))
        assert routes_state._lot_mode_of(str(batch_client.root)) is (
            routes_state.LotMode.BACKGROUND
        )

    def test_an_expired_claim_frees_the_workspace_in_both_modes(
        self, monkeypatch: pytest.MonkeyPatch, batch_client: TestClient
    ):
        """A lot nothing is behind — the app restarted, the tab reloaded — ages out."""
        monkeypatch.setattr(routes_state, "LOT_CLAIM_IDLE_SECONDS", 0.0)
        for mode in ("foreground", "background"):
            self._take(batch_client.root, mode)

            assert claim_lot(batch_client).status_code == 200
            self._free(batch_client.root)


def _chat_stream_stub(monkeypatch: pytest.MonkeyPatch, seen: dict[str, Any]):
    """A ``stream_chat`` double that records the payload it was handed."""

    def fake(messages, model, server_url, emit, sampling=None, **kwargs):
        seen["messages"] = messages
        seen.update(kwargs)
        emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
              "tokensEstimated": False})

    monkeypatch.setattr(api_chat, "stream_chat", fake)


#: The agent every chat turn here names. A lot runs in the agent the composer's
#: dropdown shows, so the id reaching the route is the user's choice, not one the
#: runner picks; ``agentMode`` is mandatory either way, so a request that intends
#: to stream has to state it.
LOT_AGENT = "code"


def tab_session() -> str:
    """A fresh tab's session id: one page load, one id."""
    return str(uuid.uuid4())


def _post_chat(
    client: TestClient,
    extra: dict[str, Any] | None = None,
    about: Any = None,
    session: str | None = None,
):
    """One chat POST naming ``about``, sent by the tab ``session`` names.

    Omitted, ``session`` is the client's own tab.
    """
    body: dict[str, Any] = {"messages": [{"role": "user", "content": "task 1"}],
                            "agentMode": LOT_AGENT}
    body.update(extra or {})
    return client.post(
        "/api/chat",
        params=workspace_params(about) if about is not None else None,
        headers={SESSION_HEADER: session or client.session},
        json=body,
    )


def _pause(client: TestClient, session: str, about: Any = None):
    """One Pause naming the tab's own session."""
    return client.post(
        "/api/chat/pause",
        params=workspace_params(about) if about is not None else None,
        headers={SESSION_HEADER: session},
    )


@pytest.fixture
def chat_client(batch_client, tmp_path, monkeypatch):
    """``batch_client`` with a fixed config and an AGENTS.md at the location."""
    from src.core.models import EndpointsConfig

    (tmp_path / "AGENTS.md").write_text("# Project rules\n\nUse pytest.\n",
                                        encoding="utf-8")
    config = EndpointsConfig(serverUrl="http://localhost:8080/v1",
                             endpoint="model-a", sysprompt="Base prompt.")
    monkeypatch.setattr(
        api_config, "load_endpoints_config", endpoint_stub(lambda agent: (config, None))
    )
    return batch_client


class TestBatchContextOnChat:
    def test_batch_context_is_forwarded_to_stream_chat(self, chat_client,
                                                       monkeypatch):
        seen: dict[str, Any] = {}
        _chat_stream_stub(monkeypatch, seen)
        response = _post_chat(chat_client, {"batchContext": "The lot: 8 tasks."})
        assert response.status_code == 200
        assert seen["batch_instructions"] == "The lot: 8 tasks."
        # Sent alongside the project instructions, never merged into sysprompt.
        assert "The lot" not in (seen["sysprompt"] or "")
        # am-04: what reaches ``sysprompt`` is the active agent mode's persona,
        # not the configured ``LLM_SYSPROMPT`` (this workspace's modes file
        # defaults to ``code``). The configured prompt survives only as the
        # fallback for a mode that declares no persona — see
        # tests/chat/test_chat_agents.py, TestAgentModePromptAssembly.
        assert seen["sysprompt"] == "\n".join(modes_defaults.CODE_PERSONA)
        assert seen["sysprompt"] != "Base prompt."

    def test_call_shape_without_batch_context_is_unchanged(self, chat_client,
                                                           monkeypatch):
        seen: dict[str, Any] = {}
        _chat_stream_stub(monkeypatch, seen)
        _post_chat(chat_client)
        assert "batch_instructions" not in seen

    def test_batch_context_over_the_cap_returns_422(self, chat_client,
                                                    monkeypatch):
        monkeypatch.setattr(planning_shared, "MAX_DOCUMENTATION_BYTES", 32)
        response = _post_chat(chat_client, {"batchContext": "x" * 33})
        assert response.status_code == 422
        assert "batchContext is too large" in response.json()["detail"][0]["msg"]


class TestTheLotPinnedAgentMustBeRunnable:
    """A task turn is still a normal chat turn: the lot's pin does not exempt it.

    The client refuses to launch such a lot before the first task (task 12); this
    is the server half of the same rule — the 422 stays the authority, for a
    stale tab or a hand-made request.
    """

    def test_a_pinned_agent_with_no_model_refuses_the_task_turn(
        self, batch_client, monkeypatch: pytest.MonkeyPatch, tmp_path
    ):
        from tests.conftest import neutralise_store

        neutralise_store(
            monkeypatch, tmp_path,
            serverUrl="http://x/v1", endpoint="m",
            agents_without_model=(LOT_AGENT,),
        )

        response = _post_chat(batch_client, {"batchContext": "The lot: 2 tasks."})

        assert response.status_code == 422
        assert "no model" in response.json()["detail"]


class TestSystemPromptOrdering:
    """sysprompt → TOOL_NOTICE → AGENTS.md → big picture (spec §1.4)."""

    def _system_message(self, monkeypatch, **kwargs) -> str:
        # The stubbed LLM client receives the final message list, which is
        # exactly what would be sent upstream.
        captured: dict[str, Any] = {}
        monkeypatch.setattr(
            "src.core.chat.stream_completion",
            lambda **kwargs: captured.update(kwargs) or iter([]),
        )
        chat_core.stream_chat(
            [{"role": "user", "content": "task 1"}],
            "model-a",
            "http://s:8080/v1",
            lambda event: None,
            **kwargs,
        )
        return captured["messages"][0]["content"]

    def test_big_picture_comes_last_after_agent_instructions(self, monkeypatch):
        content = self._system_message(
            monkeypatch,
            sysprompt="Base prompt.",
            agent_instructions="The current project root is /x\n\nUse pytest.",
            batch_instructions="The lot: tasks 1 to 8.",
            tools=[{"type": "function", "function": {"name": "read_file"}}],
            tool_executor=lambda name, args: "ok",
        )
        order = [
            content.index("Base prompt."),
            content.index(chat_core.TOOL_NOTICE.strip()),
            content.index("The current project root is /x"),
            content.index("The lot: tasks 1 to 8."),
        ]
        assert order == sorted(order)
        assert "one task at a time" in content

    def test_without_batch_instructions_nothing_is_appended(self, monkeypatch):
        # The field must be a no-op when absent or blank: the system message
        # stays byte-identical to what a chat request produced before batch
        # mode existed.
        plain = self._system_message(
            monkeypatch, sysprompt="Base prompt.",
            agent_instructions="Project root /x",
        )
        blank = self._system_message(
            monkeypatch, sysprompt="Base prompt.",
            agent_instructions="Project root /x",
            batch_instructions="   ",
        )
        assert plain == blank
        assert "big-picture" not in plain


class TestChatStreamSlotIsFreed:
    """The streaming guard every mutation route asks is cleared when a reply ends.

    A reply whose slot was never retired would refuse every hub restart and every
    Editor write on its folder for the rest of the process.
    """

    def test_the_slot_is_free_again_once_the_reply_has_ended(
        self, chat_client, monkeypatch
    ):
        streaming = threading.Event()
        release = threading.Event()

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            streaming.set()
            release.wait(timeout=5)
            emit({"event": "done", "took": 0.0, "ttft": 0.0, "tokens": 0,
                  "tokensEstimated": False})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        root = workspace_seam.canonical(str(chat_client.root))

        def release_reply():
            streaming.wait(timeout=5)
            still_streaming = routes.workspace_is_busy(root)
            release.set()
            results["still_streaming"] = still_streaming

        results: dict[str, Any] = {}
        reader = threading.Thread(target=release_reply)
        reader.start()
        chat = chat_client.post("/api/chat",
                                json={"messages": [{"role": "user",
                                                    "content": "task 1"}],
                                      "agentMode": LOT_AGENT})
        reader.join(timeout=5)

        assert chat.status_code == 200
        assert "event: done" in chat.text
        # The reply was still guarded while it held the upstream stream open.
        assert results["still_streaming"] is True
        # Polled, not asserted inline: the slot is freed by the pump task's own
        # done callback, which lands a beat after the stream's terminal event —
        # the SSE generator returns as soon as ``done`` arrives, while the pump
        # is still waiting on ``asyncio.to_thread`` to join the worker thread.
        # (The slot is dropped only then: the table also keeps the pending task
        # alive, and a guard holding a few milliseconds longer is the safe
        # direction for every route that asks it.)
        deadline = time.monotonic() + 5
        while routes.workspace_is_busy(root) and time.monotonic() < deadline:
            time.sleep(0.02)
        assert not routes.workspace_is_busy(root)


# ---------------------------------------------------------------------------
# ereco-08 — *"the batch loop needs no change"* (spec §2), the backend half of
# the proof. The rest of it is in ``web/tests/batchRetries.test.js``, which runs
# whole lots over a scripted stream: that is where the outcome a retried turn
# reaches the loop is asserted. What belongs here is the two things only the
# server can say about such a turn, both for **task turns** — a batch task's
# turn is an ordinary chat turn (spec §5.14: one mechanism, no per-mode branch):
#
#   * a turn that spent its whole round budget answering with its normal
#     terminal frame, carrying the waited figure and **no error frame**; and
#   * a turn whose budget ran out answering with the error frame — the frame a
#     lot reads as a failure — and with no second terminal frame either.
#
# Both are read off the route's own SSE body, so the claim is about what reaches
# a client and not about what ``stream_chat`` happens to emit in a unit test.
# The seam stays stubbed (hermetic rule): the wait itself, its budget and its
# Stop semantics are tested against a stubbed seam in ``tests/chat/``.

class TestATaskTurnWithAnEndpointWaitStillEndsNormally:
    """A waited-on round is not an error, so a lot reads a normal outcome."""

    def test_a_task_turn_outlasting_a_wait_carries_its_done_frame(
        self, chat_client, monkeypatch
    ):
        seen: dict[str, Any] = {}

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            seen.update(kwargs)
            # The guard's three emissions in order: announced, waited, answered.
            emit({"event": "reconnecting", "attempt": 1, "budget": 3,
                  "waitSeconds": 10,
                  "message": "the model endpoint answered HTTP 502"})
            emit({"event": "token", "text": "the task, done"})
            emit({"event": "done", "took": 31.5, "ttft": 0.4, "tokens": 8,
                  "decode": 1.1, "tokensEstimated": False, "waited": 30.0})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        response = _post_chat(chat_client, {"batchContext": "The lot: 2 tasks."})

        assert response.status_code == 200
        # The lot's own turn carried the lot's big picture, so this really is a
        # task turn and not an interactive one dressed up as one.
        assert seen["batch_instructions"] == "The lot: 2 tasks."
        # A progress frame, not a terminal one: exactly one terminal frame, and
        # it is the ``done`` the batch loop reads as a finished turn.
        assert response.text.count("event: done") == 1
        assert "event: error" not in response.text
        # The waited figure rides on that frame (task 04) — the loop never reads
        # it, and nothing else in the stream's shape changed for it.
        assert json.loads(
            response.text.split("event: done\ndata: ")[1].split("\n\n")[0]
        )["waited"] == 30.0

    def test_a_task_turn_whose_budget_ran_out_still_answers_with_the_error(
        self, chat_client, monkeypatch
    ):
        """E3 / D7 unchanged: exhaustion ends the turn on the failure frame."""

        def fake(messages, model, server_url, emit, sampling=None, **kwargs):
            emit({"event": "reconnecting", "attempt": 1, "budget": 1,
                  "waitSeconds": 0,
                  "message": "the model endpoint answered HTTP 502"})
            emit({"event": "error",
                  "message": "LLM call failed: the model endpoint answered "
                             "HTTP 502 (waited 0s over 1 further attempt; "
                             "the model endpoint is still refusing)"})

        monkeypatch.setattr(api_chat, "stream_chat", fake)

        response = _post_chat(chat_client, {"batchContext": "The lot: 2 tasks."})

        assert response.status_code == 200
        # One terminal frame again — the wait added none — and it is the error
        # the client turns into ``outcome: 'error'``, which ends the lot.
        assert response.text.count("event: error") == 1
        assert "event: done" not in response.text

    def test_the_batch_module_grew_no_part_of_this_feature(self):
        """The absence, asserted: ``core/batch.py`` knows nothing about waits.

        Spec §2's claim is about *absence* — the decision table, the
        task-relaunch budget, the delays and the meter are untouched — and the
        strongest non-git check of that is that the module the lot is made of
        never mentions the feature. It could not: every event below comes out of
        ``core/chat.py``'s worker, and batch mode's backend surface reads no turn
        outcome and no event at all (it lists files and moves them). A real wait
        here would be a name the loop would have to branch on.
        """
        source = (REPO_ROOT / "src" / "core" / "batch.py").read_text(
            encoding="utf-8"
        )

        for spelling in (
            "reconnecting",       # the event name
            "waitSeconds",        # its own field
            "NETWORK_FAIL",       # the two .env keys
            "another_attempt_may_help",  # the seam's verdict
            "retry_budget",       # the accessor the chat route injects
        ):
            assert spelling not in source

        # And the module's own surface: the lot listing plus task numbering, and
        # no verdict about how a turn ended. Nothing under here decides what a
        # turn's ending means for the lot — that is the client loop's table.
        surface = {
            name
            for name, value in vars(batch_core).items()
            if not name.startswith("_")
            and (callable(value) or isinstance(value, (str, int, float, tuple)))
        }
        assert "stream_chat" not in surface
        assert not [name for name in surface if "retry" in name.lower()]
