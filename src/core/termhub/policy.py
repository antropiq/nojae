"""The one check a terminal upgrade has to pass: Origin.

The pane is a *human* surface, but a WebSocket to a loopback port is reachable
by anything on the machine — a page in another tab, another local process. The
app has no CORS layer and no CSRF-style token, so this check is the one cheap
defence against a random web page handing itself a shell.

The rule is "the page must be local", not "the page must match the ``Host``
header", for two reasons:

* the dev proxy: the page is on Vite's origin, ``changeOrigin`` rewrites ``Host``
  to the API's but never the ``Origin``, so an origin==host comparison would
  refuse the very connection the dev workflow needs;
* DNS rebinding: under ``evil.com → 127.0.0.1`` a *host-match* check agrees,
  while a local-host check still refuses.

The rule widens by one case: a run booted with ``--https`` also accepts the
origin of the address it is itself served on (``--host``, any port), because
that page is one the operator deliberately put there. The comparison stays
against the run's own address, never a request header, so DNS rebinding keeps
being refused, and a plain-HTTP run gains nothing.

A page served from a routable host is refused by name. Anything that is not a
browser sends no ``Origin`` at all — a deliberately launched local client — and
is let through, which is the honest line: no Origin rule can discriminate
against another process on the same machine anyway.

Deliberately *not* here: a path from the client. The shell's ``cwd`` is the
workspace in scope when the session was born, entered from the socket's own
``workspace`` query field and resolved by the one validator in
:mod:`src.core.workspace`, so the folder comes from the client as a named
**workspace** once, never as a path in the frame stream. ``cd`` inside the shell
is the user's business; the routes that *do* take a path are gated by
``editorfs.policy`` instead.
"""

import ipaddress
from urllib.parse import urlsplit

from src import config

# Header values are ``bytes`` in the ASGI scope.
ScopeHeaders = dict[bytes, bytes]


def _host_is_local(hostname: str) -> bool:
    """``localhost``, its subdomains (RFC 6761), or a loopback address."""
    host = hostname.strip("[]").lower().rstrip(".")
    if host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _is_served_origin(hostname: str) -> bool:
    """True when this run was booted with ``--https`` and ``hostname`` is the
    address the app is itself served on (``--host``), whatever the port.

    The flags are read at call time: the grant belongs to the run, is never
    configurable per origin, and a plain-HTTP run keeps a loopback-only rule.
    """
    flags = config.boot_flags()
    if not flags.https:
        return False
    return hostname.strip("[]").lower().rstrip(".") == (
        flags.host.strip("[]").lower().rstrip(".")
    )


def origin_allowed(headers: ScopeHeaders) -> tuple[bool, str | None]:
    """True when the upgrade's ``Origin`` is a local page, this run's own served
    origin under ``--https``, or absent.

    Returns ``(allowed, reason)``; the reason names the offending origin so the
    log says why a connection died.
    """
    raw = headers.get(b"origin")
    if raw is None:
        return (True, None)
    origin = raw.decode("latin-1").strip()
    if not origin:
        return (True, None)
    try:
        hostname = urlsplit(origin).hostname or ""
    except ValueError:
        hostname = ""
    if _host_is_local(hostname):
        return (True, None)
    # One widening: under ``--https`` the run's own served address is a page
    # the operator put there, so a tab on it may reach the pane. Any other
    # origin, including another address on the same network, is refused.
    if _is_served_origin(hostname):
        return (True, None)
    return (False, origin)
