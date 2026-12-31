"""``GET /api/sent-messages``: the composer's buffer, read for one workspace.

The route is a read of the store and nothing else, so what these cases hold is
the folder the answer is about, the order the buffer is defined in, and the two
ways it answers empty — a workspace nothing was recorded into, and a run booted
with the feature off.

Hermeticity is the suite's: the store is the autouse fixture's temporary one and
every folder is a throw-away ``tmp_path``, so nothing here names a location.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src import config as config_module
from src.api.server import create_app
from src.core import appdb, lsphub
from src.core import workspace as workspace_seam
from src.core.messages import Refusal, render
from tests.conftest import WorkspaceClient, workspace_params

#: The window the cases record under: the buffer's own default, so a flush is
#: never trimmed and what the read answers is what was recorded.
CAP = config_module.DEFAULT_LAST_SENT_MESSAGE_BUFFER


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """The app, naming ``tmp_path`` on every request, with the hubs redirected.

    The redirect is what keeps the seam's deny-list out of the way: the workspace
    under test is a temporary folder, and a committed prefix list must not decide
    whether it is a workspace.
    """
    from src.core import mcphub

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
        yield WorkspaceClient(test_client, tmp_path)


def entries(client: TestClient, *, about: Any = None) -> Any:
    """One ``GET /api/sent-messages``, about ``about`` when a row names another folder."""
    params = workspace_params(about) if about is not None else None
    return client.get("/api/sent-messages", params=params)


def remember(folder: Path, *texts: str) -> None:
    """Record a flush into ``folder``'s buffer, through the store's write seam."""
    appdb.recall_record(folder, list(texts), CAP)


def recorded_rows(folder: Path) -> list[str]:
    """The texts the store holds for ``folder``, read past the accessors."""
    found = appdb._read(
        "SELECT text FROM sent_messages WHERE workspace_id ="
        " (SELECT id FROM workspaces WHERE path = ?) ORDER BY id",
        (workspace_seam.canonical(str(folder)),),
    )
    return [str(row[0]) for row in found]


class TestTheBufferRead:
    def test_a_workspace_with_recorded_entries_answers_them_oldest_first(
        self, client: TestClient, tmp_path: Path
    ):
        remember(tmp_path, "first", "second", "third")

        response = entries(client)

        assert response.status_code == 200, response.text
        assert response.json() == {"entries": ["first", "second", "third"]}

    def test_a_workspace_with_nothing_recorded_answers_an_empty_list(
        self, client: TestClient
    ):
        """No folder to be missing: "nothing sent here yet" is a 200 and []."""
        response = entries(client)

        assert response.status_code == 200, response.text
        assert response.json() == {"entries": []}

    def test_the_answer_carries_the_entries_and_nothing_else(
        self, client: TestClient, tmp_path: Path
    ):
        remember(tmp_path, "first")

        assert set(entries(client).json()) == {"entries"}

    def test_two_workspaces_answer_their_own_lists_and_never_each_others(
        self, client: TestClient, tmp_path: Path
    ):
        other = tmp_path / "project-b"
        other.mkdir()
        remember(tmp_path, "said here")
        remember(other, "said there")

        assert entries(client).json() == {"entries": ["said here"]}
        assert entries(client, about=other).json() == {"entries": ["said there"]}

    def test_two_spellings_of_one_folder_reach_one_buffer(
        self, client: TestClient, tmp_path: Path
    ):
        """S1: the answer is the folder's, and the folder is canonical."""
        remember(tmp_path, "said here")

        answer = entries(client, about=f"{tmp_path}/")

        assert answer.json() == {"entries": ["said here"]}

    def test_a_folder_that_is_not_a_workspace_draws_the_seams_422(
        self, client: TestClient, tmp_path: Path
    ):
        """The same sentence every other workspace-scoped read gives for it."""
        ghost = tmp_path / "gone-project"
        _resolved, sentence = workspace_seam.resolve(str(ghost))

        response = entries(client, about=ghost)

        assert response.status_code == 422
        assert response.json()["detail"] == sentence


class TestTheFeatureOff:
    def test_a_cap_of_zero_answers_empty_even_when_rows_exist(
        self, client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """B3: the off switch reaches the browser as an empty buffer."""
        remember(tmp_path, "first", "second")
        monkeypatch.setattr(
            config_module,
            "_boot_flags",
            config_module.BootFlags(last_sent_message_buffer=0),
        )

        response = entries(client)

        assert response.status_code == 200, response.text
        assert response.json() == {"entries": []}

    def test_a_cap_of_zero_leaves_the_rows_in_the_store(
        self, client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        remember(tmp_path, "first", "second")
        monkeypatch.setattr(
            config_module,
            "_boot_flags",
            config_module.BootFlags(last_sent_message_buffer=0),
        )

        entries(client)

        assert recorded_rows(tmp_path) == ["first", "second"]

    def test_the_cap_is_read_per_request(
        self, client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ):
        """B2: a run given a different window answers differently, no restart."""
        remember(tmp_path, "first", "second")

        assert entries(client).json() == {"entries": ["first", "second"]}

        monkeypatch.setattr(
            config_module,
            "_boot_flags",
            config_module.BootFlags(last_sent_message_buffer=0),
        )

        assert entries(client).json() == {"entries": []}


class TestAnUnusableStore:
    def test_a_store_that_cannot_be_read_is_a_refusal_naming_the_path(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        refusal = Refusal(
            "appdb.read_failed", {"path": "/nowhere", "error": "boom"}
        )

        def refuse(_folder: Any) -> list[str]:
            raise appdb.AppStoreError(refusal)

        monkeypatch.setattr(appdb, "recall_entries", refuse)

        response = entries(client)

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail == render("appdb.read_failed", refusal.params, None)
        assert "/nowhere" in detail
