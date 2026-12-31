"""The sign-in gate: the boot flags that arm it, the login, and the middleware.

Every case builds its own app: the gate is installed (or not) at ``create_app``
from the flags of the moment, so a case sets the flags first and asks after.
"""

import os
import time
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from starlette.testclient import WebSocketDisconnect

from src import config as config_module
from src.api import auth
from src.api.server import create_app
from src.core.messages import render

# The sign-in gate's refusal sentence, from the catalogue: one code, one wording.
INVALID = render("auth.invalid_credentials", {}, None)


def _client_from(address: str) -> TestClient:
    """A client whose requests the app sees as coming from ``address``."""
    return TestClient(create_app(), client=(address, 51234))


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
        assert refusal.json()["detail"] == INVALID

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

    def test_unicode_credentials_do_not_raise_during_login(self):
        config_module.set_boot_flags(
            config_module.BootFlags(user="admín", password="pässword")
        )
        auth._attempts.clear()
        try:
            with TestClient(create_app()) as client:
                accepted = client.post(
                    "/api/login", json={"user": "admín", "password": "pässword"}
                )
                assert accepted.status_code == 200
                refused = client.post(
                    "/api/login", json={"user": "admín", "password": "wrong"}
                )
                assert refused.status_code == 401
                assert refused.json()["detail"] == INVALID
        finally:
            config_module.set_boot_flags(config_module.BootFlags())
            auth._attempts.clear()

    def test_a_wrong_pair_is_refused_in_one_sentence(self, gated: TestClient):
        refusal = gated.post("/api/login", json={"user": "admin", "password": "nope"})
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == INVALID

    def test_the_right_name_with_a_wrong_password_leaks_nothing(self, gated: TestClient):
        """The refusal names neither half: which one was wrong is not answered."""
        refusal = gated.post("/api/login", json={"user": "nobody", "password": "foo"})
        assert refusal.json()["detail"] == INVALID

    def test_three_failures_lock_the_client_out_silently(self, gated: TestClient):
        """The lockout answers the *same* sentence as a wrong pair."""
        for _ in range(auth.MAX_ATTEMPTS):
            gated.post("/api/login", json={"user": "admin", "password": "nope"})
        # Even the right pair now: how many attempts were left is not told.
        locked = gated.post("/api/login", json={"user": "admin", "password": "foo"})
        assert locked.status_code == 429
        assert locked.json()["detail"] == INVALID

    def test_the_lockout_costs_the_locked_address_only(self, gated: TestClient):
        """The lockout is per remote address (decision D3): another address pays nothing."""
        for _ in range(auth.MAX_ATTEMPTS):
            gated.post("/api/login", json={"user": "admin", "password": "nope"})
        # The locked address, right pair included: refused, one sentence, no hint.
        locked = gated.post("/api/login", json={"user": "admin", "password": "foo"})
        assert locked.status_code == 429
        assert locked.json()["detail"] == INVALID
        # A different remote address: the very same right pair is answered normally.
        elsewhere = _client_from("192.0.2.44")
        from_elsewhere = elsewhere.post(
            "/api/login", json={"user": "admin", "password": "foo"}
        )
        assert from_elsewhere.status_code == 200
        assert elsewhere.cookies.get(auth.AUTH_COOKIE) is not None


class TestTheCookieLetsACallerThrough:
    """What a signed cookie opens, and what a forged one cannot."""

    def test_the_cookie_opens_the_gated_api(self, gated: TestClient):
        sign_in(gated)
        assert gated.get("/api/config").status_code == 200

    def test_other_cookies_do_not_hide_a_valid_auth_cookie(self, gated: TestClient):
        sign_in(gated)
        token = gated.cookies.get(auth.AUTH_COOKIE)
        assert token is not None
        gated.cookies.clear()

        for header in (
            f"theme=dark; {auth.AUTH_COOKIE}={token}",
            f"{auth.AUTH_COOKIE}={token}; theme=dark",
        ):
            assert gated.get("/api/config", headers={"Cookie": header}).status_code == 200

    def test_a_forged_cookie_is_refused(self, gated: TestClient):
        refusal = gated.get(
            "/api/config", headers={"Cookie": f"{auth.AUTH_COOKIE}=123.deadbeef"}
        )
        assert refusal.status_code == 401

    def test_a_restart_asks_every_browser_to_sign_in_again(
        self, caplog: pytest.LogCaptureFixture
    ):
        """Deliberate contract (decision D2), not a bug to fix.

        The secret lives in memory for the process's life only, so a restart
        invalidates every held cookie — the cost of never storing one.
        """
        config_module.set_boot_flags(
            config_module.BootFlags(user="admin", password="foo")
        )
        with TestClient(create_app()) as first:
            sign_in(first)
            token = first.cookies.get(auth.AUTH_COOKIE)
        # The refusal must be instrumented too: it is what proves the stale
        # cookie was *carried*, so the 401 cannot come from a cookie-less request.
        with caplog.at_level("INFO", logger="nojae"), TestClient(create_app()) as second:
            refusal = second.get(
                "/api/config", headers={"Cookie": f"{auth.AUTH_COOKIE}={token}"}
            )
            assert refusal.status_code == 401
            record = next(
                r for r in caplog.records if r.getMessage().startswith("refused")
            )
            assert "cookie: carried" in record.getMessage()
        config_module.set_boot_flags(config_module.BootFlags())


    def test_the_run_entry_point_serves_an_app_carrying_the_gate(
        self, monkeypatch: pytest.MonkeyPatch
    ):
        """The 405 regression guard: what ``run`` serves must know ``/api/login``.

        The module-level app is built at import — before the command line is
        parsed — so ``run`` must build its own after parsing, or a gated run
        serves an app with no login route and the sign-in form answers 405.
        """
        from src.api import restart as restart_module
        from src.api import server as server_module

        # A fake hand-off credential stands in for the real environment: the
        # test must not depend on (or leak into) the process's own environment.
        credentials = ("ali:ce", "s3:cret")
        monkeypatch.setenv(
            restart_module.RESTART_CREDENTIAL_ENV,
            restart_module.encode_credentials(*credentials),
        )

        served: list[object] = []
        monkeypatch.setattr(
            server_module.uvicorn, "run", lambda app, **kw: served.append(app)
        )
        server_module.run(
            ["--user", credentials[0], "--password", "placeholder", "--port", "9137"]
        )
        assert restart_module.RESTART_CREDENTIAL_ENV not in os.environ
        try:
            with TestClient(served[0]) as client:
                assert client.post(
                    "/api/login",
                    json={"user": credentials[0], "password": credentials[1]},
                ).status_code == 200
        finally:
            config_module.set_boot_flags(config_module.BootFlags())


class TestEveryGatedRouteIsRefused:
    """The gate stands on **every** gated route, in one sentence, without a leak."""

    # One representative of each gated family the app serves. A POST body is
    # planted where the route demands one: the refusal answers before the route
    # sees the body, so the planted values are placeholders, never a real pair.
    GATED_ROUTES: tuple[tuple[str, str, dict], ...] = (
        ("GET", "/api/config", {}),
        ("GET", "/api/agents", {}),
        ("GET", "/api/prompt-helpers", {}),
        ("GET", "/api/servers", {}),
        ("GET", "/api/models", {}),
        ("GET", "/api/mcp", {}),
        ("GET", "/api/lsp", {}),
        ("GET", "/api/wizard/catalogue", {}),
        ("GET", "/api/workspace", {"params": {"root": "/"}}),
        ("GET", "/api/workspace/browse", {"params": {"root": "/"}}),
        ("GET", "/api/fs/tree", {"params": {"root": "/"}}),
        ("GET", "/api/fs/file", {"params": {"root": "/", "path": "x"}}),
        ("GET", "/api/fs/status", {"params": {"root": "/"}}),
        ("GET", "/api/batch/tasks", {"params": {"root": "/", "documentation": 1}}),
        ("GET", "/api/batch/documentations", {"params": {"root": "/"}}),
        ("POST", "/api/batch/lot/claim", {"params": {"root": "/"}, "json": {}}),
        ("POST", "/api/batch/lot/release", {"params": {"root": "/"}, "json": {}}),
        ("GET", "/api/session", {}),
        # The long-running chat stream: refused before a byte of it is sent.
        ("POST", "/api/chat", {"params": {"root": "/"}, "json": {}}),
        ("POST", "/api/chat/pause", {"params": {"root": "/"}, "json": {}}),
    )

    @pytest.mark.parametrize("method,path,extra", GATED_ROUTES)
    def test_a_refused_caller_is_refused_on_every_gated_route(
        self, gated: TestClient, method: str, path: str, extra: dict
    ):
        refusal = gated.request(method, path, **extra)
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == INVALID
        # The credential travels in no part of the answer, body or headers.
        assert "foo" not in refusal.text
        assert "admin" not in refusal.text
        for value in refusal.headers.values():
            assert "foo" not in value

    def test_a_signed_out_socket_is_refused_before_it_opens(self, gated: TestClient):
        """The WebSocket handshake carries the cookie, and is refused with 4401."""
        with pytest.raises(WebSocketDisconnect) as denial, gated.websocket_connect(
            "/api/terminal?workspace=/"
        ):
            pass
        assert denial.value.code == 4401


class TestTheRefusalFollowsTheRequest:
    """i18nb-05: the gate's one sentence is catalogue wording, like every refusal."""

    def test_a_french_interface_gets_a_french_wrong_pair_refusal(self, gated: TestClient):
        refusal = gated.post(
            "/api/login",
            json={"user": "admin", "password": "nope"},
            headers={"Accept-Language": "fr"},
        )
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == render("auth.invalid_credentials", {}, "fr")

    def test_an_uncovered_language_gets_the_english_refusal(self, gated: TestClient):
        refusal = gated.post(
            "/api/login",
            json={"user": "admin", "password": "nope"},
            headers={"Accept-Language": "it"},
        )
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == INVALID

    def test_the_middleware_refusal_follows_the_request_too(self, gated: TestClient):
        """The gate's 401 — the same one sentence, in the refused request's language."""
        refusal = gated.get(
            "/api/config", headers={"Accept-Language": "de"}
        )
        assert refusal.status_code == 401
        assert refusal.json()["detail"] == render(
            "auth.invalid_credentials", {}, "de"
        )
        # A lockout answers the same sentence, in the same language.
        for _ in range(auth.MAX_ATTEMPTS):
            gated.post(
                "/api/login",
                json={"user": "admin", "password": "nope"},
                headers={"Accept-Language": "fr"},
            )
        locked = gated.post(
            "/api/login",
            json={"user": "admin", "password": "foo"},
            headers={"Accept-Language": "fr"},
        )
        assert locked.status_code == 429
        assert locked.json()["detail"] == render("auth.invalid_credentials", {}, "fr")


class TestSignOutLeavesNoServerState:
    """The gate is stateless: a refusal path stores nothing, so nothing to reap."""

    def test_the_refusal_path_stores_nothing(self, gated: TestClient):
        """There is no sign-out route to call; the contract is what refusals leave."""
        attempts_before = dict(auth._attempts)
        assert gated.get("/api/config").status_code == 401
        assert auth._attempts == attempts_before
        # The signed-in half is a cookie the browser holds, not a server row.
        sign_in(gated)
        assert gated.get("/api/config").status_code == 200
        # The only record of this client stays its attempt budget, which a
        # successful sign-in clears — never a session, never a token to expire.
        assert auth._attempts == {}


class TestRefusalInstrumentation:
    """Per refused request, two facts land in the log — and never the credential."""

    def test_a_refused_request_logs_cookie_absence(self, gated: TestClient, caplog):
        with caplog.at_level("INFO", logger="nojae"):
            assert gated.get("/api/config").status_code == 401
        record = next(r for r in caplog.records if r.getMessage().startswith("refused"))
        assert "cookie: absent" in record.getMessage()

    def test_a_cookie_from_an_earlier_process_is_named_as_such(self, caplog):
        """The second-boot cookie carries the first boot's stamp."""
        config_module.set_boot_flags(
            config_module.BootFlags(user="admin", password="foo")
        )
        # Stamp two seconds before this process booted: a restart story fits.
        old = f"{int(time.time()) - 2}.e62afa64"
        with caplog.at_level("INFO", logger="nojae"), TestClient(create_app()) as second:
            refusal = second.get(
                "/api/config", headers={"Cookie": f"{auth.AUTH_COOKIE}={old}"}
            )
            assert refusal.status_code == 401
        record = next(r for r in caplog.records if r.getMessage().startswith("refused"))
        assert "cookie: carried" in record.getMessage()
        assert "predates this process" in record.getMessage()
        config_module.set_boot_flags(config_module.BootFlags())

    def test_a_cookie_newer_than_the_boot_is_not_blamed_on_a_restart(
        self, gated: TestClient, caplog
    ):
        """A well-formed cookie the gate rejects for another reason says what it knows."""
        # A cookie stamped after this process booted: no restart story fits it.
        token = f"{int(time.time()) + 60}.deadbeef"
        with caplog.at_level("INFO", logger="nojae"):
            refusal = gated.get(
                "/api/config", headers={"Cookie": f"{auth.AUTH_COOKIE}={token}"}
            )
            assert refusal.status_code == 401
        record = next(r for r in caplog.records if r.getMessage().startswith("refused"))
        assert "cookie: carried" in record.getMessage()
        assert "postdates this boot" in record.getMessage()

    def test_an_unreadable_issue_time_leaves_the_restart_question_unknown(
        self, gated: TestClient, caplog
    ):
        with caplog.at_level("INFO", logger="nojae"):
            refusal = gated.get(
                "/api/config", headers={"Cookie": f"{auth.AUTH_COOKIE}=not-a-stamp"}
            )
            assert refusal.status_code == 401
        record = next(r for r in caplog.records if r.getMessage().startswith("refused"))
        assert "cookie: carried" in record.getMessage()
        assert "issue time unreadable" in record.getMessage()

    def test_the_log_never_carries_the_credential(self, gated: TestClient, caplog):
        with caplog.at_level("INFO", logger="nojae"):
            refusal = gated.get(
                "/api/config",
                headers={"Cookie": f"{auth.AUTH_COOKIE}=9999999999.deadbeef"},
            )
            assert refusal.status_code == 401
        logged = "\n".join(r.getMessage() for r in caplog.records)
        assert "foo" not in logged
        assert "deadbeef" not in logged
        assert "9999999999" not in logged
