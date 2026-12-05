"""The sign-in gate: the boot flags that arm it, the login, and the middleware.

Every case builds its own app: the gate is installed (or not) at ``create_app``
from the flags of the moment, so a case sets the flags first and asks after.
"""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from starlette.testclient import WebSocketDisconnect

from src import config as config_module
from src.api import auth
from src.api.server import create_app


@pytest.fixture
def gated() -> Iterator[TestClient]:
    """An app booted with a credential, its gate on."""
    config_module.set_boot_flags(
        config_module.BootFlags(user="admin", password="foo")
    )
    auth._attempts.clear()
    with TestClient(create_app()) as client:
        yield client
    config_module.set_boot_flags(config_module.BootFlags())


def sign_in(client: TestClient) -> None:
    """Trade the boot's credential for its cookie."""
    response = client.post("/api/login", json={"user": "admin", "password": "foo"})
    assert response.status_code == 200


class TestTheGateFollowsTheBootFlags:
    """The gate is on exactly when ``--user`` and ``--password`` were both given."""

    def test_without_a_credential_nothing_is_gated(self):
        client = TestClient(create_app())
        assert client.get("/api/config").status_code == 200
        assert client.get("/api/health").json()["requiresAuth"] is False

    def test_with_a_credential_an_api_call_is_refused(self, gated: TestClient):
        refusal = gated.get("/api/config")
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == "Invalid credentials"

    def test_the_health_probe_answers_whether_the_gate_is_on(self, gated: TestClient):
        payload = gated.get("/api/health").json()
        assert payload["requiresAuth"] is True
        # The credential itself never travels: only the fact that one was given.
        assert "foo" not in str(payload)

    def test_a_signed_caller_reads_the_probe_as_answered(self, gated: TestClient):
        """A refreshed tab carrying the cookie never sees the login screen."""
        sign_in(gated)
        payload = gated.get("/api/health").json()
        assert payload["requiresAuth"] is False
        assert "foo" not in str(payload)

    def test_the_ui_itself_is_still_served(self, gated: TestClient):
        """The shell loads and renders its sign-in screen from the refusal."""
        assert gated.get("/").status_code == 200


class TestTheLogin:
    """``POST /api/login``: the cookie for the credential, one sentence otherwise."""

    def test_the_right_pair_sets_a_month_long_cookie(self, gated: TestClient):
        response = gated.post("/api/login", json={"user": "admin", "password": "foo"})
        assert response.status_code == 200
        cookie = response.headers["set-cookie"].lower()
        assert auth.AUTH_COOKIE in cookie
        assert "httponly" in cookie
        assert "samesite=lax" in cookie
        assert f"max-age={auth.SESSION_TTL_SECONDS}" in cookie

    def test_a_wrong_pair_is_refused_in_one_sentence(self, gated: TestClient):
        refusal = gated.post("/api/login", json={"user": "admin", "password": "nope"})
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == "Invalid credentials"

    def test_the_right_name_with_a_wrong_password_leaks_nothing(self, gated: TestClient):
        """The refusal names neither half: which one was wrong is not answered."""
        refusal = gated.post("/api/login", json={"user": "nobody", "password": "foo"})
        assert refusal.json()["detail"] == "Invalid credentials"

    def test_three_failures_lock_the_client_out_silently(self, gated: TestClient):
        """The lockout answers the *same* sentence as a wrong pair."""
        for _ in range(auth.MAX_ATTEMPTS):
            gated.post("/api/login", json={"user": "admin", "password": "nope"})
        # Even the right pair now: how many attempts were left is not told.
        locked = gated.post("/api/login", json={"user": "admin", "password": "foo"})
        assert locked.status_code == 429
        assert locked.json()["detail"] == "Invalid credentials"


class TestTheCookieLetsACallerThrough:
    """What a signed cookie opens, and what a forged one cannot."""

    def test_the_cookie_opens_the_gated_api(self, gated: TestClient):
        sign_in(gated)
        assert gated.get("/api/config").status_code == 200

    def test_a_forged_cookie_is_refused(self, gated: TestClient):
        gated.cookies.set(auth.AUTH_COOKIE, "123.deadbeef", domain="testserver")
        assert gated.get("/api/config").status_code == 401

    def test_a_restart_asks_every_browser_to_sign_in_again(self):
        """The secret lives in memory for the process's life only."""
        config_module.set_boot_flags(
            config_module.BootFlags(user="admin", password="foo")
        )
        with TestClient(create_app()) as first:
            sign_in(first)
            token = first.cookies.get(auth.AUTH_COOKIE)
        with TestClient(create_app()) as second:
            second.cookies.set(auth.AUTH_COOKIE, token, domain="testserver")
            assert second.get("/api/config").status_code == 401
        config_module.set_boot_flags(config_module.BootFlags())


    def test_the_run_entry_point_serves_an_app_carrying_the_gate(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        """The 405 regression guard: what ``run`` serves must know ``/api/login``.

        The module-level app is built at import — before the command line is
        parsed — so ``run`` must build its own after parsing, or a gated run
        serves an app with no login route and the sign-in form answers 405.
        """
        from src.api import server as server_module

        served: list[object] = []
        monkeypatch.setattr(
            server_module.uvicorn, "run", lambda app, **kw: served.append(app)
        )
        server_module.run(["--user", "admin", "--password", "foo", "--port", "9137"])
        try:
            with TestClient(served[0]) as client:
                assert client.post(
                    "/api/login", json={"user": "admin", "password": "foo"}
                ).status_code == 200
        finally:
            config_module.set_boot_flags(config_module.BootFlags())


class TestTheWebSocketIsGatedToo:
    """The upgrade handshake carries the cookie; a signed-out one never opens."""

    def test_a_signed_out_upgrade_is_refused_before_it_opens(self, gated: TestClient):
        with pytest.raises(WebSocketDisconnect) as denial, gated.websocket_connect(
            "/api/terminal?workspace=/"
        ):
            pass
        assert denial.value.code == 4401
