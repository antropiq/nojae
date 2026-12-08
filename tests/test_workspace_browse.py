"""The folder picker's one server read (spec: browse-for-folder, §7).

One endpoint, ``GET /api/workspace/browse``, answering "which folders are in
this absolute folder". The contracts it holds: one level per call, folders
only, dot-folders pruned, the restricted-path rules enforced **at the browse
step** (a denied child is not offered, a denied folder is refused on entry),
refusals as the app's sentences, and the read writes nothing anywhere.

Every folder named here is a ``tmp_path`` one, and the deny-list is a file this
module writes and redirects the way ``tests/test_api.py`` does.
"""

import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.core import lsphub, workspace
from src.core.messages import render
from tests.conftest import neutralise_store, workspace_params


@pytest.fixture
def picker_client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[TestClient]:
    """The app with a hermetic deny-list and a scratch store, as the seam's client."""
    neutralise_store(monkeypatch, tmp_path)
    list_file = tmp_path / "restricted-paths.txt"
    list_file.write_text("/etc\n", encoding="utf-8")
    monkeypatch.setattr(lsphub.constants, "LSP_RESTRICTED_PATHS", list_file)
    with TestClient(create_app()) as test_client:
        yield test_client


def browse(client: TestClient, folder: Path | str, **params: Any) -> Any:
    """One browse request, with the folder under the picker's own parameter."""
    return client.get(
        "/api/workspace/browse", params={"folder": str(folder), **params}
    )


def listing_of(client: TestClient, folder: Path) -> dict[str, Any]:
    """The answer's payload, failing the test when the folder was refused."""
    response = browse(client, folder)
    assert response.status_code == 200, response.text
    return response.json()


def planted(tmp_path: Path) -> Path:
    """A scratch folder with two sub-folders and one file in it."""
    root = tmp_path / "planted"
    (root / "alpha").mkdir(parents=True)
    (root / "beta").mkdir()
    (root / "notes.txt").write_text("x\n", encoding="utf-8")
    return root


class TestTheOneLevel:
    """Spec §4.2, contract 7: one level per request, folders only."""

    def test_the_immediate_subfolders_are_answered(self, picker_client: TestClient,
                                                  tmp_path: Path):
        root = planted(tmp_path)
        payload = listing_of(picker_client, root)
        assert payload["folder"] == str(root)
        assert payload["empty"] is False
        assert [row["name"] for row in payload["folders"]] == ["alpha", "beta"]
        assert sorted(payload["folders"][0]) == ["children", "name", "path"]
        assert payload["folders"][0]["path"] == str(root / "alpha")

    def test_files_are_not_offered(self, picker_client: TestClient,
                                   tmp_path: Path):
        root = planted(tmp_path)
        payload = listing_of(picker_client, root)
        assert all(row["name"] != "notes.txt" for row in payload["folders"])

    def test_only_one_level_comes_back(self, picker_client: TestClient,
                                       tmp_path: Path):
        """A grandchild never appears in its grandparent's answer."""
        root = planted(tmp_path)
        (root / "alpha" / "deep").mkdir()
        payload = listing_of(picker_client, root)
        assert all(row["name"] != "deep" for row in payload["folders"])
        deeper = listing_of(picker_client, root / "alpha")
        assert [row["name"] for row in deeper["folders"]] == ["deep"]

    def test_children_says_whether_opening_shows_something(
        self, picker_client: TestClient, tmp_path: Path
    ):
        root = planted(tmp_path)
        payload = listing_of(picker_client, root)
        by_name = {row["name"]: row for row in payload["folders"]}
        assert by_name["alpha"]["children"] is False
        (root / "alpha" / "inside").mkdir()
        assert listing_of(picker_client, root)["folders"][0]["children"] is True

    def test_an_empty_folder_answers_says_so(self, picker_client: TestClient,
                                             tmp_path: Path):
        root = tmp_path / "hollow"
        root.mkdir()
        payload = listing_of(picker_client, root)
        assert payload["folders"] == []
        assert payload["empty"] is True

    def test_dot_folders_are_not_offered(self, picker_client: TestClient,
                                         tmp_path: Path):
        root = planted(tmp_path)
        (root / ".git").mkdir()
        payload = listing_of(picker_client, root)
        assert all(not row["name"].startswith(".") for row in payload["folders"])

    def test_parent_walks_up_and_ends_at_the_drive_top(
        self, picker_client: TestClient, tmp_path: Path
    ):
        """Contract 6's server half: the walk-up always settles at the top."""
        root = planted(tmp_path)
        payload = listing_of(picker_client, root)
        assert payload["parent"] == str(tmp_path)
        folder = payload["parent"]
        steps = 0
        while steps < 100:
            parent = listing_of(picker_client, folder)["parent"]
            if parent == folder:
                break  # the drive top: its parent is itself
            folder = parent
            steps += 1
        assert parent == folder
        assert listing_of(picker_client, folder)["folder"] == folder


class TestTheRestrictedRulesApplyWhileBrowsing:
    """Spec §7, contract 8: enforced at the browse step, not only at Apply."""

    @pytest.fixture
    def denied_tree(self, picker_client: TestClient,
                    monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
        """A scratch deny-list naming one folder under a browsed root."""
        denied = tmp_path / "vault"
        denied.mkdir()
        list_file = tmp_path / "restricted-paths.txt"
        list_file.write_text(f"{denied}\n", encoding="utf-8")
        monkeypatch.setattr(lsphub.constants, "LSP_RESTRICTED_PATHS", list_file)
        return tmp_path

    def test_a_denied_child_is_not_offered(self, picker_client: TestClient,
                                           denied_tree: Path):
        payload = listing_of(picker_client, denied_tree)
        assert all(row["name"] != "vault" for row in payload["folders"])

    def test_descending_into_a_denied_folder_is_refused(
        self, picker_client: TestClient, denied_tree: Path
    ):
        response = browse(picker_client, denied_tree / "vault")
        assert response.status_code == 422
        assert "deny-list" in response.json()["detail"]

    def test_a_denied_child_is_not_counted_as_having_children(
        self, picker_client: TestClient, denied_tree: Path,
        monkeypatch: pytest.MonkeyPatch
    ):
        """A folder whose only content is denied shows no expandable child."""
        outer = denied_tree / "outer"
        outer.mkdir()
        (outer / "secret").mkdir()
        list_file = denied_tree / "restricted-paths.txt"
        list_file.write_text(
            f"{denied_tree / 'vault'}\n{outer / 'secret'}\n", encoding="utf-8"
        )
        payload = listing_of(picker_client, denied_tree)
        by_name = {row["name"]: row for row in payload["folders"]}
        assert by_name["outer"]["children"] is False


class TestRefusalsAreTheAppsSentences:
    """The tree's sentences are the model: the name and the rule, nothing else."""

    def test_a_file_path_is_refused(self, picker_client: TestClient,
                                    tmp_path: Path):
        a_file = tmp_path / "not-a-folder.md"
        a_file.write_text("x\n", encoding="utf-8")
        response = browse(picker_client, a_file)
        assert response.status_code == 404
        detail = response.json()["detail"]
        assert "file, not a directory" in detail
        assert str(a_file) in detail

    def test_an_absent_path_is_refused(self, picker_client: TestClient,
                                       tmp_path: Path):
        ghost = tmp_path / "ghost"
        response = browse(picker_client, ghost)
        assert response.status_code == 404
        detail = response.json()["detail"]
        assert "does not exist" in detail
        assert str(ghost) in detail

    def test_a_relative_name_is_refused(self, picker_client: TestClient):
        response = browse(picker_client, "somewhere/relative")
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert "absolute" in detail
        assert "somewhere/relative" in detail

    def test_an_empty_name_is_refused(self, picker_client: TestClient):
        response = browse(picker_client, "")
        assert response.status_code == 422
        assert response.json()["detail"] == render(workspace.EMPTY_KEY, {}, None)


class TestTheReadWritesNothing:
    """Reporting is not seeding: a folder only looked at stays as it was."""

    def test_browsing_leaves_no_residue_behind(self, picker_client: TestClient,
                                               tmp_path: Path):
        root = planted(tmp_path)
        before = sorted(entry.name for entry in root.iterdir())
        listing_of(picker_client, root)
        assert sorted(entry.name for entry in root.iterdir()) == before
        assert not (root / ".nojae").exists()


class TestTheRouteIsInstallationScoped:
    """The picker outlives the tab's folder: a refused field never blocks it."""

    def test_it_answers_even_when_the_tabs_folder_is_garbage(
        self, picker_client: TestClient, tmp_path: Path
    ):
        root = planted(tmp_path)
        response = browse(picker_client, root, **workspace_params(tmp_path / "no-such"))
        assert response.status_code == 200, response.text
        assert [row["name"] for row in response.json()["folders"]] == ["alpha", "beta"]


class TestTheCreateFolderHalf:
    """The picker's Create gesture: one new sub-folder, never an overwrite."""

    def create(self, client: TestClient, folder: Path, name: str) -> Any:
        return client.post("/api/workspace/mkdir", json={"folder": str(folder), "name": name})

    def test_a_new_folder_lands_and_is_answered(self, picker_client: TestClient,
                                                tmp_path: Path):
        root = planted(tmp_path)
        response = self.create(picker_client, root, "gamma")
        assert response.status_code == 200, response.text
        assert response.json()["folder"] == str(root / "gamma")
        assert (root / "gamma").is_dir()
        # The new folder shows in the level's own listing afterwards.
        payload = listing_of(picker_client, root)
        assert [row["name"] for row in payload["folders"]] == ["alpha", "beta", "gamma"]

    def test_an_existing_folder_name_is_refused_and_nothing_moves(
        self, picker_client: TestClient, tmp_path: Path
    ):
        root = planted(tmp_path)
        response = self.create(picker_client, root, "alpha")
        assert response.status_code == 409
        assert "already exists" in response.json()["detail"]
        assert (root / "alpha").is_dir()

    def test_an_existing_file_name_is_refused(self, picker_client: TestClient,
                                              tmp_path: Path):
        root = planted(tmp_path)
        response = self.create(picker_client, root, "notes.txt")
        assert response.status_code == 409

    def test_a_name_carrying_a_separator_is_refused(self, picker_client: TestClient,
                                                    tmp_path: Path):
        root = planted(tmp_path)
        response = self.create(picker_client, root, "a/b")
        assert response.status_code == 422
        assert "single name" in response.json()["detail"]
        assert not (root / "a").exists()

    def test_a_hidden_name_is_refused(self, picker_client: TestClient,
                                      tmp_path: Path):
        root = planted(tmp_path)
        response = self.create(picker_client, root, ".cache")
        assert response.status_code == 422
        assert not (root / ".cache").exists()

    def test_an_absent_parent_is_refused(self, picker_client: TestClient,
                                         tmp_path: Path):
        ghost = tmp_path / "ghost"
        response = self.create(picker_client, ghost, "inside")
        assert response.status_code == 404

    def test_it_creates_even_when_the_tabs_folder_is_garbage(
        self, picker_client: TestClient, tmp_path: Path
    ):
        """The named folder is the one created in, whatever the field says."""
        root = planted(tmp_path)
        response = picker_client.post(
            "/api/workspace/mkdir",
            params=workspace_params(tmp_path / "no-such"),
            json={"folder": str(root), "name": "delta"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["folder"] == str(root / "delta")
        assert (root / "delta").is_dir()


class TestASymlinkedDirectoryMayBeWalked:
    """Spec §4.4: the picker, unlike the Editor tree, may leave the workspace."""

    @pytest.mark.requires_symlink("a symlinked folder must be listed where it lands")
    def test_a_symlinked_directory_is_listed_and_openable(
        self, picker_client: TestClient, tmp_path: Path
    ):
        real = tmp_path / "elsewhere"
        (real / "inner").mkdir(parents=True)
        root = tmp_path / "here"
        root.mkdir()
        os.symlink(real, root / "linked", target_is_directory=True)
        payload = listing_of(picker_client, root)
        assert [row["name"] for row in payload["folders"]] == ["linked"]
        walked = listing_of(picker_client, root / "linked")
        assert [row["name"] for row in walked["folders"]] == ["inner"]
