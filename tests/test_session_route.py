"""The tab's session mint: `GET /api/session`, and the header's one spelling.

The endpoint is a **generator, not a registry**: it answers a fresh UUID4 and
records nothing, so a page that mints an id and never sends it leaves nothing
behind to reap. It is installation-scoped, which is why it takes no folder and
keeps answering for a tab whose remembered folder has gone.
"""

import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import config as api_config
from src.api.routes import session as api_session
from src.api.server import create_app
from src.core.messages import render
from src.core.models import EndpointsConfig
from tests.conftest import endpoint_stub, workspace_params


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """The app on the suite's own store, with the hubs redirected."""
    from src.core import lsphub, mcphub

    empty = tmp_path / "mcp-settings.json"
    empty.write_text("{}", encoding="utf-8")
    monkeypatch.setattr(mcphub.constants, "MCP_SETTINGS_PATH", empty)
    servers_dir = tmp_path / "lsp_connectors"
    servers_dir.mkdir()
    (servers_dir / "restricted-paths.txt").write_text("/etc\n", encoding="utf-8")
    monkeypatch.setattr(lsphub.constants, "LSP_CONNECTORS_DIR", servers_dir)
    monkeypatch.setattr(
        lsphub.constants, "LSP_SETTINGS_PATH", servers_dir / "lsp-settings.json"
    )
    monkeypatch.setattr(
        lsphub.constants,
        "LSP_RESTRICTED_PATHS",
        servers_dir / "restricted-paths.txt",
    )
    with TestClient(create_app()) as test_client:
        yield test_client


class TestTheMint:
    def test_it_answers_a_fresh_uuid_on_every_call(self, client: TestClient):
        first = client.get("/api/session")
        second = client.get("/api/session")
        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        a, b = first.json()["id"], second.json()["id"]
        assert uuid.UUID(a).version == 4
        assert uuid.UUID(b).version == 4
        # Two tabs are two sessions by construction, not by luck.
        assert a != b

    def test_the_answer_is_the_id_and_nothing_else(self, client: TestClient):
        body = client.get("/api/session").json()
        assert set(body) == {"id"}

    def test_it_needs_no_workspace_field(self, client: TestClient):
        assert client.get("/api/session").status_code == 200

    def test_it_answers_for_a_folder_that_does_not_exist(
        self, client: TestClient, tmp_path: Path
    ):
        """Installation-scoped: a tab whose remembered folder went can still mint."""
        response = client.get("/api/session", params={"workspace": str(tmp_path / "gone")})
        assert response.status_code == 200, response.text
        assert uuid.UUID(response.json()["id"]).version == 4

    def test_it_keeps_no_registry(self, client: TestClient):
        """Nothing a later request could observe: a generator, not a registry.

        Asked of the module's own namespace — a stored id would have to live in
        some container there — and then of the answers, which stay different
        however many were minted before.
        """
        stored = {
            name
            for name, value in vars(api_session).items()
            if not name.startswith("__") and isinstance(value, (dict, list, set))
        }
        assert stored == set()
        ids = {client.get("/api/session").json()["id"] for _ in range(3)}
        assert len(ids) == 3


class TestTheHeader:
    def test_the_name_is_spelled_once_and_exported(self):
        assert routes.SESSION_HEADER == "nojae-session-id"
        assert api_session.SESSION_HEADER == "nojae-session-id"

    def test_a_uuid_is_accepted(self):
        value = str(uuid.uuid4())
        assert routes.require_session_id(value) == value

    @pytest.mark.parametrize("raw", [None, "", "   ", "not-a-uuid", "tab-1"])
    def test_anything_but_a_uuid_is_refused_naming_the_header(self, raw):
        with pytest.raises(api_session.HTTPException) as raised:
            routes.require_session_id(raw)
        assert raised.value.status_code == 422
        assert routes.SESSION_HEADER in raised.value.detail


@pytest.fixture
def chat_client(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> TestClient:
    """A client whose chat turns reach a stubbed model, on ``tmp_path``."""
    monkeypatch.setattr(
        api_config,
        "load_endpoints_config",
        endpoint_stub(
            lambda agent: (
                EndpointsConfig(
                    serverUrl="http://localhost:8080/v1", endpoint="model-a"
                ),
                None,
            )
        ),
    )
    return client


class TestTheHeaderAtTheRoutes:
    """Both routes that address a reply require the header, and require a UUID."""

    @pytest.mark.parametrize("raw", ["not-a-uuid", "tab-1", "  ", None])
    def test_a_chat_post_is_refused_naming_the_header(
        self, chat_client: TestClient, tmp_path: Path, raw: str | None
    ):
        response = chat_client.post(
            "/api/chat",
            params=workspace_params(tmp_path),
            headers={} if raw is None else {routes.SESSION_HEADER: raw},
            json={"messages": [{"role": "user", "content": "hi"}], "agentMode": "chat"},
        )
        assert response.status_code == 422, response.text
        assert routes.SESSION_HEADER in str(response.json()["detail"])

    @pytest.mark.parametrize("raw", ["not-a-uuid", "tab-1", "  ", None])
    def test_a_pause_is_refused_naming_the_header(
        self, chat_client: TestClient, tmp_path: Path, raw: str | None
    ):
        response = chat_client.post(
            "/api/chat/pause",
            params=workspace_params(tmp_path),
            headers={} if raw is None else {routes.SESSION_HEADER: raw},
        )
        assert response.status_code == 422, response.text
        assert routes.SESSION_HEADER in str(response.json()["detail"])

    def test_absent_and_garbled_are_the_same_sentence(
        self, chat_client: TestClient, tmp_path: Path
    ):
        """One addressing rule: a client that forgot the header reads the same."""
        absent = chat_client.post(
            "/api/chat/pause", params=workspace_params(tmp_path)
        )
        garbled = chat_client.post(
            "/api/chat/pause",
            params=workspace_params(tmp_path),
            headers={routes.SESSION_HEADER: "tab-1"},
        )
        assert absent.json()["detail"] == garbled.json()["detail"]

    def test_the_header_refusal_follows_the_request_language(
        self, chat_client: TestClient, tmp_path: Path
    ):
        """Acceptance 1 and 2 on the session header: French in, French refusal;
        a language not shipped, the reference wording."""
        french = chat_client.post(
            "/api/chat/pause",
            params=workspace_params(tmp_path),
            headers={"Accept-Language": "fr"},
        )
        uncovered = chat_client.post(
            "/api/chat/pause",
            params=workspace_params(tmp_path),
            headers={"Accept-Language": "it"},
        )
        assert french.status_code == 422
        assert french.json()["detail"] == render(
            "session.id_required", {"header": routes.SESSION_HEADER}, "fr"
        )
        assert uncovered.json()["detail"] == render(
            "session.id_required", {"header": routes.SESSION_HEADER}, None
        )

    def test_a_pair_holding_no_reply_is_still_a_409(
        self, chat_client: TestClient, tmp_path: Path
    ):
        """A well-formed header changes nothing about a quiet pair."""
        response = chat_client.post(
            "/api/chat/pause",
            params=workspace_params(tmp_path),
            headers={routes.SESSION_HEADER: str(uuid.uuid4())},
        )
        assert response.status_code == 409, response.text
        assert str(tmp_path.resolve()) in str(response.json()["detail"])

    def test_a_wrong_folder_and_no_header_answers_the_seam(
        self, chat_client: TestClient, tmp_path: Path
    ):
        """The seam's sentence still comes before the header's."""
        response = chat_client.post(
            "/api/chat",
            params=workspace_params(tmp_path / "no-such-project"),
            json={"messages": [{"role": "user", "content": "hi"}], "agentMode": "chat"},
        )
        assert response.status_code == 422, response.text
        assert routes.SESSION_HEADER not in str(response.json()["detail"])
