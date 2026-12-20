"""The catalogue mechanism itself, and the language of a request.

The contracts, each one a way the mechanism could rot:

* **rendering**: a code and its parameters assemble one sentence in the
  language asked for, with the English reference wording untouched;
* **the fallback is English, and only English**: a language not shipped and a
  key missing from the shipped one both answer the reference catalogue — never
  a half-translated sentence and never a raw key;
* **the language comes from the request**: the standard ``Accept-Language``
  header picks the base code among the shipped ones, anything else is English;
* **the picker's statuses did not move** when the refusals became codes: the
  same refused scenario answers the same status, in any language.

Every folder named here is a ``tmp_path`` one, and the deny-list is a file this
module writes and redirects the way ``tests/test_workspace_seam.py`` does.
"""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException, Request
from fastapi.testclient import TestClient

from src.api.routes import seam
from src.api.server import create_app
from src.core import lsphub, messages, workspace
from src.core.messages import Refusal, choose_language, render
from tests.conftest import neutralise_store, workspace_params


@pytest.fixture
def picker_client(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> Iterator[TestClient]:
    """The app with a hermetic deny-list and a scratch store."""
    neutralise_store(monkeypatch, tmp_path)
    list_file = tmp_path / "restricted-paths.txt"
    list_file.write_text("/etc\n", encoding="utf-8")
    monkeypatch.setattr(lsphub.constants, "LSP_RESTRICTED_PATHS", list_file)
    with TestClient(create_app()) as test_client:
        yield test_client


class TestRendering:
    """One code + parameters + a language → one sentence."""

    def test_the_english_reference_is_interpolated(self):
        assert render(
            "workspace.not_a_directory", {"path": "/srv/app"}, None
        ) == "Working location is not an existing directory: /srv/app"

    def test_a_shipped_language_renders_its_own_sentence(self):
        sentence = render("workspace.empty", {}, "fr")
        assert sentence == messages.CATALOGUES["fr"]["workspace.empty"]
        assert sentence != render("workspace.empty", {}, "en")

    def test_a_language_not_shipped_answers_english(self):
        # "it" is a language the interface may speak and the backend does not.
        assert render("workspace.empty", {}, "it") == render("workspace.empty", {}, "en")

    def test_a_key_missing_from_the_shipped_language_falls_back_to_english(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        # A half-translated catalogue must never reach the user: the one gap
        # answer is the reference wording.
        monkeypatch.setitem(messages.CATALOGUES["fr"], "workspace.empty", None)
        assert render("workspace.empty", {}, "fr") == render("workspace.empty", {}, "en")

    def test_a_shipped_language_holds_every_key_the_reference_holds(self):
        for code, catalogue in messages.CATALOGUES.items():
            assert set(catalogue) == set(messages.CATALOG_EN), code


class TestARelayedRefusalAlwaysRaises:
    """A route's ``refusal_from(exc.refusal, request)`` always raises, ``None`` too.

    Its callers read it as a terminal statement — ``# always raises`` — and fall
    through to a reply about a write that never happened if it ever returns. A
    store that refused with no code to carry is a contract break, so it is named
    in the catalogue rather than silenced.
    """

    def test_a_refusal_renders_a_422(self):
        request = _request_with_language("fr")
        with pytest.raises(HTTPException) as raised:
            seam.refusal_from(Refusal("workspace.empty", {}), request)
        assert raised.value.status_code == 422
        assert raised.value.detail == render("workspace.empty", {}, "fr")

    def test_a_refusal_with_no_code_is_named_not_silenced(self):
        request = _request_with_language(None)
        with pytest.raises(HTTPException) as raised:
            seam.refusal_from(None, request)
        assert raised.value.status_code == 422
        assert raised.value.detail == render(seam.UNNAMED_KEY, {}, None)


class TestTheStoreErrorCarriesOneRefusal:
    """``AppStoreError``'s payload is a refusal, so every reader agrees on it.

    The store's low-level failures (an unopenable file, a write that did not
    land) raise the same type the agents' rule refusals do, carrying a
    :class:`Refusal` as its only argument. ``str(exc)`` renders that refusal in
    the language in progress, so the boot's notice and the chat refusal are
    sentences; a route reads the code off ``exc.refusal``. A plain string is
    still accepted and rendered verbatim, so ``str(exc)`` is always a sentence.
    """

    def test_a_refusal_argument_is_the_payload_and_renders(self):
        from src.core import appdb

        refusal = Refusal("appdb.read_failed", {"path": "/x/nojae.db", "error": "boom"})
        exc = appdb.AppStoreError(refusal)
        assert exc.refusal is refusal
        assert str(exc) == render("appdb.read_failed", refusal.params, None)

    def test_a_refusal_renders_in_the_language_in_progress(self):
        from src.core import appdb, messages

        refusal = Refusal("appdb.read_failed", {"path": "/x/nojae.db", "error": "boom"})
        exc = appdb.AppStoreError(refusal)
        reset = messages.enter_language("fr")
        try:
            assert str(exc) == render("appdb.read_failed", refusal.params, "fr")
        finally:
            reset()
        assert str(exc) == render("appdb.read_failed", refusal.params, None)

    def test_a_plain_string_is_still_a_sentence(self):
        from src.core import appdb

        exc = appdb.AppStoreError("nojae's settings store at /nowhere cannot be read.")
        assert exc.refusal is None
        assert str(exc) == "nojae's settings store at /nowhere cannot be read."


class TestTheAgentsRouteTurnsAStoreFailureIntoA422:
    """The regression: a store write failure is a 422, never a 500.

    The agents routes read the refusal off ``exc.args[0]``. Before the store's
    low-level failures carried a refusal too, a write that did not land raised
    ``AppStoreError`` with a plain string, and that read crashed with an
    ``AttributeError`` — a 500 hiding the sentence. Now every store failure
    carries a refusal, so the route answers the sentence it names.
    """

    def test_a_write_failure_answers_422_naming_the_store(
        self, picker_client: TestClient, monkeypatch: pytest.MonkeyPatch
    ):
        from src.core import appdb

        refusal = Refusal(
            "appdb.write_failed", {"path": "/x/nojae.db", "error": "disk full"}
        )

        def refuse(*_args: Any, **_kwargs: Any) -> Any:
            raise appdb.AppStoreError(refusal)

        monkeypatch.setattr(appdb, "delete_agent", refuse)
        response = picker_client.post(
            "/api/agents/delete",
            json={"id": "ghost"},
            headers={"Accept-Language": "fr"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == render(
            "appdb.write_failed", refusal.params, "fr"
        )


def _request_with_language(language: str | None) -> Request:
    headers = {} if language is None else {"Accept-Language": language}
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/agents/save",
        "headers": [(key.lower().encode(), value.encode()) for key, value in headers.items()],
    }
    return Request(scope)


class TestTheLanguageOfAConnection:
    """The header names the language; nothing else does."""

    def test_a_shipped_base_code_is_chosen(self):
        assert choose_language("fr", messages.CATALOGUES) == "fr"
        assert choose_language("fr-FR,de;q=0.9,en;q=0.8", messages.CATALOGUES) == "fr"

    def test_anything_uncovered_is_none(self):
        assert choose_language("it", messages.CATALOGUES) is None
        assert choose_language("", messages.CATALOGUES) is None
        assert choose_language(None, messages.CATALOGUES) is None


class TestARequestIsAnsweredInTheLanguageItAskedFor:
    """Acceptance 1 and 2: French in, French refusal; anything else, English."""

    def test_a_french_interface_gets_a_french_workspace_refusal(
        self, picker_client: TestClient
    ):
        response = picker_client.get(
            "/api/workspace",
            params=workspace_params("rel/path"),
            headers={"Accept-Language": "fr"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == render(
            workspace.NOT_ABSOLUTE_KEY, {"path": "rel/path"}, "fr"
        )

    def test_an_uncovered_language_gets_the_english_refusal(
        self, picker_client: TestClient
    ):
        response = picker_client.get(
            "/api/workspace",
            params=workspace_params("rel/path"),
            headers={"Accept-Language": "it"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == render(
            workspace.NOT_ABSOLUTE_KEY, {"path": "rel/path"}, None
        )

    def test_a_language_switch_needs_no_restart(self, picker_client: TestClient):
        # The same folder, two requests, one header apart: the answer follows
        # each request, so a settings switch is live at once.
        sentences = {}
        for language in ("fr", "en"):
            response = picker_client.get(
                "/api/workspace",
                params=workspace_params(""),
                headers={"Accept-Language": language},
            )
            assert response.status_code == 422
            sentences[language] = response.json()["detail"]
        assert sentences["fr"] == render(workspace.EMPTY_KEY, {}, "fr")
        assert sentences["en"] == render(workspace.EMPTY_KEY, {}, "en")
        assert sentences["fr"] != sentences["en"]


class TestThePickersStatusesDidNotMove:
    """The status follows the code, so it never depends on the language."""

    @staticmethod
    def browse(client: TestClient, folder: Any, language: str | None) -> Any:
        headers = {"Accept-Language": language} if language else {}
        return client.get(
            "/api/workspace/browse",
            params={"folder": str(folder)},
            headers=headers,
        )

    def test_a_file_still_answers_404(self, picker_client: TestClient, tmp_path: Path):
        a_file = tmp_path / "not-a-folder.md"
        a_file.write_text("x\n", encoding="utf-8")
        for language in (None, "fr", "de", "it"):
            response = self.browse(picker_client, a_file, language)
            assert response.status_code == 404, language
            assert str(a_file) in response.json()["detail"]

    def test_an_absent_path_still_answers_404(self, picker_client: TestClient,
                                               tmp_path: Path):
        ghost = tmp_path / "ghost"
        for language in (None, "fr"):
            response = self.browse(picker_client, ghost, language)
            assert response.status_code == 404, language

    def test_a_relative_name_still_answers_422(self, picker_client: TestClient):
        for language in (None, "fr"):
            response = self.browse(picker_client, "somewhere/relative", language)
            assert response.status_code == 422, language
            assert "somewhere/relative" in response.json()["detail"]

    def test_an_occupied_name_still_answers_409(self, picker_client: TestClient,
                                                tmp_path: Path):
        root = tmp_path / "planted"
        (root / "alpha").mkdir(parents=True)
        for language in (None, "fr", "de"):
            response = picker_client.post(
                "/api/workspace/mkdir",
                json={"folder": str(root), "name": "alpha"},
                headers={"Accept-Language": language} if language else {},
            )
            assert response.status_code == 409, language

    def test_a_bad_name_still_answers_422(self, picker_client: TestClient,
                                          tmp_path: Path):
        root = tmp_path / "planted"
        root.mkdir()
        for language in (None, "fr"):
            response = picker_client.post(
                "/api/workspace/mkdir",
                json={"folder": str(root), "name": "a/b"},
                headers={"Accept-Language": language} if language else {},
            )
            assert response.status_code == 422, language

    def test_a_denied_folder_still_answers_422(self, picker_client: TestClient,
                                               tmp_path: Path,
                                               monkeypatch: pytest.MonkeyPatch):
        denied = tmp_path / "vault"
        denied.mkdir()
        list_file = tmp_path / "restricted-paths.txt"
        list_file.write_text(f"{denied}\n", encoding="utf-8")
        monkeypatch.setattr(lsphub.constants, "LSP_RESTRICTED_PATHS", list_file)
        response = picker_client.get(
            "/api/workspace/browse",
            params={"folder": str(denied)},
            headers={"Accept-Language": "fr"},
        )
        assert response.status_code == 422
        assert str(denied) in response.json()["detail"]


class TestTheAgentsAndHubsRefusalsFollowTheRequest:
    """Acceptance 1 and 2 on the two panels the lot migrated."""

    def test_a_french_interface_gets_a_french_agent_refusal(
        self, picker_client: TestClient
    ):
        response = picker_client.post(
            "/api/agents/save",
            json={"id": "ghost", "label": "Ghost"},
            headers={"Accept-Language": "fr"},
        )
        assert response.status_code == 404
        assert response.json()["detail"] == render(
            "agents.row_missing", {"id": "ghost", "what": "saved"}, "fr"
        )

    def test_an_uncovered_language_gets_the_english_agent_refusal(
        self, picker_client: TestClient
    ):
        response = picker_client.post(
            "/api/agents/save",
            json={"id": "ghost", "label": "Ghost"},
            headers={"Accept-Language": "it"},
        )
        assert response.status_code == 404
        assert response.json()["detail"] == render(
            "agents.row_missing", {"id": "ghost", "what": "saved"}, None
        )

    def test_the_same_wrong_id_is_the_same_sentence_in_both_languages(
        self, picker_client: TestClient
    ):
        """Acceptance 3: one code, one wording — per language, whichever route asked."""
        for path, what in (("/api/agents/save", "saved"), ("/api/agents/delete", "deleted")):
            for language in ("fr", "en"):
                response = picker_client.post(
                    path,
                    json={"id": "ghost"},
                    headers={"Accept-Language": language},
                )
                assert response.status_code == 404
                assert response.json()["detail"] == render(
                    "agents.row_missing",
                    {"id": "ghost", "what": what},
                    language,
                )

    def test_a_french_interface_gets_a_french_hub_refusal(
        self, picker_client: TestClient, tmp_path: Path
    ):
        project = tmp_path / "project"
        project.mkdir()
        response = picker_client.post(
            "/api/mcp",
            params=workspace_params(project),
            json={"enabled": ["no-such-connector"]},
            headers={"Accept-Language": "fr"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == render(
            "hubs.mcp.unknown_connector", {"names": "no-such-connector"}, "fr"
        )

    def test_an_uncovered_language_gets_the_english_hub_refusal(
        self, picker_client: TestClient, tmp_path: Path
    ):
        project = tmp_path / "project"
        project.mkdir()
        response = picker_client.post(
            "/api/mcp",
            params=workspace_params(project),
            json={"enabled": ["no-such-connector"]},
            headers={"Accept-Language": "it"},
        )
        assert response.status_code == 422
        assert response.json()["detail"] == render(
            "hubs.mcp.unknown_connector", {"names": "no-such-connector"}, None
        )