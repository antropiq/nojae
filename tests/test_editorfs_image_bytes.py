"""``GET /api/fs/raw``: one workspace image's bytes, under the editor's gate.

The workspace is a throw-away ``tmp_path`` (the same construction as
``test_editorfs.py``), the image cap is exercised by patching
``editorfs.constants.MAX_IMAGE_BYTES``, and nothing here reads the repository's
own checkout. What these rows guard is the shape the byte route promised:
bytes out with an image content type for the servable formats, and the same
refusals as every other read elsewhere — 404 for a hidden or absent name, a
refusal for ``..``, 413 past the image cap.
"""

import base64
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.api.server import create_app
from src.core import editorfs
from src.core import workspace as workspace_seam
from src.core.editorfs import policy_file, policy_seed
from src.core.messages import render
from tests.conftest import WorkspaceClient

# 1x1 PNG — the route serves bytes, so the content is whatever the fixture
# planted; the bytes only have to be real bytes to compare.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4"
    "2mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
SVG_BYTES = b'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'

#: Extension -> content type the route must answer for, one row per family.
SERVED = [
    ("logo.png", "image/png"),
    ("photo.jpg", "image/jpeg"),
    ("photo.jpeg", "image/jpeg"),
    ("spin.gif", "image/gif"),
    ("pic.webp", "image/webp"),
    ("icon.ico", "image/x-icon"),
    ("shot.bmp", "image/bmp"),
    ("frame.avif", "image/avif"),
    ("diagram.svg", "image/svg+xml"),
]


def write_policy(root: Path, rules: list[dict[str, str]]) -> Path:
    """Leave ``root`` a policy file of exactly ``rules``, as a user would have."""
    folder = root / editorfs.constants.POLICY_DIRNAME
    folder.mkdir(exist_ok=True)
    path = folder / editorfs.constants.POLICY_FILENAME
    path.write_text(
        json.dumps(
            {"version": editorfs.constants.POLICY_VERSION, "policies": rules},
            indent=2,
        ),
        encoding="utf-8",
    )
    policy_file.invalidate_policy_cache()
    return path


@pytest.fixture
def workspace(tmp_path: Path) -> Iterator[Path]:
    """A small tree holding one image per format, seeded like any workspace."""
    imgs = tmp_path / "imgs"
    imgs.mkdir()
    for name, _ in SERVED:
        (imgs / name).write_bytes(PNG_BYTES)
    policy_seed.ensure_policy_file(str(tmp_path))
    policy_file.invalidate_policy_cache()
    with workspace_seam.scope(str(tmp_path)):
        yield tmp_path


@pytest.fixture
def client(workspace: Path):
    """The app, naming ``workspace`` on every request it makes."""
    with TestClient(create_app()) as test_client:
        yield WorkspaceClient(test_client, workspace)


def raw(client: Any, path: str) -> Any:
    return client.get("/api/fs/raw", params={"path": path})


class TestServedFormats:
    @pytest.mark.parametrize(("name", "content_type"), SERVED)
    def test_a_present_image_answers_its_bytes_with_the_right_type(
        self, client, name: str, content_type: str
    ):
        response = raw(client, f"imgs/{name}")
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith(content_type)
        assert response.content == PNG_BYTES

    def test_an_svg_is_served_as_an_image_not_as_document_html(self, client):
        (Path(client.root) / "diagram.svg").write_bytes(SVG_BYTES)
        response = raw(client, "diagram.svg")
        assert response.status_code == 200
        content_type = response.headers["content-type"]
        assert content_type.startswith("image/svg+xml")
        assert response.content == SVG_BYTES
        assert not content_type.startswith("text/html")

    @pytest.mark.parametrize("name", ["README.md", "notes.txt", "archive.zip"])
    def test_a_non_image_extension_is_refused(self, client, name: str):
        response = raw(client, name)
        assert response.status_code == 400
        content_type = response.headers.get("content-type", "")
        assert not content_type.startswith("image/")

    def test_a_name_without_an_extension_is_refused(self, client):
        (Path(client.root) / "plain").write_bytes(PNG_BYTES)
        assert raw(client, "plain").status_code == 400


class TestRefusals:
    def test_an_absent_path_answers_404(self, client):
        assert raw(client, "imgs/missing.png").status_code == 404

    def test_a_hidden_path_is_indistinguishable_from_absence(
        self, workspace: Path, client
    ):
        write_policy(workspace, [{"path": "imgs", "mode": "hidden"}])
        hidden = raw(client, "imgs/logo.png")
        assert hidden.status_code == 404
        # The same status and shape as a plain absence, or the refusal would
        # confirm the folder exists.
        missing = raw(client, "imgs/missing.png")
        assert hidden.status_code == missing.status_code
        assert set(hidden.json()) == set(missing.json())

    @pytest.mark.parametrize(
        "path", ["imgs/../imgs/logo.png", "../outside.png", "imgs/../../x.png"]
    )
    def test_a_path_containing_traversal_is_refused(self, client, path: str):
        # ``imgs/../imgs/logo.png`` cancels inside the workspace and stays
        # legal; only a ``..`` that would leave it is refused.
        expected = 200 if path == "imgs/../imgs/logo.png" else 422
        assert raw(client, path).status_code == expected

    def test_a_directory_named_with_an_image_extension_answers_400(self, client):
        (Path(client.root) / "folder.png").mkdir()
        assert raw(client, "folder.png").status_code == 400

    def test_a_file_over_the_image_cap_answers_413_and_serves_no_image(
        self, client, monkeypatch: pytest.MonkeyPatch
    ):
        monkeypatch.setattr(editorfs.constants, "MAX_IMAGE_BYTES", 16)
        response = raw(client, "imgs/logo.png")
        assert response.status_code == 413
        content_type = response.headers.get("content-type", "")
        assert not content_type.startswith("image/")
        assert str(editorfs.constants.MAX_IMAGE_BYTES) in response.json()["detail"]

    def test_the_image_cap_is_not_the_editors_text_cap(
        self, client, monkeypatch: pytest.MonkeyPatch
    ):
        """The text cap stays out of this route: it serves well past 1 MB."""
        monkeypatch.setattr(editorfs.constants, "MAX_EDITOR_BYTES", 16)
        payload = b"\x89PNG" + b"x" * 4096
        (Path(client.root) / "big.png").write_bytes(payload)
        response = raw(client, "big.png")
        assert response.status_code == 200
        assert response.content == payload


class TestSeamContract:
    def test_a_request_without_a_workspace_answers_the_seams_422(
        self, workspace: Path, tmp_path: Path
    ):
        """The other ``/api/fs`` reads refuse a folder it was not given; so does
        this one — the same sentence, the same 422, before any byte is read."""
        with TestClient(create_app()) as plain:
            ghost = tmp_path / "not-a-project"
            refused = plain.get(
                "/api/fs/raw",
                params={"workspace": str(ghost), "path": "imgs/logo.png"},
            )
            assert refused.status_code == 422
            other = plain.get(
                "/api/fs/file",
                params={"workspace": str(ghost), "path": "README.md"},
            )
            assert refused.json()["detail"] == other.json()["detail"]
            absent = plain.get("/api/fs/raw", params={"path": "imgs/logo.png"})
            assert absent.status_code == 422
            assert absent.json()["detail"] == render(workspace_seam.EMPTY_KEY, {}, None)
