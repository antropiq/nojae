"""i18n-02 — the language preference: store round-trip and the route.

The install-scoped preference the Settings dialog writes and the frontend reads
at startup: ``"auto"`` or a base language code, defaulted to ``"auto"`` when the
user never chose. Four promises, one per area:

* **the default** — a fresh store answers ``"auto"``;
* **the round-trip** — a written code reads back, and a second write replaces
  the one row rather than adding to it;
* **the upgrade** — a store at level 1 (the four-table schema) gains the
  ``preferences`` table through the recorded step, keeping its rows;
* **the route** — GET answers the preference and the vocabulary, PUT writes it,
  and an unknown value is refused with a 422 naming the field.
"""

import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.core import appdb


@pytest.fixture
def store_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """An install root whose ``nojae.db`` does not exist yet."""
    root = tmp_path / "install"
    root.mkdir()
    monkeypatch.setattr(appdb, "PROJECT_ROOT", root)
    yield root
    appdb.close_thread_connection()


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[TestClient]:
    """The app, on the suite's temporary store (moved onto this test's own root)."""
    monkeypatch.setattr(appdb, "PROJECT_ROOT", store_root_for(tmp_path))
    appdb.close_thread_connection()
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client
    appdb.close_thread_connection()


def store_root_for(root: Path) -> Path:
    """A fresh install root under ``root``, for the client fixture above."""
    install = root / "client-install"
    install.mkdir(exist_ok=True)
    return install


# -- the store: default and round-trip -----------------------------------------

class TestTheRoundTrip:
    def test_a_fresh_store_answers_the_default(self, store_root: Path):
        appdb.prepare()

        assert appdb.load_language() == appdb.DEFAULT_LANGUAGE == "auto"

    def test_a_written_code_reads_back(self, store_root: Path):
        appdb.prepare()

        assert appdb.save_language("de") == "de"
        assert appdb.load_language() == "de"

    def test_a_second_write_replaces_the_one_row(self, store_root: Path):
        appdb.prepare()
        appdb.save_language("fr")

        appdb.save_language("auto")

        assert appdb.load_language() == "auto"

    def test_the_default_is_answered_when_the_row_is_gone(self, store_root: Path):
        """An upgraded store may hold no row yet; that is still "auto"."""
        appdb.prepare()
        appdb.save_language("de")
        target = store_root / "nojae.db"
        with sqlite3.connect(target) as conn:
            conn.execute("DELETE FROM preferences")

        assert appdb.load_language() == "auto"


# -- the schema upgrade ---------------------------------------------------------

class TestTheUpgradePath:
    def test_a_level_1_store_gains_the_table_through_the_recorded_step(
        self, store_root: Path
    ):
        """The real path an existing install takes, not a patched world."""
        target = store_root / "nojae.db"
        conn = sqlite3.connect(target)
        try:
            conn.execute("PRAGMA user_version = 1")
            conn.execute(
                "CREATE TABLE servers (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"
            )
            conn.execute("INSERT INTO servers (name) VALUES ('S')")
            conn.commit()
        finally:
            conn.close()

        result = appdb.prepare()

        assert result["upgraded_from"] == 1
        assert appdb.version_of() == appdb.SCHEMA_VERSION
        assert appdb.load_language() == "auto"
        with sqlite3.connect(target) as check:
            # The server row survived the migration beside the new table.
            assert check.execute("SELECT name FROM servers").fetchone() == ("S",)


# -- the route -------------------------------------------------------------------

class TestTheRoute:
    def test_the_read_answers_the_default_and_the_vocabulary(
        self, client: TestClient
    ):
        body = client.get("/api/preferences/language").json()

        assert body["language"] == "auto"
        assert body["options"] == list(appdb.LANGUAGES)

    def test_the_write_lands_and_reads_back(self, client: TestClient):
        response = client.put("/api/preferences/language", json={"language": "fr"})

        assert response.status_code == 200
        assert response.json()["language"] == "fr"
        assert client.get("/api/preferences/language").json()["language"] == "fr"

    @pytest.mark.parametrize("value", ("es", "fr-FR", "", "AUTO", 1, None))
    def test_an_unknown_value_is_refused_naming_the_field(
        self, client: TestClient, value: Any
    ):
        response = client.put("/api/preferences/language", json={"language": value})

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert any("language" in str(item.get("loc")) for item in detail), detail
        # The refusal changed nothing: the preference is still the default.
        assert client.get("/api/preferences/language").json()["language"] == "auto"

    def test_an_unusable_store_is_422_naming_the_path(self, client: TestClient):
        """i18nb-05: the route's last hard sentences ride the seam's refusal writer."""
        target = appdb.database_path()
        target.write_bytes(b"not a database at all")
        appdb.close_thread_connection()

        response = client.get("/api/preferences/language")

        assert response.status_code == 422
        assert str(target) in response.json()["detail"]