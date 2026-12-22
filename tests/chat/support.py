"""What the chat test modules share: the app's client, and its doubles.

Everything here is support rather than a case — a route client that names the
tab and the agent, a way to read an SSE body back, the doubles the loop's cases
stub, and the folders the skills and agent cases plant.
"""

import base64
import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api import routes
from src.api.routes import config as api_config
from src.api.server import create_app
from src.core import skills, workspace
from src.core.models import EndpointsConfig
from tests.conftest import WorkspaceClient, endpoint_stub


def config(endpoint: str | None = "model-a") -> EndpointsConfig:
    return EndpointsConfig(
        serverUrl="http://localhost:8080/v1",
        endpoint=endpoint,
    )


def model_per_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    """Give each built-in agent its own model, so two turns can be told apart."""
    monkeypatch.setattr(
        api_config,
        "load_endpoints_config",
        endpoint_stub(lambda agent: (config(f"model-{agent['id']}"), None)),
    )


#: The agent the fixture's client names on every chat turn. D5 made the field
#: mandatory — there is no server-side default agent any more — so a test about
#: anything *else* on this route has to supply one, exactly as the composer does.
#: The refusal for a missing or unknown id is pinned in ``tests/test_api.py``
#: (``TestChatAgentModeField``), which posts through the undecorated client
#: below.
DEFAULT_AGENT = "code"

class ChatClient:
    """A ``TestClient`` that names this tab on the two routes that address a reply.

    ``http`` is the undecorated client, for the tests that are about the request
    body itself. Everything else goes through this one, so a test of streaming,
    sanitizing or pausing does not have to restate a field the feature made
    mandatory in the same breath: the agent's id and the tab's session are added
    unless the call states its own.
    """

    def __init__(self, http: Any) -> None:
        self.http = http
        self.app = http.app
        self.root = getattr(http, "root", None)
        #: The tab's session: one page load, one id.
        self.session = str(uuid.uuid4())

    def post(self, url: str, *args: Any, **kwargs: Any):
        body = kwargs.get("json")
        if url == "/api/chat" and isinstance(body, dict) and "agentMode" not in body:
            kwargs["json"] = {**body, "agentMode": DEFAULT_AGENT}
        if url in ("/api/chat", "/api/chat/pause") and "headers" not in kwargs:
            kwargs["headers"] = {routes.SESSION_HEADER: self.session}
        return self.http.post(url, *args, **kwargs)

    def __getattr__(self, name: str) -> Any:
        return getattr(self.http, name)


def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """The app under test, answering turns from one configured endpoint.

    Not marked here: the route modules import this name for their own fixture,
    which is what carries the marker.
    """
    app = create_app()
    monkeypatch.setattr(
        api_config, "load_endpoints_config", endpoint_stub(lambda agent: (config(), None))
    )
    with TestClient(app) as test_client:
        # Every route is answered about the folder its request names (clws-02),
        # so the suite's client names the test's own ``tmp_path`` on every call.
        # That is also the folder the hub helpers below put their doubles on.
        yield ChatClient(WorkspaceClient(test_client, tmp_path))


def sse_events(body: str):
    """The ``(event, data)`` pairs of an SSE body, in the order they arrived."""
    parsed = []
    for frame in body.strip().split("\n\n"):
        name = None
        data = None
        for line in frame.split("\n"):
            if line.startswith("event: "):
                name = line[len("event: "):]
            elif line.startswith("data: "):
                data = json.loads(line[len("data: "):])
        if name is not None:
            parsed.append((name, data))
    return parsed


# Real 1x1 transparent PNG.
PNG_DATA_URL = (
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ"
    "AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def oversized_data_url() -> str:
    from src.api.routes import MAX_CHAT_IMAGE_BYTES

    payload = base64.b64encode(b"x" * (MAX_CHAT_IMAGE_BYTES + 1)).decode()
    return f"data:image/png;base64,{payload}"


# -- the skills fixtures (skl-04) -------------------------------------------------
#
# The catalogue cases below plant skills in **their own** throw-away folders and
# pin the user scope's home at another one. skl-06's autouse guard
# (``conftest._every_test_gets_its_own_home``) now pins it for every test; these
# cases keep their own pin because they plant a *user-level* skill and so name the
# folder they write into — an ordinary override of the guard, which is allowed.

def write_skill(root: Path, folder: str, *, description: str) -> Path:
    """A skill folder with a readable header under ``root``'s skills root."""
    skill = root.joinpath(*skills.SKILLS_ROOT_PARTS) / folder
    skill.mkdir(parents=True, exist_ok=True)
    (skill / skills.SKILLS_FILENAME).write_text(
        f"---\ndescription: {description}\n---\n\nthe body\n", encoding="utf-8"
    )
    return skill


@pytest.fixture
def pinned_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The user scope's home, pinned at a throw-away folder with no skills.

    A **sibling** of ``tmp_path``, the way the suite's own guards are, so a case
    asserting a folder it pointed at stayed empty is not disturbed by the home
    tree. ``skills.user_home()`` is the seam (task 01): the one place the user
    scope's folder is computed.
    """
    folder = tmp_path.parent / f"{tmp_path.name}-home"
    folder.mkdir(exist_ok=True)
    monkeypatch.setattr(
        skills, "user_home", lambda: workspace.canonical(str(folder))
    )
    return folder


def add_agent(client, agent_id: str, label: str, **fields: Any) -> dict[str, Any]:
    """Create one agent through the route the dialog uses, and answer its row.

    The model association comes from whatever the store already holds, so a test
    that says nothing about models gets the harness's one row — a turn needs an
    agent *and* a model (D5), and a created agent with neither would be a refusal
    this file is not about. A test that wants the refusal states it itself.
    """
    if "modelId" not in fields:
        fields["modelId"] = next(
            (
                agent["modelId"]
                for agent in client.get("/api/agents").json()["agents"]
                if agent["modelId"] is not None
            ),
            None,
        )
    response = client.post("/api/agents/add", json={
        "id": agent_id, "label": label, **fields,
    })
    assert response.status_code == 200, response.json()
    return {agent["id"]: agent for agent in response.json()["agents"]}[agent_id]


