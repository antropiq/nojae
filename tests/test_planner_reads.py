"""Tests for the Planner screen's two backend reads.

Both are asked **about the request's workspace**: every folder here is a
throw-away ``tmp_path`` one and every row is the suite's own temporary store, so
nothing reads this checkout's planning rows or its ``nojae.db``.

What is measured is the composition's contract and nothing of the store's rules:
the tree's shape and its two orderings, the thread's presence as a bare fact in
it, the absence of every Markdown body from it, the node bodies, the drafting
thread as ordered turns, and the refusals — a row outside the workspace, and a
column that is not a readable session envelope.
"""

import json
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


def thread(
    *turns: tuple[str, str], agent_mode: str | None = None, dropped: int | None = None
) -> str:
    """One stored drafting thread: a session envelope over the given turns."""
    envelope: dict[str, Any] = {
        "format": "nojae-chat-session",
        "version": 4,
        "messages": [{"role": role, "content": text} for role, text in turns],
    }
    if agent_mode is not None:
        envelope["agentMode"] = agent_mode
    if dropped is not None:
        envelope["droppedTurns"] = dropped
    return json.dumps(envelope)


def capture(folder: Path, planted: dict[str, Any], stored: str) -> None:
    """Write one column to the planted specification, keeping its own stamp."""
    appdb.planning_save_conversation_history(
        str(folder), planted["documentation"], stored
    )
    appdb._write(
        "UPDATE documentations SET updated_at = ? WHERE id = ?",
        (OLD, planted["documentation"]),
    )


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
        anywhere in it breaks the contract. A captured thread is dropped the same
        way: only its presence travels.
        """
        planted = plant_specification(
            tmp_path,
            "Bodyless",
            content="# A long specification body",
            picture="# The map's own body",
            tasks=("First", "Second"),
        )
        appdb.planning_save_conversation_history(
            str(tmp_path),
            planted["documentation"],
            json.dumps(
                {
                    "format": "nojae-chat-session",
                    "messages": [{"role": "user", "text": "a secret question"}],
                }
            ),
        )
        answer = tree(planner_client).json()

        assert body_keys(answer) == []
        assert "nojae-chat-session" not in json.dumps(answer)
        assert "a secret question" not in json.dumps(answer)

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

    def test_a_specification_holds_the_fact_of_a_captured_thread_and_no_text(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The fact only: whether a thread exists, never a turn of it."""
        plant_specification(tmp_path, "Bare")
        captured = plant_specification(tmp_path, "Captured")
        appdb.planning_save_conversation_history(
            str(tmp_path),
            captured["documentation"],
            json.dumps(
                {
                    "format": "nojae-chat-session",
                    "messages": [{"role": "user", "text": "a secret question"}],
                }
            ),
        )

        rows = {row["title"]: row for row in tree(planner_client).json()["specifications"]}

        assert rows["Captured"]["hasConversation"] is True
        assert rows["Bare"]["hasConversation"] is False

    def test_the_threads_presence_answers_whatever_the_specifications_status(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """A captured thread is the only condition, so every status carries the fact."""
        for status in ("draft", "ready", "taskified", "in_progress", "done", "archived"):
            planted = plant_specification(tmp_path, status, status=status)
            appdb.planning_save_conversation_history(
                str(tmp_path),
                planted["documentation"],
                json.dumps({"format": "nojae-chat-session", "messages": []}),
            )

        rows = {row["title"]: row for row in tree(planner_client).json()["specifications"]}

        assert {status: rows[status]["hasConversation"] for status in rows} == {
            status: True
            for status in (
                "draft",
                "ready",
                "taskified",
                "in_progress",
                "done",
                "archived",
            )
        }

    def test_a_workspace_nobody_planned_in_answers_an_empty_list(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """No folder to be missing: "nothing here yet" is a 200 and []."""
        response = tree(planner_client)

        assert response.status_code == 200
        assert response.json() == {
            "workspace": str(tmp_path.resolve()),
            "specifications": [],
        }

    def test_each_workspace_is_answered_its_own_tree(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """One project's plan is not another's, whichever folder the request names.

        The thread's presence is scoped the same way: a thread held in one folder
        answers no row of another.
        """
        plant_specification(tmp_path, "Mine")
        other = tmp_path / "project-b"
        other.mkdir()
        theirs = plant_specification(other, "Theirs")
        appdb.planning_save_conversation_history(
            str(other),
            theirs["documentation"],
            json.dumps({"format": "nojae-chat-session", "messages": []}),
        )

        mine = tree(planner_client).json()["specifications"]
        theirs = tree(planner_client, about=other).json()["specifications"]

        assert [row["title"] for row in mine] == ["Mine"]
        assert mine[0]["hasConversation"] is False
        assert [row["title"] for row in theirs] == ["Theirs"]
        assert theirs[0]["hasConversation"] is True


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


class TestTheConversationNode:
    """One specification's drafting thread: its turns and the document's head."""

    def test_a_thread_answers_its_turns_in_order_and_names_its_specification(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """Ordered data and the owning document, and no body of the document."""
        planted = plant_specification(
            tmp_path, "Checkout", status="ready", content="# The specification"
        )
        capture(
            tmp_path,
            planted,
            thread(
                ("user", "a question about the checkout"),
                ("assistant", "an answer about the checkout"),
            ),
        )

        body = node(planner_client, "conversation", planted["documentation"]).json()

        assert body.pop("createdAt")
        assert body == {
            "kind": "conversation",
            "id": planted["documentation"],
            "documentationId": planted["documentation"],
            "documentationTitle": "Checkout",
            "documentationStatus": "ready",
            "updatedAt": OLD,
            "agentMode": None,
            "droppedTurns": 0,
            "turns": [
                {"role": "user", "text": "a question about the checkout"},
                {"role": "assistant", "text": "an answer about the checkout"},
            ],
        }
        assert body_keys(body) == []

    def test_agent_mode_travels_when_the_envelope_names_an_agent(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """An honest answer about the record: the agent the thread was written by."""
        named = plant_specification(tmp_path, "With an agent")
        capture(tmp_path, named, thread(("user", "a question"), agent_mode="planner"))
        silent = plant_specification(tmp_path, "Without one")
        capture(tmp_path, silent, thread(("user", "a question")))

        assert (
            node(planner_client, "conversation", named["documentation"]).json()["agentMode"]
            == "planner"
        )
        assert (
            node(planner_client, "conversation", silent["documentation"]).json()["agentMode"]
            is None
        )

    def test_dropped_turns_travel_as_the_envelope_recorded_them(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """How many oldest turns the store's cap forced out, or zero."""
        trimmed = plant_specification(tmp_path, "Trimmed")
        capture(tmp_path, trimmed, thread(("assistant", "the last turn"), dropped=3))
        whole = plant_specification(tmp_path, "Whole")
        capture(tmp_path, whole, thread(("assistant", "the last turn")))

        assert (
            node(planner_client, "conversation", trimmed["documentation"]).json()["droppedTurns"]
            == 3
        )
        assert (
            node(planner_client, "conversation", whole["documentation"]).json()["droppedTurns"]
            == 0
        )

    def test_an_image_placeholder_reads_back_verbatim(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """The column holds the capture's one line, and the read rewrites nothing."""
        planted = plant_specification(tmp_path, "With a screenshot")
        capture(tmp_path, planted, thread(("user", "[image: mockup.png]")))

        body = node(planner_client, "conversation", planted["documentation"]).json()

        assert body["turns"] == [{"role": "user", "text": "[image: mockup.png]"}]

    def test_an_envelope_holding_no_turn_is_readable_with_no_turn(
        self, planner_client: WorkspaceClient, tmp_path: Path
    ):
        """Empty is the screen's sentence to paint, not a refusal."""
        planted = plant_specification(tmp_path, "Empty")
        capture(tmp_path, planted, thread())

        asked = node(planner_client, "conversation", planted["documentation"])

        assert asked.status_code == 200
        assert asked.json()["turns"] == []

    @pytest.mark.parametrize(
        "stored",
        [
            "the thread as a plain sentence",
            '[{"role": "user", "content": "a turn"}]',
            '{"format": "some-other-session", "messages": []}',
            '{"format": "nojae-chat-session"}',
            '{"format": "nojae-chat-session",'
            ' "messages": [{"role": "system", "content": "a rule"}]}',
            '{"format": "nojae-chat-session",'
            ' "messages": [{"role": "user", "content": 7}]}',
            "",
        ],
        ids=[
            "not JSON",
            "a JSON array",
            "another format",
            "no messages",
            "another role",
            "no text",
            "an empty column",
        ],
    )
    def test_a_column_that_is_not_a_session_envelope_is_refused_whole(
        self, planner_client: WorkspaceClient, tmp_path: Path, stored: str
    ):
        """Never an empty thread, never a half-parsed transcript."""
        planted = plant_specification(tmp_path, "Checkout")
        capture(tmp_path, planted, stored)

        asked = node(planner_client, "conversation", planted["documentation"])
        with pytest.raises(planner_read.PlannerReadError) as refused:
            planner_read.planner_node(
                str(tmp_path), "conversation", planted["documentation"]
            )

        assert asked.status_code == 422
        assert "Checkout" in asked.json()["detail"]
        assert refused.value.refusal.key == "planning.history_unreadable"
        assert refused.value.refusal.params == {"title": "Checkout"}
        assert refused.value.status_code == 422


class TestARefusedRead:
    """A row outside the workspace is the store's refusal, never an empty answer."""

    @pytest.mark.parametrize(
        ("kind", "key"),
        [
            ("documentation", "planning.documentation_unknown"),
            ("task", "planning.task_unknown"),
            ("conversation", "planning.documentation_unknown"),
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
        row = mine["tasks"][0] if kind == "task" else mine["documentation"]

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
