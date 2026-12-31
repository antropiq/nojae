"""The sign-in gate: the cookie, the login route, and the middleware.

Active only when the run was booted with ``--user`` **and** ``--password``
(:class:`src.config.BootFlags`); without them the middleware is not installed and
the app serves as it always did. The signing secret lives in memory for the
process's life, so a restart asks every browser to sign in once again.
"""

import hmac
import logging
import secrets
import time
from http.cookies import CookieError, SimpleCookie

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.types import ASGIApp, Receive, Scope, Send

from src.api.routes.seam import request_language
from src.core.messages import render

#: The cookie the signed-in browser carries, and its one spelling.
AUTH_COOKIE = "nojae_auth"

#: How long a signed-in browser is remembered: one month.
SESSION_TTL_SECONDS = 30 * 24 * 3600

#: Wrong passwords a browser may spend before it is locked out for
#: :data:`LOCKOUT_SECONDS`. The lockout is silent — the same refusal either way.
MAX_ATTEMPTS = 3
LOCKOUT_SECONDS = 15 * 60

#: The one sentence every failure answers with, rendered from the catalogue in
#: the request's own language: whether the name or the password was wrong is
#: information the caller gets none of.
_REFUSAL_KEY = "auth.invalid_credentials"


def _refusal(connection: Request | None) -> str:
    """The one refusal sentence, in the language the connection asked for."""
    return render(
        _REFUSAL_KEY, {}, request_language(connection) if connection else None
    )


_log = logging.getLogger("nojae")

# The secret and the failed-attempt budget are per boot, in memory only.
_secret: bytes = b""
_attempts: dict[str, list[float]] = {}
#: Wall clock when this process minted its secret. The cookie carries only
#: whole seconds, so the comparison against it is done in whole seconds too.
_boot_wall: float = 0.0

router = APIRouter()


class LoginIn(BaseModel):
    """What the sign-in screen posts."""

    user: str
    password: str


def gate_enabled() -> bool:
    """True when this run boots with a credential and must ask who calls."""
    from src.config import boot_flags

    flags = boot_flags()
    return flags.user is not None and flags.password is not None


def start_gate() -> None:
    """Mint this boot's secret. Called once per app creation."""
    global _secret, _boot_wall
    _secret = secrets.token_bytes(32)
    _boot_wall = time.time()


def _issue_cookie(response: Response, https: bool) -> None:
    """Set the signed cookie on ``response``: one month, httplax, secure on TLS."""
    issued_at = str(int(time.time()))
    signature = hmac.new(_secret, issued_at.encode(), "sha256").hexdigest()
    response.set_cookie(
        AUTH_COOKIE,
        f"{issued_at}.{signature}",
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=https,
    )


def _blocked(client: str) -> bool:
    """True while ``client`` sits in its silent lockout window."""
    now = time.time()
    hits = [stamp for stamp in _attempts.get(client, []) if now - stamp < LOCKOUT_SECONDS]
    if hits:
        _attempts[client] = hits
    return len(hits) >= MAX_ATTEMPTS


def _record_failure(client: str) -> None:
    _attempts.setdefault(client, []).append(time.time())


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response) -> dict[str, bool]:
    """Trade the boot's credential for the cookie, or refuse in one sentence.

    The lockout answers the same refusal as a wrong pair: how many attempts a
    browser has left is not information it gets.
    """
    from src.config import boot_flags

    client = request.client.host if request.client else "?"
    if _blocked(client):
        raise HTTPException(status_code=429, detail=_refusal(request))
    flags = boot_flags()
    if (
        flags.user is None
        or flags.password is None
        or not hmac.compare_digest(body.user.encode(), flags.user.encode())
        or not hmac.compare_digest(body.password.encode(), flags.password.encode())
    ):
        _record_failure(client)
        raise HTTPException(status_code=401, detail=_refusal(request))
    _attempts.pop(client, None)
    _issue_cookie(response, https=flags.https)
    return {"ok": True}


def _cookie_value(cookie_header: str, name: str) -> str | None:
    """One cookie's value from a standard ``Cookie`` header."""
    cookies = SimpleCookie()
    try:
        cookies.load(cookie_header)
    except CookieError:
        return None
    morsel = cookies.get(name)
    return morsel.value if morsel is not None else None


def cookie_signed_in(cookie_header: str) -> bool:
    """Does this ``Cookie`` header carry a cookie this boot signed within its month?"""
    token = _cookie_value(cookie_header, AUTH_COOKIE)
    if not token or not _secret:
        return False
    try:
        issued_at, signature = token.split(".", 1)
        age = time.time() - int(issued_at)
    except ValueError:
        return False
    expected = hmac.new(_secret, issued_at.encode(), "sha256").hexdigest()
    return 0 <= age <= SESSION_TTL_SECONDS and hmac.compare_digest(signature, expected)


class AuthMiddleware:
    """Refuse every unauthenticated request while the gate is on.

    Pure ASGI, so a WebSocket upgrade is gated too: the browser carries the
    cookie on the handshake, and a signed-out socket is refused before it opens.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if not _gated(scope, path) or self._open(path):
            await self.app(scope, receive, send)
            return
        await _refuse(scope, receive, send)

    def _open(self, path: str) -> bool:
        """The paths an unauthenticated caller may still reach.

        The login is the way through the gate and the health probe is what lets
        a signed-out tab ask whether the gate is on at all. Everything else under
        ``/api/`` is gated; the UI itself stays served, so the browser can load
        the shell and render its sign-in screen.
        """
        return path in ("/api/login", "/api/health") or not path.startswith("/api/")


def _gated(scope: Scope, path: str) -> bool:
    """True when this connection must prove itself: no valid cookie yet."""
    if not path.startswith("/api/"):
        return False
    for key, value in scope.get("headers", []):
        if key == b"cookie" and cookie_signed_in(value.decode("latin-1")):
            return False
    return True


def _cookie_token(scope: Scope) -> str | None:
    """The auth cookie's value from the connection's headers, if one is carried."""
    for key, value in scope.get("headers", []):
        if key == b"cookie":
            return _cookie_value(value.decode("latin-1"), AUTH_COOKIE)
    return None


def _refusal_facts(scope: Scope) -> str:
    """What the refusal can say about its trigger — presence only, never values."""
    token = _cookie_token(scope)
    if not token:
        return "cookie: absent; restart since issue: unknown"
    try:
        issued_at = int(token.split(".", 1)[0])
    except ValueError:
        return "cookie: carried; restart since issue: unknown, issue time unreadable"
    if issued_at + 1 <= _boot_wall:
        return "cookie: carried; restart since issue: yes, cookie predates this process"
    if issued_at > _boot_wall:
        return "cookie: carried; restart since issue: no, cookie postdates this boot"
    # The cookie names the very second this process booted: either story fits.
    return "cookie: carried; restart since issue: unknown, issued in the boot second"


def _log_refusal(scope: Scope) -> None:
    """Record what a refused request carried, so the trigger is observed, not inferred."""
    what = scope.get("path", "?")
    if scope["type"] == "websocket":
        what = f"websocket {what}"
    else:
        what = f"{scope.get('method', '?')} {what}"
    _log.info("refused %s: %s", what, _refusal_facts(scope))


async def _refuse(scope: Scope, receive: Receive, send: Send) -> None:
    """Answer the refusal in the connection's own kind."""
    _log_refusal(scope)
    if scope["type"] == "websocket":
        # A socket is refused before it opens: no upgrade, no session.
        await send({"type": "websocket.close", "code": 4401, "reason": "sign in first"})
        return
    response = JSONResponse(
        status_code=401, content={"detail": _refusal(Request(scope))}
    )
    await response(scope, receive, send)
