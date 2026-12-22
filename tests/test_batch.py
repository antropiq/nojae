"""Tests for batch mode's backend surface: the lot listing, ``batchContext``
and the ``POST /run`` exclusion of a streaming chat reply.

**The lot is one folder's lot** (clws-09, spec §5.7 rule 32): every request here
names its workspace through :func:`~tests.conftest.workspace_params` — the
harness's one spelling of the field — so what is measured is the field and never
the lot's interim environment fallback. The folder is always a throw-away
``tmp_path`` one, so nothing here reads the repository's own ``todos/``.
"""

import ast
import json
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import SESSION_HEADER
from src.api.routes import chat as api_chat
from src.api.routes import config as api_config
from src.api.routes import state as routes_state
from src.api.server import create_app
from src.core import agent_modes_defaults as modes_defaults
from src.core import batch as batch_core
from src.core import chat as chat_core
from src.core import workspace as workspace_seam
from tests.conftest import WorkspaceClient, endpoint_stub, workspace_params
from tests.test_workspace_seam import routes_tree_source

#: The checkout, for the one structural case below: it reads the API's sources as
#: text to check that both batch routes go through the seam's reader. Nothing
#: here touches this checkout's ``todos/`` — every folder under test is a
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


def make_lot(
    root: Path,
    names: list[str],
    dir: str = "todos",
    done: bool = True,
) -> Path:
    """Create ``dir`` under ``root`` holding ``names`` (headings included)."""
    folder = root / dir
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        path = folder / name
        if path.parent != folder:  # nested name → subfolder file
            path.parent.mkdir(parents=True, exist_ok=True)
        title = path.stem.replace("-", " ")
        path.write_text(f"# {title}\n\nBody of {name}.\n", encoding="utf-8")
    if done:
        (folder / "done").mkdir(exist_ok=True)
    return folder


@pytest.fixture
def batch_client(tmp_path: Path):
    """The app, naming ``tmp_path`` on every request it makes.

    Wrapped in :class:`~tests.conftest.WorkspaceClient` (clws-09): a suite whose
    client names its folder cannot send a workspace-scoped request that names
    none, so what these rows measure is the **field** and never the interim
    environment fallback. A row that wants a *second* folder passes its own
    ``workspace`` in ``params`` — the client keeps the caller's value — which is
    how the two-folder cases below are built.
    """
    with TestClient(create_app()) as client:
        yield WorkspaceClient(client, tmp_path)


def listing(
    client: TestClient,
    prefix: str,
    dir: str | None = None,
    *,
    about: Any = None,
):
    """One ``GET /api/batch/tasks``, about ``about`` when a row names another folder."""
    params: dict[str, Any] = {"prefix": prefix}
    if dir is not None:
        params["dir"] = dir
    if about is not None:
        params.update(workspace_params(about))
    return client.get("/api/batch/tasks", params=params)


class TestTaskNumbering:
    def test_parses_int_normalised_and_refuses_glued_digits(self):
        assert batch_core.parse_task_number("ed-01-workspace", "ed-") == 1
        assert batch_core.parse_task_number("ed-007", "ed-") == 7
        assert batch_core.parse_task_number("ed-00", "ed-") == 0
        assert batch_core.parse_task_number("ed-10", "ed-") == 10
        # No number, and a digit run that is not its own token.
        assert batch_core.parse_task_number("ed-foo", "ed-") is None
        assert batch_core.parse_task_number("ed-1x", "ed-") is None
        assert batch_core.parse_task_number("ed", "ed-") is None
        assert batch_core.skipped_reason("ed-foo", "ed-") == (
            "no task number after the prefix"
        )
        assert "not a separate token" in batch_core.skipped_reason("ed-1x", "ed-")

    def test_lot_block_frames_the_text_as_context(self):
        block = chat_core.batch_instructions_block("  build the editor  ")
        assert block.endswith("build the editor")
        assert "one task at a time" in block


class TestTaskListingEndpoint:
    def test_full_lot_counts_numbers_and_carries_the_big_picture(
        self, batch_client: TestClient, tmp_path: Path
    ):
        names = ["ed-00-big-picture.md"] + [
            f"ed-{n:02d}-task.md" for n in range(1, 9)
        ]
        make_lot(tmp_path, names)
        body = listing(batch_client, "ed-").json()

        assert body["dir"] == "todos"
        assert body["workspace"] == str(tmp_path.resolve())
        assert body["prefix"] == "ed-"
        assert body["taskCount"] == 8
        assert body["doneFolder"] is True
        assert body["truncated"] is False
        assert body["lotNote"] is None
        assert [task["number"] for task in body["tasks"]] == list(range(1, 9))
        assert body["tasks"][0]["name"] == "ed-01-task.md"
        assert body["tasks"][0]["size"] > 0
        assert body["tasks"][0]["heading"] == "ed 01 task"
        # The exact string the per-task message interpolates.
        assert all(
            task["taskLocation"] == f"todos/{task['name']}"
            for task in body["tasks"]
        )
        assert body["lot"]["name"] == "ed-00-big-picture.md"
        assert body["lot"]["path"] == "todos/ed-00-big-picture.md"
        assert "Body of ed-00-big-picture.md." in body["lot"]["text"]

    def test_gaps_leave_no_phantom_entries(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md", "ed-05-b.md"])
        body = listing(batch_client, "ed-").json()
        assert body["taskCount"] == 5
        assert [task["number"] for task in body["tasks"]] == [1, 5]
        assert body["skipped"] == []
        assert body["lot"] is None

    def test_numberless_matches_are_skipped_others_absent(
        self, batch_client, tmp_path
    ):
        make_lot(
            tmp_path,
            [
                "ed-1x-weird.md",
                "ed-notes.md",
                "opt-orphan.md",
                "ed-03-task.txt",
            ],
        )
        body = listing(batch_client, "ed-").json()
        assert body["taskCount"] == 0
        assert body["tasks"] == []
        reasons = {item["name"]: item["reason"] for item in body["skipped"]}
        assert reasons["ed-notes.md"] == "no task number after the prefix"
        assert "not a separate token" in reasons["ed-1x-weird.md"]
        # Outside the lot by definition: never mentioned at all.
        assert "opt-orphan.md" not in reasons
        assert "ed-03-task.txt" not in reasons

    def test_two_and_three_digit_numbers_sort_numerically(
        self, batch_client, tmp_path
    ):
        make_lot(
            tmp_path,
            ["ed-09-a.md", "ed-10-b.md", "ed-100-c.md", "ed-2-d.md"],
        )
        body = listing(batch_client, "ed-").json()
        assert [task["number"] for task in body["tasks"]] == [2, 9, 10, 100]
        assert body["taskCount"] == 100

    def test_task_cap_truncates_and_reports_the_overflow(
        self, batch_client, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(batch_core, "MAX_BATCH_TASKS", 3)
        make_lot(tmp_path, [f"ed-{n:02d}-t.md" for n in range(1, 9)])
        body = listing(batch_client, "ed-").json()
        assert body["truncated"] is True
        assert len(body["tasks"]) == 3
        assert [task["number"] for task in body["tasks"]] == [1, 2, 3]
        # taskCount stays max(number) of the *reported* tasks, and every lost
        # file is explained rather than silently dropped.
        assert body["taskCount"] == 3
        assert [item["name"] for item in body["skipped"]] == [
            f"ed-{n:02d}-t.md" for n in range(4, 9)
        ]
        assert "MAX_BATCH_TASKS" in body["skipped"][0]["reason"]

    def test_lot_text_over_the_cap_is_dropped_not_rejected(
        self, batch_client, tmp_path, monkeypatch
    ):
        monkeypatch.setattr(batch_core, "MAX_BATCH_LOT_BYTES", 64)
        folder = make_lot(tmp_path, ["ed-00-big-picture.md", "ed-01-a.md"])
        (folder / "ed-00-big-picture.md").write_text("x" * 200, encoding="utf-8")
        response = listing(batch_client, "ed-")
        assert response.status_code == 200
        body = response.json()
        assert body["lot"]["text"] is None
        assert body["lot"]["size"] == 200
        assert "too large to inject" in body["lotNote"]
        assert body["taskCount"] == 1

    def test_no_big_picture_file_means_lot_null(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-02-a.md", "ed-07-b.md"])
        body = listing(batch_client, "ed-").json()
        assert body["lot"] is None
        assert body["lotNote"] is None
        assert body["taskCount"] == 7

    def test_subfolders_are_never_listed(self, batch_client, tmp_path):
        make_lot(
            tmp_path,
            ["ed-04-live.md", "done/ed-04-live.md", "sub/ed-99-x.md"],
        )
        body = listing(batch_client, "ed-").json()
        assert [task["number"] for task in body["tasks"]] == [4]
        assert body["skipped"] == []
        assert body["taskCount"] == 4
        # The done/ folder is observed (the instruction's mv target) but its
        # contents stay invisible.
        assert body["doneFolder"] is True

    def test_missing_done_folder_is_reported(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"], done=False)
        body = listing(batch_client, "ed-").json()
        assert body["doneFolder"] is False

    def test_empty_lot_is_200_with_zero_tasks(self, batch_client, tmp_path):
        make_lot(tmp_path, ["nothing-here.md"])
        response = listing(batch_client, "ed-")
        assert response.status_code == 200
        body = response.json()
        assert body["taskCount"] == 0
        assert body["tasks"] == []
        assert body["skipped"] == []
        assert body["truncated"] is False


def prefixes(client: TestClient, dir: str | None = None, *, about: Any = None):
    """One ``GET /api/batch/prefixes``, about ``about`` when a row names another folder."""
    params: dict[str, Any] = {}
    if dir is not None:
        params["dir"] = dir
    if about is not None:
        params.update(workspace_params(about))
    return client.get("/api/batch/prefixes", params=params)


class TestPrefixListingEndpoint:
    """The dropdown's source: one entry per prefix that has a task."""

    def test_two_lots_are_two_entries_with_their_task_counts(
        self, batch_client, tmp_path
    ):
        make_lot(
            tmp_path,
            [
                "doc-00-big-picture.md",
                "doc-01-a.md",
                "doc-02-b.md",
                "oth-01-c.md",
            ],
        )
        response = prefixes(batch_client)
        assert response.status_code == 200
        body = response.json()
        assert body["dir"] == "todos"
        assert body["workspace"] == str(tmp_path.resolve())
        assert body["doneFolder"] is True
        assert body["prefixes"] == [
            {"prefix": "doc-", "tasks": 2, "hasLot": True},
            {"prefix": "oth-", "tasks": 1, "hasLot": False},
        ]

    def test_a_prefix_offered_here_lists_a_non_empty_lot(
        self, batch_client, tmp_path
    ):
        # The two endpoints must agree: an option that launches nothing would be
        # a dead entry in the dropdown.
        make_lot(tmp_path, ["doc-00-lot.md", "doc-01-a.md", "doc-02-b.md"])
        offered = prefixes(batch_client).json()["prefixes"]
        listed = listing(batch_client, "doc-").json()
        assert [item["tasks"] for item in offered] == [len(listed["tasks"])]
        assert listed["taskCount"] > 0

    def test_a_lot_only_file_offers_nothing(self, batch_client, tmp_path):
        # E13's shape: a 00 file alone is not a runnable lot, so the dialog must
        # not offer a prefix whose Launch would do nothing.
        make_lot(tmp_path, ["ed-00-big-picture.md"])
        assert prefixes(batch_client).json()["prefixes"] == []

    def test_numberless_and_unparsable_names_are_not_prefixes(
        self, batch_client, tmp_path
    ):
        make_lot(
            tmp_path,
            ["ed-foo.md", "ed-1x.md", "notes.md", "README.txt", "zz-01-a.md"],
        )
        body = prefixes(batch_client).json()
        # Only zz- is a task: `ed-foo`/`ed-1x` carry no usable number, `notes.md`
        # has no separator at all (so no prefix), `README.txt` is not markdown.
        # None of them is a lot file, so none of them is offered.
        assert [item["prefix"] for item in body["prefixes"]] == ["zz-"]

    def test_subfolders_are_not_descended_into(self, batch_client, tmp_path):
        # done/ is where finished tasks go: listing it would offer a lot that is
        # already over.
        folder = make_lot(tmp_path, ["ed-01-a.md"])
        (folder / "done" / "ed-02-b.md").write_text("# done\n", encoding="utf-8")
        body = prefixes(batch_client).json()
        assert body["prefixes"] == [{"prefix": "ed-", "tasks": 1, "hasLot": False}]

    @pytest.mark.requires_symlink(
        "a symlinked lot task is never offered as a runnable prefix: the "
        "prefix listing skips it the same way the task listing does"
    )
    def test_a_symlinked_task_does_not_offer_its_prefix(
        self, batch_client, tmp_path
    ):
        folder = make_lot(tmp_path, ["zz-00-real.md"])
        (folder / "zz-01-link.md").symlink_to(folder / "zz-00-real.md")
        # The real file is the 00 big picture, the only task is a symlink: nothing
        # runnable, so nothing offered (same refusal as the task listing).
        assert prefixes(batch_client).json()["prefixes"] == []

    def test_missing_dir_returns_404(self, batch_client, tmp_path):
        response = prefixes(batch_client, dir="nope")
        assert response.status_code == 404

    def test_dir_above_the_workspace_returns_422(self, batch_client, tmp_path):
        assert prefixes(batch_client, dir="../secrets").status_code == 422

    def test_dir_naming_a_file_returns_422(self, batch_client, tmp_path):
        (tmp_path / "afile").write_text("x", encoding="utf-8")
        assert prefixes(batch_client, dir="afile").status_code == 422

    def test_nested_lot_dir_is_listed(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"], dir="work/todos")
        body = prefixes(batch_client, dir="work/todos").json()
        assert body["dir"] == "work/todos"
        assert [item["prefix"] for item in body["prefixes"]] == ["ed-"]


class TestListingPathGuards:
    @pytest.mark.parametrize(
        "prefix",
        [
            "ed-;rm -rf",
            "*",
            "../",
            "ed/",
            "ed ",
            "",
            "é",
            ".hidden",
        ],
    )
    def test_illegal_prefix_returns_422(self, batch_client, tmp_path, prefix):
        make_lot(tmp_path, ["ed-01-a.md"])
        response = listing(batch_client, prefix)
        assert response.status_code == 422
        assert "^[A-Za-z0-9][A-Za-z0-9_-]*$" in response.json()["detail"]

    def test_legal_prefixes_are_accepted(self, batch_client, tmp_path):
        make_lot(tmp_path, ["bt_1-a.md", "x2.md"])
        assert listing(batch_client, "bt_").status_code == 200
        assert listing(batch_client, "x2").status_code == 200

    def test_dir_above_the_workspace_returns_422(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"])
        response = listing(batch_client, "ed-", dir="../.ssh")
        assert response.status_code == 422
        assert "must not contain '..'" in response.json()["detail"]

    def test_dir_on_the_connector_deny_list_returns_422(
        self, batch_client, tmp_path
    ):
        # The third lock is what a `..` check cannot do: a secret store *named*
        # inside the workspace stays unreachable, so batch mode never becomes a
        # GUI for reading a tree the connectors may not read either.
        make_lot(tmp_path, ["ed-01-a.md"])
        (tmp_path / ".ssh").mkdir()
        response = listing(batch_client, "ed-", dir=".ssh")
        assert response.status_code == 422
        assert "path policy" in response.json()["detail"]

    def test_dir_traversal_and_absolute_are_422(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"])
        for bad in ("..", "todos/../../etc", "/etc", "~/"):
            response = listing(batch_client, "ed-", dir=bad)
            assert response.status_code == 422, bad

    # win-04 §4 (A-D1's last row): the lot folder is normalised by the same
    # ``path_norm.canonical_rel`` as every other path in the app, so a Windows
    # user typing ``todos\drafts`` means the folder the Linux user names
    # ``todos/drafts`` -- and the ``taskLocation`` strings handed to the model
    # stay ``/``-joined either way.
    def test_a_backslash_shaped_dir_names_the_same_folder(
        self, batch_client, tmp_path
    ):
        make_lot(tmp_path, ["ed-01-a.md"], dir="todos/drafts")
        body = listing(batch_client, "ed-", dir="todos\\drafts").json()
        assert body["dir"] == "todos/drafts"
        assert body["tasks"][0]["taskLocation"] == "todos/drafts/ed-01-a.md"
        assert body["lot"] is None

    def test_a_backslash_shaped_traversal_is_refused_like_a_slashed_one(
        self, batch_client, tmp_path
    ):
        r"""The ``..`` lock reads the *normalised* text, so both spellings land.

        ``os.path.normpath`` left a backslash alone on either platform, so
        ``a\..\..\b`` was one odd *name* whose escape this check could not see
        (it would have answered 404, "create the folder").
        """
        make_lot(tmp_path, ["ed-01-a.md"])
        for bad in ("a\\..\\..\\b", "todos\\..\\..\\etc", "..\\"):
            response = listing(batch_client, "ed-", dir=bad)
            assert response.status_code == 422, bad
            assert "must not contain '..'" in response.json()["detail"], bad

    def test_a_traversal_that_cancels_inside_the_lot_stays_legal(
        self, batch_client, tmp_path
    ):
        """What the normalise-before-check ordering buys: only a *surviving*
        ``..`` is refused, the property ``editorfs.policy.normalise_rel`` holds."""
        make_lot(tmp_path, ["ed-01-a.md"], dir="plans/next")
        body = listing(batch_client, "ed-", dir="plans/../plans/next").json()
        assert body["dir"] == "plans/next"

    def test_missing_dir_returns_404(self, batch_client, tmp_path):
        response = listing(batch_client, "ed-", dir="nope")
        assert response.status_code == 404
        assert "does not exist" in response.json()["detail"]

    def test_dir_naming_a_file_returns_422(self, batch_client, tmp_path):
        (tmp_path / "todos").write_text("not a folder", encoding="utf-8")
        response = listing(batch_client, "ed-", dir="todos")
        assert response.status_code == 422
        assert "not a directory" in response.json()["detail"]

    def test_dir_default_is_todos(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"])
        body = listing(batch_client, "ed-", dir="").json()
        assert body["dir"] == "todos"
        assert len(body["tasks"]) == 1

    def test_dot_dir_is_refused(self, batch_client, tmp_path):
        # A named folder keeps every taskLocation a clean root-relative path.
        make_lot(tmp_path, ["ed-01-a.md"], dir="")
        response = listing(batch_client, "ed-", dir=".")
        assert response.status_code == 422

    def test_nested_lot_dir_is_listed(self, batch_client, tmp_path):
        make_lot(tmp_path, ["ed-01-a.md"], dir="plans/next")
        body = listing(batch_client, "ed-", dir="plans/next").json()
        assert body["dir"] == "plans/next"
        assert body["tasks"][0]["taskLocation"] == "plans/next/ed-01-a.md"

    @pytest.mark.requires_symlink(
        "a symlinked lot file must never be read: it is skipped and named in "
        "`skipped`, and no byte from outside the workspace reaches the listing"
    )
    def test_a_symlinked_task_file_is_skipped_not_read(
        self, batch_client, tmp_path
    ):
        outside = tmp_path.parent / f"{tmp_path.name}-elsewhere"
        outside.mkdir(exist_ok=True)
        secret = outside / "secret.md"
        secret.write_text("# the heading of a file outside the lot\n", encoding="utf-8")
        folder = make_lot(tmp_path, ["ed-01-a.md"])
        (folder / "ed-02-link.md").symlink_to(secret)
        body = listing(batch_client, "ed-").json()
        assert [task["number"] for task in body["tasks"]] == [1]
        assert "ed-02-link.md" in [item["name"] for item in body["skipped"]]
        assert "secret" not in json.dumps(body)

    @pytest.mark.requires_symlink(
        "a symlinked lot folder cannot escape the workspace: the listing "
        "refuses it instead of walking the target"
    )
    def test_a_symlinked_dir_cannot_escape_the_workspace(
        self, batch_client, tmp_path
    ):
        outside = tmp_path.parent / f"{tmp_path.name}-outside"
        outside.mkdir(exist_ok=True)
        (outside / "ed-01-secret.md").write_text("# no\n", encoding="utf-8")
        (tmp_path / "todos").symlink_to(outside, target_is_directory=True)
        response = listing(batch_client, "ed-")
        assert response.status_code == 422
        assert "outside the working location" in response.json()["detail"]

    @pytest.mark.requires_symlink(
        "the lot folder's containment is the one folded rule: a target spelled "
        "outside the workspace stays outside under either answer of the probe"
    )
    def test_a_lot_dir_outside_is_refused_under_both_answers_of_the_fold(
        self, batch_client, tmp_path, monkeypatch: pytest.MonkeyPatch
    ):
        r"""win-06 §4: this site asks the shared rule *with* the fold, and the
        fold does not loosen it.

        A folder whose resolved target is elsewhere cannot be folded into the
        workspace: the components differ by more than case, and a case difference
        is the only thing ``fold`` may bridge (A-D3). So the sentence and the 422
        are the same on both answers of the probe — the pair the fold is *not*
        allowed to change, pinned here because this is one of the five sites that
        now consult the shared helper.
        """
        from src.core.editorfs import fscase

        outside = tmp_path.parent / f"{tmp_path.name}-far"
        outside.mkdir(exist_ok=True)
        (outside / "ed-01-secret.md").write_text("# no\n", encoding="utf-8")
        (tmp_path / "todos").symlink_to(outside, target_is_directory=True)

        monkeypatch.setattr(fscase, "case_folded", lambda _root: False)
        exact = listing(batch_client, "ed-")
        assert exact.status_code == 422
        assert "outside the working location" in exact.json()["detail"]
        folded = listing(batch_client, "ed-")
        assert folded.status_code == 422
        assert "outside the working location" in folded.json()["detail"]

    def test_a_lot_folder_is_contained_by_the_shared_rule_not_a_built_prefix(
        self, batch_client, tmp_path
    ):
        """The site itself: an ordinary folder inside the workspace still lists.

        A cheap pin on the migration rather than a new behaviour: the containment
        check here is now the shared ``_is_within``, and a lot folder nested
        several deep stays exactly as contained as the old
        ``str(workspace) + os.sep`` prefix had it. The helper's own pairs — the
        sibling trap included — are pinned in ``tests/test_editorfs.py``.
        """
        make_lot(tmp_path, ["ed-01-a.md"], dir="plans/next/week")
        body = listing(batch_client, "ed-", dir="plans/next/week").json()
        assert body["dir"] == "plans/next/week"
        assert body["tasks"][0]["taskLocation"] == "plans/next/week/ed-01-a.md"


class TestTheLotIsTheFoldersOwn:
    """Spec §5.7 rule 32: two workspaces are two lots, proven side by side.

    The whole change is that the two routes ask the seam which folder the request
    names (clws-09). What that buys is what these rows measure: two ``tmp_path``
    folders holding **different** lots — different prefixes, different task
    counts — each answering about itself, in either order, with ``dir`` staying
    relative throughout (the folder travels in the field, never in ``dir``).
    """

    @pytest.fixture
    def two_lots(self, tmp_path: Path) -> tuple[Path, Path]:
        """Two folders whose lots differ in prefix *and* in size.

        A and B differ in both dimensions on purpose: one difference alone could
        pass on a shallow reading (the same prefix found in two folders, or the
        same count from two different prefixes), and the point of the pair is
        that **neither** answer comes from the other folder.
        """
        first = tmp_path / "project-a"
        second = tmp_path / "project-b"
        for root in (first, second):
            root.mkdir()
        make_lot(
            first,
            [
                "alpha-00-big-picture.md",
                "alpha-01-a.md",
                "alpha-02-b.md",
                "alpha-03-c.md",
            ],
        )
        make_lot(second, ["beta-00-big-picture.md", "beta-01-a.md"])
        return first, second

    def test_each_folder_lists_its_own_lot(
        self, batch_client: TestClient, two_lots: tuple[Path, Path]
    ):
        first, second = two_lots
        answers = {}
        for name, root, prefix in (
            ("a", first, "alpha-"),
            ("b", second, "beta-"),
            ("again-a", first, "alpha-"),
        ):
            response = listing(batch_client, prefix, about=root)
            assert response.status_code == 200, (name, response.text)
            answers[name] = response.json()

        assert answers["a"]["workspace"] == str(first)
        assert answers["a"]["prefix"] == "alpha-"
        assert answers["a"]["taskCount"] == 3
        assert [task["name"] for task in answers["a"]["tasks"]] == [
            "alpha-01-a.md", "alpha-02-b.md", "alpha-03-c.md",
        ]
        assert answers["b"]["workspace"] == str(second)
        assert answers["b"]["prefix"] == "beta-"
        assert answers["b"]["taskCount"] == 1
        assert [task["name"] for task in answers["b"]["tasks"]] == ["beta-01-a.md"]
        # The same folder answers the same way twice: no state is left over from
        # the other one (§5.3 rule 3).
        assert answers["again-a"] == answers["a"]

    def test_dir_stays_relative_in_both(
        self, batch_client: TestClient, two_lots: tuple[Path, Path]
    ):
        """The folder travels in the field, so ``dir`` is the same word for both.

        §D9's one-name-one-place rule: ``dir`` is a *folder inside* the workspace,
        and both workspaces here answer ``todos`` for it while their
        ``taskLocation``s are relative to their own root — which is what the
        model's connectors resolve against, so the task a lot sends opens A's file
        in A and B's in B.
        """
        first, second = two_lots
        body_a = listing(batch_client, "alpha-", about=first).json()
        body_b = listing(batch_client, "beta-", about=second).json()

        assert body_a["dir"] == body_b["dir"] == "todos"
        assert body_a["tasks"][0]["taskLocation"] == "todos/alpha-01-a.md"
        assert body_b["tasks"][0]["taskLocation"] == "todos/beta-01-a.md"
        assert body_a["workspace"] != body_b["workspace"]

    def test_each_folder_is_offered_its_own_prefixes(
        self, batch_client: TestClient, two_lots: tuple[Path, Path]
    ):
        """The dialog's dropdown, per folder: A's lots in A, B's in B."""
        first, second = two_lots
        body_a = prefixes(batch_client, about=first).json()
        body_b = prefixes(batch_client, about=second).json()

        assert [item["prefix"] for item in body_a["prefixes"]] == ["alpha-"]
        assert [item["prefix"] for item in body_b["prefixes"]] == ["beta-"]
        assert body_a["prefixes"][0]["tasks"] == 3
        assert body_b["prefixes"][0]["tasks"] == 1
        # Same relative ``dir``, two absolute workspaces.
        assert body_a["dir"] == body_b["dir"] == "todos"
        assert body_a["workspace"] == str(first)
        assert body_b["workspace"] == str(second)

    def test_a_prefix_from_the_other_folder_lists_nothing(
        self, batch_client: TestClient, two_lots: tuple[Path, Path]
    ):
        """Asking A for B's prefix is not an error — A simply holds no such lot."""
        first, second = two_lots
        body = listing(batch_client, "beta-", about=first).json()
        assert body["workspace"] == str(first)
        assert body["taskCount"] == 0
        assert body["tasks"] == []

    @pytest.mark.parametrize("route", ["tasks", "prefixes"])
    def test_a_refused_folder_is_the_seams_sentence_from_both_routes(
        self, batch_client: TestClient, tmp_path: Path, route: str
    ):
        """Spec §5.2 rules 10-12: one sentence, whatever is asked about the folder.

        The field is asked **first**, so a folder that was named and refused is a
        422 carrying the seam's own sentence rather than a listing of the interim
        default — from the listing and from the dropdown's read alike.
        """
        ghost = tmp_path / "gone-project"
        resolved, sentence = workspace_seam.resolve(str(ghost))
        assert resolved is None and sentence is not None
        params: dict[str, Any] = workspace_params(ghost)
        if route == "tasks":
            params["prefix"] = "ed-"
        response = batch_client.get(f"/api/batch/{route}", params=params)
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == sentence

    @pytest.mark.parametrize(
        ("bad", "sentence", "names_workspace"),
        [
            ("..", "must not contain '..'", False),
            ("../secrets", "must not contain '..'", False),
            ("/etc", "must be relative to the workspace", True),
            ("~/x", "must be relative to the workspace", True),
        ],
    )
    def test_the_lot_folder_still_cannot_escape_another_workspace(
        self,
        batch_client: TestClient,
        tmp_path: Path,
        bad: str,
        sentence: str,
        names_workspace: bool,
    ):
        """The three locks are measured against the request's folder, as before.

        ``batch_client``'s folder is a ``tmp_path`` one, i.e. **not** the
        installation, so this is the shape the rule has to hold in: an absolute
        ``dir`` or a surviving ``..`` is refused **with the sentence it always
        was** — moving the folder into the field changes which folder the lock is
        measured against, never the words a user reads.

        The two absolute forms quote the folder the lock was measured against, so
        a tab on A is never told about B (spec §5.2 rules 10-12); the ``..``
        refusal needs none, and the sentence it says is unchanged.
        """
        make_lot(tmp_path, ["ed-01-a.md"])
        response = listing(batch_client, "ed-", dir=bad)
        assert response.status_code == 422, bad
        detail = response.json()["detail"]
        assert sentence in detail, (bad, detail)
        if names_workspace:
            assert str(tmp_path) in detail, (bad, detail)

    def test_both_routes_ask_the_one_reader(self):
        """Structure, as code: neither route can fall back to another folder.

        A route that skipped :func:`require_workspace` would still answer — about
        whatever folder the process's interim default happens to be — and the
        cases above would only catch that for the folders they name. The listing
        and the dropdown are the whole backend surface batch mode has, so the
        pair is walked rather than sampled. Read as an AST, so a docstring naming
        the helper cannot satisfy it.
        """
        source = routes_tree_source()
        handlers = {
            registration["path"]: registration["handler"]
            for registration in route_registrations(source)
            if registration["verb"] == "get"
            and registration["path"] in ("/batch/tasks", "/batch/prefixes")
        }
        assert set(handlers) == {"/batch/tasks", "/batch/prefixes"}
        for path, handler in handlers.items():
            called = {
                node.func.id
                for node in ast.walk(handler)
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
            }
            assert "require_workspace" in called, path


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
    finished by its file leaving the lot folder — so the second launch is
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
    whatever its lot folder, and refuses nothing on any other workspace. Within
    one mode the slot still holds exactly one claim, and a second background
    launch gets the background mode's own refusal sentence.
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
        monkeypatch.setattr(batch_core, "MAX_BATCH_LOT_BYTES", 32)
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
