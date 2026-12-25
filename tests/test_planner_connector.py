"""The planning connector: its binding, its reads, and its refusals.

The connector is the agent surface of the planning store, and the rule that
makes it safe is the **binding**: it is launched on one project folder and one
store file, resolves the workspace row at boot, and no verb takes a path, a
workspace id or a workspace name. So what is asserted here is what that rule
buys:

* three spellings of one folder answer one workspace, and only a **write**
  makes the row;
* a project nobody has planned in answers empty, and the read creates nothing;
* a row written for another folder is unreachable — every verb that names it
  answers the refusal instead;
* an unusable store (a file that is not there, a level this connector does not
  understand) answers one sentence, never a traceback.

* the write verbs keep the two state machines, the caps and the lot shape the
  spec states, and a refused write leaves every row exactly as it was.

The store under test is the suite's own temporary one (``tests/conftest.py``), so
nothing here names a location, and the rows a case needs but is not asserting
about are written through the app's own accessors.
"""

import asyncio
import inspect
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from mcp_connectors import planner_mcp as planner
from src.core import appdb


@pytest.fixture(autouse=True)
def _forget_the_binding():
    """Every test starts and ends unbound: the binding is process state."""
    planner.close()
    yield
    planner.close()


@pytest.fixture
def store() -> str:
    """The suite's booted store file, as the declaration would pass it."""
    return str(appdb.database_path())


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    """A project folder of this test's own, made on disk."""
    root = tmp_path / "project"
    root.mkdir()
    return root


def answer(text: str):
    """A tool's answer, parsed — a refusal is the string, so it is caught here."""
    return json.loads(text)


def is_refusal(text: str) -> bool:
    """Whether a tool answered a refusal rather than data."""
    return text.startswith("Error: ") and "Traceback" not in text


def bound(folder: Path | str, store: str) -> None:
    """Bind the connector, asserting it came up."""
    state = planner.bind(str(folder), store)
    assert state["problem"] is None, state["problem"]


# -- the binding ----------------------------------------------------------------


class TestTheWorkspaceIsResolvedAtBoot:
    def test_three_spellings_of_one_folder_are_one_workspace(
        self, folder: Path, store: str, monkeypatch: pytest.MonkeyPatch
    ):
        """``~``-prefixed, relative and already canonical: one row, one id."""
        monkeypatch.setenv("HOME", str(folder.parent))
        monkeypatch.setenv("USERPROFILE", str(folder.parent))
        spellings = [str(folder), f"~/{folder.name}"]

        def each_spelling():
            for spelling in spellings:
                bound(spelling, store)
                yield answer(planner.current_workspace())
            monkeypatch.chdir(folder.parent)
            bound(folder.name, store)
            yield answer(planner.current_workspace())

        # Read through all three first: a read never creates the row.
        for workspace in each_spelling():
            assert workspace["exists"] is False
            assert workspace["path"] == str(folder.resolve())
        assert appdb.planning_workspace(str(folder)) is None

        # The write is what materialises it, and then all three answer that row.
        written = appdb.planning_ensure_workspace(str(folder))
        for workspace in each_spelling():
            assert workspace["id"] == written["id"]
            assert workspace["path"] == str(folder.resolve())
            assert workspace["exists"] is True

    def test_a_project_nobody_planned_in_answers_empty_and_stays_unwritten(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        assert answer(planner.list_documentations()) == []
        workspace = answer(planner.current_workspace())
        assert workspace["exists"] is False
        assert workspace["id"] is None
        # A read never creates the row, however many of them run.
        assert answer(planner.list_documentations("draft")) == []
        assert appdb.planning_workspace(str(folder)) is None

    def test_current_workspace_says_whether_the_row_already_existed(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        assert answer(planner.current_workspace())["exists"] is False
        appdb.planning_add_documentation(str(folder), "A spec", "# Spec")
        assert answer(planner.current_workspace())["exists"] is True

    def test_a_folder_that_is_not_a_folder_is_a_refusal(
        self, tmp_path: Path, store: str
    ):
        state = planner.bind(str(tmp_path / "never"), store)
        assert state["problem"] is not None
        assert "not a folder" in state["problem"]
        assert is_refusal(planner.current_workspace())

    def test_no_store_named_is_a_refusal(self, folder: Path):
        state = planner.bind(str(folder), "")
        assert state["problem"] is not None
        assert "cannot be opened" in state["problem"]
        assert is_refusal(planner.list_documentations())


# -- the reads ------------------------------------------------------------------


class TestTheReads:
    def test_the_listing_carries_no_body(self, folder: Path, store: str):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        bound(folder, store)
        listed = answer(planner.list_documentations())
        assert [row["title"] for row in listed] == ["Checkout"]
        assert listed[0]["content_size"] == len(b"# Spec")
        assert "content" not in listed[0]
        assert "conversation_history" not in listed[0]

        read = answer(planner.read_documentation(document["id"]))
        assert read["content"] == "# Spec"

    def test_a_status_narrows_the_listing(self, folder: Path, store: str):
        appdb.planning_add_documentation(str(folder), "Draft one")
        ready = appdb.planning_add_documentation(str(folder), "Locked one")
        appdb._write(
            "UPDATE documentations SET status = 'ready' WHERE id = ?", (ready["id"],)
        )
        bound(folder, store)
        assert [
            row["title"] for row in answer(planner.list_documentations("ready"))
        ] == ["Locked one"]
        assert len(answer(planner.list_documentations())) == 2

    def test_an_unknown_status_is_a_refusal(self, folder: Path, store: str):
        bound(folder, store)
        refused = planner.list_documentations("finished")
        assert is_refusal(refused)
        assert "finished" in refused

    def test_a_document_is_read_by_id_or_by_title(self, folder: Path, store: str):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        bound(folder, store)
        by_id = answer(planner.read_documentation(document["id"]))
        by_title = answer(planner.read_documentation(title="Checkout"))
        assert by_id == by_title
        # The id is the tie-breaker when both are given.
        assert answer(
            planner.read_documentation(document["id"], "Some other title")
        ) == by_id

    def test_a_title_that_names_nothing_lists_the_titles_it_could_have(
        self, folder: Path, store: str
    ):
        appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        bound(folder, store)
        refused = planner.read_documentation(title="Missing")
        assert is_refusal(refused)
        assert "Checkout" in refused

    def test_the_lot_read_carries_identities_and_no_task_body(
        self, folder: Path, store: str
    ):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        _insert_task(document["id"], 0, "The map", "# Map", picture=True)
        _insert_task(document["id"], 1, "First", "# First body")
        bound(folder, store)
        lot = answer(planner.list_task_lot(document["id"]))
        assert lot["documentation"]["title"] == "Checkout"
        assert lot["big_picture"]["title"] == "The map"
        assert lot["big_picture"]["content_size"] == len(b"# Map")
        assert [task["title"] for task in lot["tasks"]] == ["First"]
        assert lot["tasks"][0]["position"] == 1
        assert "content" not in lot["tasks"][0]

    def test_a_captured_thread_is_never_in_an_answer(self, folder: Path, store: str):
        """The body a model can see never contains the thread it is standing in."""
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        task = _insert_task(document["id"], 1, "First", "# First body")
        appdb.planning_save_conversation_history(
            str(folder),
            document["id"],
            '{"format": "nojae-chat-session", "version": 4,'
            ' "messages": [{"role": "user", "content": "a drafting remark"}]}',
        )
        bound(folder, store)
        answers = [
            planner.list_documentations(),
            planner.read_documentation(document["id"]),
            planner.list_task_lot(document["id"]),
            planner.read_task(task),
            planner.current_workspace(),
        ]
        for written in answers:
            assert "drafting remark" not in written
            assert "nojae-chat-session" not in written

    def test_a_task_is_read_with_its_body_and_remarks(self, folder: Path, store: str):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        task = _insert_task(document["id"], 1, "First", "# First body")
        appdb.planning_append_remark(str(folder), task, "did it")
        bound(folder, store)
        read = answer(planner.read_task(task))
        assert read["content"] == "# First body"
        assert "did it" in read["remarks"]
        assert read["documentation_id"] == document["id"]


# -- another workspace's rows ---------------------------------------------------


class TestAnotherWorkspacesRowsAreUnreachable:
    @pytest.fixture
    def other(self, tmp_path: Path) -> tuple[Path, dict]:
        """A second project folder, with a document and a task of its own."""
        root = tmp_path / "elsewhere"
        root.mkdir()
        document = appdb.planning_add_documentation(str(root), "Theirs", "# Theirs")
        task = _insert_task(document["id"], 1, "Their task", "# Their body")
        return root, {"documentation": document["id"], "task": task}

    def test_no_verb_reaches_the_other_workspaces_rows(
        self, folder: Path, store: str, other
    ):
        _, theirs = other
        bound(folder, store)
        refused = [
            planner.list_documentations(),
            planner.read_documentation(theirs["documentation"]),
            planner.read_documentation(title="Theirs"),
            planner.list_task_lot(theirs["documentation"]),
            planner.read_task(theirs["task"]),
        ]
        assert answer(refused[0]) == []
        for text in refused[1:]:
            assert is_refusal(text), text
        # And a title that exists over there is not even named as a candidate.
        assert "Theirs" not in refused[2]

    def test_the_other_workspace_reads_its_own_rows(
        self, folder: Path, store: str, other
    ):
        """The binding is what scopes the read, not the rows' existence."""
        elsewhere, theirs = other
        bound(elsewhere, store)
        assert answer(planner.read_documentation(theirs["documentation"]))["title"] == (
            "Theirs"
        )
        assert answer(planner.read_task(theirs["task"]))["title"] == "Their task"


# -- the refusals ---------------------------------------------------------------


class TestAnUnusableStoreIsANamedState:
    def test_a_store_that_is_not_there_is_one_sentence(
        self, folder: Path, tmp_path: Path
    ):
        missing = tmp_path / "absent-store"
        state = planner.bind(str(folder), str(missing))
        assert state["problem"] is not None
        assert "cannot be opened" in state["problem"]
        for text in (
            planner.current_workspace(),
            planner.list_documentations(),
            planner.read_documentation(1),
            planner.list_task_lot(1),
            planner.read_task(1),
        ):
            assert is_refusal(text), text
        assert not missing.exists(), "an open must never create the store"

    def test_an_unknown_schema_level_is_one_sentence(self, folder: Path, tmp_path: Path):
        stranger = tmp_path / "future-store"
        conn = sqlite3.connect(stranger)
        try:
            conn.execute("PRAGMA user_version = 99")
        finally:
            conn.close()
        state = planner.bind(str(folder), str(stranger))
        assert state["problem"] is not None
        assert "99" in state["problem"]
        assert is_refusal(planner.list_documentations())

    def test_a_file_that_is_not_a_database_is_one_sentence(
        self, folder: Path, tmp_path: Path
    ):
        impostor = tmp_path / "not-a-store"
        impostor.write_text("this is not a database", encoding="utf-8")
        state = planner.bind(str(folder), str(impostor))
        assert state["problem"] is not None
        assert is_refusal(planner.current_workspace())

    def test_a_held_lock_is_named_apart_from_an_unusable_store(self):
        """A busy store is a fact a caller can wait out; a broken one is not."""
        held = str(planner.store_error(sqlite3.OperationalError("database is locked"), "s"))
        assert "held by another writer" in held
        broken = str(
            planner.store_error(sqlite3.DatabaseError("file is not a database"), "s")
        )
        assert "held by another writer" not in broken
        assert "not a usable database" in broken


class TestTheProcessRefusesToServeAnUnusableStore:
    def test_main_answers_one_on_stderr_and_serves_nothing(
        self, folder: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ):
        """The boot contract: a refusal is a sentence on the banner, exit 1."""
        code = planner.main(
            [
                "--root-dir", str(folder),
                "--store", str(tmp_path / "absent-store"),
                "--transport", "stdio",
            ]
        )
        assert code == 1
        printed = capsys.readouterr()
        assert "cannot be opened" in printed.err
        # stdio carries JSON-RPC on stdout, so the banner must not be there.
        assert printed.out == ""


# -- the verb surface -----------------------------------------------------------


def advertised() -> list:
    """The tools this connector publishes — what the hub actually asks for."""
    return asyncio.run(planner.server.list_tools())


#: Everything a verb may name: row ids, a title, a state word, a body, a remark, a
#: position. Nothing that could address a workspace, and never a path.
ALLOWED_ARGUMENTS = frozenset(
    {
        "documentation_id",
        "task_id",
        "title",
        "status",
        "state",
        "content",
        "position",
        "text",
    }
)


class TestTheConnectionTheConnectorOpens:
    def test_it_carries_this_files_two_settings_and_the_busy_timeout(self):
        """WAL, foreign keys and the timeout — the same three the app carries."""
        with closing(planner.open_store(str(appdb.database_path()))) as conn:
            assert conn.execute("PRAGMA journal_mode").fetchone() == ("wal",)
            assert conn.execute("PRAGMA foreign_keys").fetchone() == (1,)
            assert conn.execute("PRAGMA busy_timeout").fetchone() == (
                planner.shared.BUSY_TIMEOUT_MS,
            )

    def test_an_open_never_creates_the_store(self, tmp_path: Path):
        absent = tmp_path / "not-made-yet"
        with pytest.raises(planner.PlannerRefusal):
            planner.open_store(str(absent))
        assert not absent.exists()


class TestTheSchemaLevelTheConnectorUnderstands:
    def test_it_is_the_level_the_app_writes(self):
        """Two processes, one level: a file one of them cannot read is a dead end."""
        assert planner.shared.SCHEMA_LEVEL == appdb.SCHEMA_VERSION

    def test_a_level_behind_is_refused_too(self, folder: Path, tmp_path: Path):
        older = tmp_path / "old-store"
        conn = sqlite3.connect(str(older))
        try:
            conn.execute("PRAGMA user_version = 2")
        finally:
            conn.close()
        state = planner.bind(str(folder), str(older))
        assert state["problem"] is not None
        assert "2" in state["problem"]


class TestTheVerbSurface:
    def test_no_verb_takes_a_path_a_workspace_id_or_a_name(self):
        """The binding rule, as the published schemas: only row ids and titles."""
        for tool in advertised():
            parameters = set(tool.input_schema.get("properties", {}))
            assert parameters <= ALLOWED_ARGUMENTS, f"{tool.name} takes {parameters}"

    def test_no_read_returns_or_accepts_a_conversation_history(self):
        """The column is the app's alone — no verb names it, no answer carries it."""
        for tool in advertised():
            assert "conversation" not in json.dumps(tool.input_schema)
            assert "conversation" not in (tool.description or "")

    def test_no_write_body_takes_or_answers_a_conversation_history(self):
        """The verb bodies are the other half: an argument can hide in a signature."""
        for name, body in vars(planner.planner_tools).items():
            if name.startswith("_") or not inspect.isfunction(body):
                continue
            assert "conversation" not in " ".join(inspect.signature(body).parameters), (
                name
            )


    def test_the_five_read_verbs_are_the_whole_surface(self):
        """The reads, in order — the writes follow them."""
        assert [tool.name for tool in advertised()][:5] == [
            "current_workspace",
            "list_documentations",
            "read_documentation",
            "list_task_lot",
            "read_task",
        ]

    def test_the_write_verbs_are_the_ones_of_the_spec(self):
        assert [tool.name for tool in advertised()][5:] == [
            "create_documentation",
            "update_documentation",
            "set_documentation_status",
            "create_task",
            "set_big_picture",
            "update_task",
            "set_task_state",
            "append_task_remark",
            "delete_task",
            "discard_task_lot",
            "delete_documentation",
        ]


# -- the write verbs ------------------------------------------------------------


class TestTheDocumentationWrites:
    def test_a_create_lands_as_a_draft_and_materialises_the_workspace(
        self, folder: Path, store: str
    ):
        """The first write is what makes the workspace row; a read never does."""
        bound(folder, store)
        assert appdb.planning_workspace(str(folder)) is None
        created = answer(planner.create_documentation("Checkout", "# Spec"))
        assert created["title"] == "Checkout"
        assert created["status"] == "draft"
        assert created["content"] == "# Spec"
        assert appdb.planning_workspace(str(folder)) is not None
        # A create is never a lock, so it never answers one.
        assert "locked" not in created

    def test_a_refused_create_writes_nothing_at_all(self, folder: Path, store: str):
        """A validation that fails leaves no workspace row behind either."""
        bound(folder, store)
        refused = planner.create_documentation("  ", "# Spec")
        assert is_refusal(refused)
        assert appdb.planning_workspace(str(folder)) is None

    def test_a_duplicate_title_is_refused(self, folder: Path, store: str):
        bound(folder, store)
        planner.create_documentation("Checkout", "# One")
        refused = planner.create_documentation("Checkout", "# Two")
        assert is_refusal(refused)
        assert "Checkout" in refused

    def test_the_body_and_title_are_replaced_whole(self, folder: Path, store: str):
        bound(folder, store)
        created = answer(planner.create_documentation("Checkout", "# One"))
        updated = answer(
            planner.update_documentation(created["id"], title="Cart", content="# Two")
        )
        assert updated["title"] == "Cart"
        assert updated["content"] == "# Two"
        # One field alone is a legal update too.
        assert answer(planner.update_documentation(created["id"], content="# Three"))[
            "content"
        ] == "# Three"

    def test_a_taskified_documents_body_is_refused(self, folder: Path, store: str):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        appdb._write(
            "UPDATE documentations SET status = 'taskified' WHERE id = ?",
            (document["id"],),
        )
        bound(folder, store)
        refused = planner.update_documentation(document["id"], content="# New")
        assert is_refusal(refused)
        assert "taskified" in refused
        assert answer(planner.read_documentation(document["id"]))["content"] == "# Spec"


class TestTheDocumentationMachine:
    def test_draft_to_ready_is_the_lock(self, folder: Path, store: str):
        bound(folder, store)
        created = answer(planner.create_documentation("Checkout", "# Spec"))
        moved = answer(planner.set_documentation_status(created["id"], "ready"))
        assert moved["status"] == "ready"
        assert moved["locked"] is True

    def test_a_re_lock_is_legal_and_is_not_a_new_document(
        self, folder: Path, store: str
    ):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        appdb._write(
            "UPDATE documentations SET status = 'ready' WHERE id = ?", (document["id"],)
        )
        bound(folder, store)
        moved = answer(planner.set_documentation_status(document["id"], "ready"))
        assert moved["status"] == "ready"
        assert moved["locked"] is True

    def test_ready_goes_back_to_draft_while_no_task_exists(
        self, folder: Path, store: str
    ):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        appdb._write(
            "UPDATE documentations SET status = 'ready' WHERE id = ?", (document["id"],)
        )
        bound(folder, store)
        assert answer(planner.set_documentation_status(document["id"], "draft"))[
            "status"
        ] == "draft"

    def test_ready_to_draft_is_refused_once_the_document_has_tasks(
        self, folder: Path, store: str
    ):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        appdb._write(
            "UPDATE documentations SET status = 'ready' WHERE id = ?", (document["id"],)
        )
        _insert_task(document["id"], 1, "First", "# First")
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "draft")
        assert is_refusal(refused)
        assert "ready" in refused and "draft" in refused
        assert answer(planner.read_documentation(document["id"]))["status"] == "ready"

    def test_the_two_runner_states_are_refused_from_every_state(
        self, folder: Path, store: str
    ):
        """No connector verb can fake a finished lot, whatever the row says."""
        for current in planner.shared.DOCUMENTATION_STATUSES:
            document = appdb.planning_add_documentation(
                str(folder), f"Spec {current}", "# Spec"
            )
            appdb._write(
                "UPDATE documentations SET status = ? WHERE id = ?",
                (current, document["id"]),
            )
            bound(folder, store)
            for refused_state in ("in_progress", "done"):
                refused = planner.set_documentation_status(document["id"], refused_state)
                assert is_refusal(refused), (current, refused_state)
                assert "lot runner" in refused
                assert answer(planner.read_documentation(document["id"]))[
                    "status"
                ] == current

    def test_an_unknown_status_names_the_ones_that_exist(self, folder: Path, store: str):
        bound(folder, store)
        created = answer(planner.create_documentation("Checkout", "# Spec"))
        refused = planner.set_documentation_status(created["id"], "published")
        assert is_refusal(refused)
        assert "published" in refused and "taskified" in refused

    def test_archiving_from_in_progress_is_refused(self, folder: Path, store: str):
        document = appdb.planning_add_documentation(str(folder), "Checkout", "# Spec")
        appdb._write(
            "UPDATE documentations SET status = 'in_progress' WHERE id = ?",
            (document["id"],),
        )
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "archived")
        assert is_refusal(refused)
        assert answer(planner.read_documentation(document["id"]))[
            "status"
        ] == "in_progress"

    def test_the_discard_is_the_only_taskified_to_ready_path(
        self, folder: Path, store: str
    ):
        document = _taskified(appdb, str(folder))
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "ready")
        assert is_refusal(refused)
        assert "discard" in refused.lower()
        assert answer(planner.read_documentation(document["id"]))[
            "status"
        ] == "taskified"


class TestTheLotShapeAtTaskification:
    def test_a_well_formed_lot_taskifies(self, folder: Path, store: str):
        document = _ready_document(appdb, str(folder))
        _insert_task(document["id"], 0, "The map", "# Map", picture=True)
        _insert_task(document["id"], 1, "First", "# First")
        bound(folder, store)
        moved = answer(planner.set_documentation_status(document["id"], "taskified"))
        assert moved["status"] == "taskified"

    def test_a_lot_with_no_big_picture_is_refused(self, folder: Path, store: str):
        document = _ready_document(appdb, str(folder))
        _insert_task(document["id"], 1, "First", "# First")
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "taskified")
        assert is_refusal(refused)
        assert "no_big_picture" in refused
        assert answer(planner.read_documentation(document["id"]))["status"] == "ready"

    def test_a_lot_with_no_task_beside_the_map_is_refused(
        self, folder: Path, store: str
    ):
        document = _ready_document(appdb, str(folder))
        _insert_task(document["id"], 0, "The map", "# Map", picture=True)
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "taskified")
        assert is_refusal(refused)
        assert "empty_lot" in refused

    def test_an_over_cap_big_picture_cannot_taskify(self, folder: Path, store: str):
        """The cap is a validation at write time, not a silent drop at read time."""
        document = _ready_document(appdb, str(folder))
        _insert_task(
            document["id"],
            0,
            "The map",
            "x" * (planner.shared.MAX_DOCUMENTATION_BYTES + 1),
            picture=True,
        )
        _insert_task(document["id"], 1, "First", "# First")
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "taskified")
        assert is_refusal(refused)
        assert "big_picture_too_large" in refused
        assert answer(planner.read_documentation(document["id"]))["status"] == "ready"

    def test_a_lot_over_the_task_cap_is_refused(self, folder: Path, store: str):
        document = _ready_document(appdb, str(folder))
        _insert_task(document["id"], 0, "The map", "# Map", picture=True)
        appdb._write(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)"
            " INSERT INTO tasks (documentation_id, title, content, position,"
            " is_big_picture, state, created_at, updated_at)"
            " SELECT ?, 'Task ' || i, '# Body', i, 0, 'ready',"
            " datetime('now'), datetime('now') FROM n",
            (planner.shared.MAX_TASKS_PER_LOT, document["id"]),
        )
        bound(folder, store)
        refused = planner.set_documentation_status(document["id"], "taskified")
        assert is_refusal(refused)
        assert "lot_too_large" in refused


class TestTheLotWrites:
    def test_a_big_picture_is_created_once_and_then_replaced(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        first = answer(planner.set_big_picture(document["id"], "# Map"))
        assert first["position"] == 0
        assert first["is_big_picture"] is True
        assert first["title"] == "Checkout"  # a create defaults to the document's
        second = answer(planner.set_big_picture(document["id"], "# Map v2"))
        assert second["id"] == first["id"]
        assert second["content"] == "# Map v2"
        assert second["title"] == "Checkout"  # and a replace keeps it

    def test_a_task_is_created_at_its_position(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        assert (task["position"], task["title"], task["state"]) == (1, "First", "ready")
        assert task["is_big_picture"] is False

    def test_position_zero_belongs_to_the_big_picture(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        refused = planner.create_task(document["id"], 0, "First", "# First")
        assert is_refusal(refused)
        assert "set_big_picture" in refused

    def test_a_duplicate_position_is_refused_not_renumbered(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        planner.create_task(document["id"], 1, "First", "# First")
        refused = planner.create_task(document["id"], 1, "Second", "# Second")
        assert is_refusal(refused)
        assert "First" in refused
        lot = answer(planner.list_task_lot(document["id"]))
        assert [task["title"] for task in lot["tasks"]] == ["First"]

    def test_a_colliding_reposition_is_refused_not_renumbered(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        planner.create_task(document["id"], 1, "First", "# First")
        second = answer(planner.create_task(document["id"], 2, "Second", "# Second"))
        refused = planner.update_task(second["id"], position=1)
        assert is_refusal(refused)
        assert "First" in refused
        assert answer(planner.read_task(second["id"]))["position"] == 2
        assert answer(planner.read_task(second["id"]))["title"] == "Second"

    def test_a_task_is_updated_field_by_field(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        planner.create_task(document["id"], 1, "First", "# First")
        created = answer(planner.create_task(document["id"], 2, "Second", "# Second"))
        updated = answer(planner.update_task(created["id"], position=3, title="Third"))
        assert (updated["position"], updated["title"], updated["content"]) == (
            3,
            "Third",
            "# Second",
        )

    def test_the_big_picture_is_written_by_its_own_verb(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        picture = answer(planner.set_big_picture(document["id"], "# Map"))
        refused = planner.update_task(picture["id"], content="# Other map")
        assert is_refusal(refused)
        assert answer(planner.read_task(picture["id"]))["content"] == "# Map"

    def test_a_task_is_deleted_from_its_own_lot_only(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        other = answer(planner.create_documentation("Other", "# Other"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        refused = planner.delete_task(other["id"], task["id"])
        assert is_refusal(refused)
        assert answer(planner.read_task(task["id"]))["title"] == "First"
        deleted = answer(planner.delete_task(document["id"], task["id"]))
        assert deleted["deleted"] is True
        assert is_refusal(planner.read_task(task["id"]))

    def test_the_lot_writes_are_refused_once_the_document_is_taskified(
        self, folder: Path, store: str
    ):
        document = _taskified(appdb, str(folder))
        bound(folder, store)
        for refused in (
            planner.create_task(document["id"], 5, "Later", "# Later"),
            planner.set_big_picture(document["id"], "# New map"),
        ):
            assert is_refusal(refused), refused
            assert "taskified" in refused


class TestTheTaskStates:
    def test_every_legal_move_of_the_task_machine_lands(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        # §6.2's table, walked from `ready` to `done` and back out of `failed`.
        for state in ("on_going", "done"):
            moved = answer(planner.set_task_state(task["id"], state))
            assert moved["state"] == state
        other = answer(planner.create_task(document["id"], 2, "Second", "# Second"))
        for state in ("on_going", "ready", "on_going", "failed", "ready"):
            moved = answer(planner.set_task_state(other["id"], state))
            assert moved["state"] == state

    def test_done_is_terminal_for_a_task(self, folder: Path, store: str):
        """`done` is the run's evidence: no connector verb moves it back."""
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        planner.set_task_state(task["id"], "on_going")
        planner.set_task_state(task["id"], "done")
        for state in ("ready", "on_going", "failed"):
            refused = planner.set_task_state(task["id"], state)
            assert is_refusal(refused), state
        assert answer(planner.read_task(task["id"]))["state"] == "done"

    def test_an_illegal_move_names_both_states_and_leaves_the_row(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        refused = planner.set_task_state(task["id"], "done")
        assert is_refusal(refused)
        assert "ready" in refused and "done" in refused
        assert answer(planner.read_task(task["id"]))["state"] == "ready"

    def test_an_unknown_state_names_the_four(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        refused = planner.set_task_state(task["id"], "not_started")
        assert is_refusal(refused)
        assert "not_started" in refused and "on_going" in refused

    def test_the_big_picture_never_leaves_ready(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        picture = answer(planner.set_big_picture(document["id"], "# Map"))
        for state in ("on_going", "done", "failed"):
            refused = planner.set_task_state(picture["id"], state)
            assert is_refusal(refused), state
            assert "map" in refused
        assert answer(planner.read_task(picture["id"]))["state"] == "ready"


class TestTheRemarks:
    def test_two_appends_leave_both_bullets_in_order(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        planner.append_task_remark(task["id"], "Could not reach the API")
        second = answer(planner.append_task_remark(task["id"], "Retried once"))
        lines = second["remarks"].splitlines()
        assert len(lines) == 2
        assert "Could not reach the API" in lines[0]
        assert "Retried once" in lines[1]

    def test_a_remark_over_the_cap_is_refused_not_truncated(
        self, folder: Path, store: str
    ):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        planner.append_task_remark(task["id"], "First")
        before = answer(planner.read_task(task["id"]))["remarks"]
        refused = planner.append_task_remark(
            task["id"], "x" * (planner.shared.MAX_REMARKS_BYTES + 1)
        )
        assert is_refusal(refused)
        assert answer(planner.read_task(task["id"]))["remarks"] == before

    def test_an_empty_remark_appends_nothing(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        task = answer(planner.create_task(document["id"], 1, "First", "# First"))
        assert is_refusal(planner.append_task_remark(task["id"], "   "))
        assert answer(planner.read_task(task["id"]))["remarks"] == ""


class TestTheLotDiscard:
    def test_the_discard_deletes_the_lot_and_moves_the_document(
        self, folder: Path, store: str
    ):
        document = _taskified(appdb, str(folder))
        bound(folder, store)
        discarded = answer(planner.discard_task_lot(document["id"]))
        assert discarded["status"] == "ready"
        assert discarded["discarded_tasks"] == 2
        lot = answer(planner.list_task_lot(document["id"]))
        assert lot["big_picture"] is None and lot["tasks"] == []

    def test_a_lot_cannot_be_discarded_while_its_document_is_in_progress(
        self, folder: Path, store: str
    ):
        document = _taskified(appdb, str(folder))
        appdb._write(
            "UPDATE documentations SET status = 'in_progress' WHERE id = ?",
            (document["id"],),
        )
        bound(folder, store)
        refused = planner.discard_task_lot(document["id"])
        assert is_refusal(refused)
        assert "in_progress" in refused
        lot = answer(planner.list_task_lot(document["id"]))
        assert lot["task_count"] == 1
        assert answer(planner.read_documentation(document["id"]))[
            "status"
        ] == "in_progress"

    def test_a_draft_has_no_lot_to_discard(self, folder: Path, store: str):
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        refused = planner.discard_task_lot(document["id"])
        assert is_refusal(refused)
        assert "draft" in refused


class TestTheDocumentationDeletion:
    def test_deleting_a_document_takes_its_lot_with_it(
        self, folder: Path, store: str
    ):
        """The cascade is the store's: no task row is left behind."""
        document = _taskified(appdb, str(folder))
        bound(folder, store)
        deleted = answer(planner.delete_documentation(document["id"]))
        assert deleted["deleted"] is True
        assert deleted["deleted_tasks"] == 2
        assert is_refusal(planner.read_documentation(document["id"]))
        assert appdb._read(
            "SELECT count(*) FROM tasks WHERE documentation_id = ?", (document["id"],)
        )[0][0] == 0

    def test_a_document_with_no_lot_is_deleted_too(self, folder: Path, store: str):
        """No status guards the deletion, so a draft goes as easily as a lot."""
        bound(folder, store)
        document = answer(planner.create_documentation("Checkout", "# Spec"))
        deleted = answer(planner.delete_documentation(document["id"]))
        assert deleted["deleted"] is True
        assert deleted["deleted_tasks"] == 0
        assert answer(planner.list_documentations()) == []

    def test_an_unknown_document_id_is_a_refusal(self, folder: Path, store: str):
        bound(folder, store)
        refused = planner.delete_documentation(9999)
        assert is_refusal(refused)
        assert "9999" in refused


class TestTheWriteRefusalsWriteNothing:
    def test_an_unknown_row_is_a_refusal_not_a_traceback(self, folder: Path, store: str):
        bound(folder, store)
        refused = planner.update_documentation(9999, content="# New")
        assert is_refusal(refused)
        assert "9999" in refused

    def test_a_write_is_scoped_to_the_bound_workspace(
        self, folder: Path, store: str, tmp_path: Path
    ):
        """A row another folder wrote is unreachable by every write verb."""
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        theirs = appdb.planning_add_documentation(str(elsewhere), "Theirs", "# Theirs")
        their_task = _insert_task(theirs["id"], 1, "Their task", "# Their body")
        bound(folder, store)
        for refused in (
            planner.update_documentation(theirs["id"], content="# Mine now"),
            planner.set_documentation_status(theirs["id"], "ready"),
            planner.create_task(theirs["id"], 2, "Mine", "# Mine"),
            planner.set_big_picture(theirs["id"], "# Mine"),
            planner.update_task(their_task, content="# Mine now"),
            planner.set_task_state(their_task, "on_going"),
            planner.append_task_remark(their_task, "mine"),
            planner.delete_task(theirs["id"], their_task),
            planner.discard_task_lot(theirs["id"]),
            planner.delete_documentation(theirs["id"]),
        ):
            assert is_refusal(refused), refused
        assert appdb.planning_documentation(
            str(elsewhere), theirs["id"]
        )["status"] == "draft"

    def test_a_busy_store_answers_one_named_refusal(self, folder: Path, store: str):
        """A held lock is a refusal, never a retry loop and never a half write."""
        bound(folder, store)
        holder = appdb.connect()
        try:
            holder.execute("BEGIN IMMEDIATE")
            refused = planner.create_documentation("Checkout", "# Spec")
        finally:
            holder.execute("ROLLBACK")
            holder.close()
        assert is_refusal(refused)
        assert "held by another writer" in refused
        assert answer(planner.list_documentations()) == []


def _ready_document(appdb_module, folder: str) -> dict:
    """A document of ``folder`` already locked ``ready`` — what taskifying needs."""
    document = appdb_module.planning_add_documentation(folder, "Checkout", "# Spec")
    appdb_module._write(
        "UPDATE documentations SET status = 'ready' WHERE id = ?", (document["id"],)
    )
    return document


def _taskified(appdb_module, folder: str) -> dict:
    """A document with a well-formed lot already ``taskified``."""
    document = _ready_document(appdb_module, folder)
    _insert_task(document["id"], 0, "The map", "# Map", picture=True)
    _insert_task(document["id"], 1, "First", "# First")
    appdb_module._write(
        "UPDATE documentations SET status = 'taskified' WHERE id = ?", (document["id"],)
    )
    return document
def _insert_task(
    documentation_id: int, position: int, title: str, content: str, *, picture: bool = False
) -> int:
    """A task row, written through the store seam — the connector's write is a
    later task, so these fixtures stand in for it."""
    appdb._write(
        "INSERT INTO tasks (documentation_id, title, content, position,"
        " is_big_picture, state, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, 'ready', datetime('now'), datetime('now'))",
        (documentation_id, title, content, position, 1 if picture else 0),
    )
    return appdb._read(
        "SELECT id FROM tasks WHERE documentation_id = ? AND position = ?",
        (documentation_id, position),
    )[0][0]
