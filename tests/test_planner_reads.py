"""Tests for the Planner screen's two backend reads.

Both are asked **about the request's workspace**: every folder here is a
throw-away ``tmp_path`` one and every row is the suite's own temporary store, so
nothing reads this checkout's planning rows or its ``nojae.db``.

What is measured is the composition's contract and nothing of the store's rules:
the tree's shape and its two orderings, the absence of every Markdown body from
it, the three node bodies, and the refusal a row outside the workspace draws.
"""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.core import appdb, planner_read
from tests.conftest import WorkspaceClient, workspace_params

#: Two stamps a row can be given by hand, old and new: the tree's ordering is
#: read off ``updatedAt``, so the case about it needs both.
OLD = "2027-01-01T09:00:00+00:00"
NEW = "2027-01-02T09:00:00+00:00"


@pytest.fixture
def planner_client(tmp_path: Path):
    """The app, naming ``tmp_path`` on every request it makes.

    Wrapped in :class:`~tests.conftest.WorkspaceClient`, so a request cannot be
    sent without naming its folder: what these rows measure is the field.
    """
    with TestClient(create_app()) as client:
        yield WorkspaceClient(client, tmp_path)


def plant_task(
    documentation_id: int,
    position: int,
    title: str,
    content: str = "",
    *,
    picture: bool = False,
    state: str = "ready",
    remarks: str = "",
) -> int:
    """One task row of a lot, written through the store's write seam."""
    appdb._write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, remarks, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            documentation_id,
            title,
            content,
            position,
            1 if picture else 0,
            state,
            remarks,
            OLD,
            OLD,
        ),
    )
    found = appdb._read(
        appdb._select("tasks", ("id",), "documentation_id = ? AND position = ?"),
        (documentation_id, position),
    )
    return found[0][0]


def plant_specification(
    folder: Path,
    title: str,
    *,
    status: str = "draft",
    updated_at: str = OLD,
    content: str = "# Spec",
    picture: str | None = "# Map",
    tasks: tuple[str, ...] = (),
) -> dict[str, Any]:
    """One documentation, its map and its tasks, and the ids involved.

    The rows are planted through the app's own accessors and one insert, because
    a case about the *reads* must not depend on the connector's write verbs: the
    store holds a ``draft`` with a full lot, which no verb would ever leave.
    """
    documentation_id = appdb.planning_add_documentation(folder, title, content)["id"]
    appdb._write(
        "UPDATE documentations SET status = ?, updated_at = ? WHERE id = ?",
        (status, updated_at, documentation_id),
    )
    map_id = (
        None
        if picture is None
        else plant_task(documentation_id, 0, "The map", picture, picture=True)
    )
    return {
        "documentation": documentation_id,
        "picture": map_id,
        "tasks": [
            plant_task(documentation_id, position, name, f"# {name}")
            for position, name in enumerate(tasks, start=1)
        ],
    }


def tree(client: WorkspaceClient, *, about: Any = None) -> Any:
    """One ``GET /api/planner/tree``, about ``about`` when it is another folder."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/planner/tree", params=params)


def node(client: WorkspaceClient, kind: str, node_id: Any, *, about: Any = None) -> Any:
    """One ``GET /api/planner/node``, about ``about`` when it is another folder."""
    params: dict[str, Any] = {"kind": kind, "id": node_id}
    if about is not None:
        params.update(workspace_params(about))
    return client.get("/api/planner/node", params=params)


def body_keys(held: Any) -> list[str]:
    """Every ``content`` key a response holds, at any depth."""
    if isinstance(held, dict):
        return [
            key
            for value in held.items()
            for key in body_keys(value[1]) + (["content"] if value[0] == "content" else [])
        ]
    if isinstance(held, list):
        return [key for item in held for key in body_keys(item)]
    return []


class TestTheTree:
    """The whole tree in one request, identities only and newest first."""

    def test_every_specification_is_listed_whatever_its_status(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """A finished, set-aside or never-locked plan is still a plan to read."""
        planted = {
            status: plant_specification(tmp_path, status, status=status)["documentation"]
            for status in (
                "draft",
                "ready",
                "taskified",
                "in_progress",
                "done",
                "archived",
            )
        }

        body = tree(planner_client).json()

        assert body["workspace"] == str(tmp_path.resolve())
        assert {row["status"]: row["id"] for row in body["specifications"]} == planted

    def test_no_markdown_body_travels_in_the_tree(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The tree names rows; a body arrives with the read of the one selected.

        The lot accessor answers the map's body by default, so dropping it is this
        layer's own work — and the walk covers the whole payload, because one body
        anywhere in it breaks the contract.
        """
        plant_specification(
            tmp_path,
            "Bodyless",
            content="# A long specification body",
            picture="# The map's own body",
            tasks=("First", "Second"),
        )

        assert body_keys(tree(planner_client).json()) == []

    def test_specifications_come_newest_first_and_ties_keep_creation_order(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The specification being worked on floats to the top.

        The listing carries no creation stamp, so two specifications last updated
        at one moment fall back to the store's own creation order — the id.
        """
        first = plant_specification(tmp_path, "First written", updated_at=OLD)
        second = plant_specification(tmp_path, "Second written", updated_at=OLD)
        plant_specification(tmp_path, "Newest", updated_at=NEW)

        rows = tree(planner_client).json()["specifications"]

        assert [(row["title"], row["id"]) for row in rows] == [
            ("Newest", rows[0]["id"]),
            ("First written", first["documentation"]),
            ("Second written", second["documentation"]),
        ]

    def test_each_specification_carries_its_map_and_its_tasks_in_run_order(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The lot's rows as identities: the map above, the tasks in run order."""
        planted = plant_specification(
            tmp_path,
            "Checkout",
            status="taskified",
            content="# Specification",
            picture="# The map",
            tasks=("First", "Second", "Third"),
        )

        row = tree(planner_client).json()["specifications"][0]

        assert row["bigPicture"] == {
            "id": planted["picture"],
            "title": "The map",
            "state": "ready",
        }
        assert row["tasks"] == [
            {
                "id": planted["tasks"][position - 1],
                "position": position,
                "title": title,
                "state": "ready",
                "contentSize": len(f"# {title}".encode()),
            }
            for position, title in enumerate(("First", "Second", "Third"), start=1)
        ]
        assert row["taskCount"] == 3
        assert row["contentSize"] == len(b"# Specification")

    def test_a_specification_with_no_lot_is_a_leaf(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """Nothing to hang under it: no map row and no task."""
        plant_specification(tmp_path, "Draft only", picture=None)

        row = tree(planner_client).json()["specifications"][0]

        assert row["bigPicture"] is None
        assert row["tasks"] == []
        assert row["taskCount"] == 0

    def test_a_workspace_nobody_planned_in_answers_an_empty_list(
        self, planner_client: WorkspaceClient
    ):
        """No folder to be missing: "nothing here yet" is a 200 and []."""
        response = tree(planner_client)

        assert response.status_code == 200
        assert response.json()["specifications"] == []

    def test_each_workspace_is_answered_its_own_tree(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """One project's plan is not another's, whichever folder the request names."""
        plant_specification(tmp_path, "Mine")
        other = tmp_path / "project-b"
        other.mkdir()
        plant_specification(other, "Theirs")

        mine = tree(planner_client).json()["specifications"]
        theirs = tree(planner_client, about=other).json()["specifications"]

        assert [row["title"] for row in mine] == ["Mine"]
        assert [row["title"] for row in theirs] == ["Theirs"]


class TestTheNodeRead:
    """One node's body, read when it is selected."""

    def test_a_specification_node_carries_its_body_and_both_stamps(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        planted = plant_specification(
            tmp_path, "Checkout", status="ready", content="# The specification"
        )

        body = node(planner_client, "documentation", planted["documentation"]).json()

        assert body.pop("createdAt")
        assert body == {
            "kind": "documentation",
            "id": planted["documentation"],
            "title": "Checkout",
            "status": "ready",
            "updatedAt": OLD,
            "content": "# The specification",
        }

    def test_a_task_node_carries_its_body_its_remarks_and_its_specification(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """A task's evidence: the runner's notes travel with its body."""
        planted = plant_specification(tmp_path, "Checkout", status="taskified")
        remark = "- 2027-01-02T09:00:00+00:00 the retry ran it"
        task_id = plant_task(
            planted["documentation"],
            2,
            "Second",
            "# The task's body",
            state="done",
            remarks=remark,
        )

        body = node(planner_client, "task", task_id).json()

        assert body.pop("createdAt")
        assert body == {
            "kind": "task",
            "id": task_id,
            "title": "Second",
            "state": "done",
            "position": 2,
            "isBigPicture": False,
            "updatedAt": OLD,
            "content": "# The task's body",
            "remarks": remark,
            "documentationId": planted["documentation"],
            "documentationTitle": "Checkout",
            "documentationStatus": "taskified",
        }

    def test_the_big_picture_is_read_as_a_task(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """It is a task row in the store, and the head can say it is the map."""
        planted = plant_specification(tmp_path, "Checkout", picture="# The map")

        body = node(planner_client, "task", planted["picture"]).json()

        assert body["isBigPicture"] is True
        assert body["position"] == 0
        assert body["content"] == "# The map"
        assert body["documentationTitle"] == "Checkout"


class TestARefusedRead:
    """A row outside the workspace is the store's refusal, never an empty answer."""

    @pytest.mark.parametrize(
        ("kind", "key"),
        [
            ("documentation", "planning.documentation_unknown"),
            ("task", "planning.task_unknown"),
        ],
    )
    def test_a_foreign_id_rides_up_carrying_the_stores_key(
        self, tmp_path: Path, kind: str, key: str
    ):
        """The composition adds no sentence of its own to the store's refusal."""
        mine = plant_specification(tmp_path, "Mine", tasks=("First",))
        other = tmp_path / "project-b"
        other.mkdir()
        plant_specification(other, "Theirs")
        row = mine["documentation"] if kind == "documentation" else mine["tasks"][0]

        with pytest.raises(planner_read.PlannerReadError) as refused:
            planner_read.planner_node(str(other), kind, row)

        assert refused.value.refusal.key == key
        assert refused.value.status_code == 422

    def test_a_row_of_another_workspace_answers_the_stores_own_sentence(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The screen shows the store's sentence, which is the one the store raises."""
        mine = plant_specification(tmp_path, "Mine")
        other = tmp_path / "project-b"
        other.mkdir()
        plant_specification(other, "Theirs")
        root = tree(planner_client, about=other).json()["workspace"]

        with pytest.raises(appdb.AppStoreError) as refused:
            appdb.planning_documentation(root, mine["documentation"])
        asked = node(planner_client, "documentation", mine["documentation"], about=other)

        assert asked.status_code == 422
        assert asked.json()["detail"] == str(refused.value)

    @pytest.mark.parametrize(
        "params",
        [{"id": 1}, {"kind": "task"}, {}],
        ids=["no kind", "no id", "neither"],
    )
    def test_a_node_read_that_names_neither_answers_422(
        self, planner_client: WorkspaceClient, params: dict[str, Any]
    ):
        """The two names a node is addressed by are both required."""
        response = planner_client.get("/api/planner/node", params=params)

        assert response.status_code == 422
