"""FastAPI application entry point."""

import ipaddress
import logging
import os
import sys
import tomllib
from collections.abc import Sequence
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles

from src.api import auth
from src.api import boot as boot_certificate
from src.api import restart as restart_module
from src.api import routes as api_routes
from src.api.routes import build_router
from src.api.routes.seam import request_language
from src.config import (
    PROJECT_ROOT,
    BootFlags,
    apply_llm_debug,
    boot_flags,
    parse_boot_args,
    set_boot_flags,
)
from src.core import appdb, shellpath
from src.core import tls as certificate
from src.core import workspace as workspace_seam
from src.core.hubpool import HubPool
from src.core.messages import render
from src.core.termhub import TerminalHub

WEB_DIST = PROJECT_ROOT / "web" / "dist"

#: The refusal of the run's own restart verb, rendered in the request's language.
_RESTART_REFUSAL = "restart.not_console_boot"


def app_version() -> str:
    """The version pyproject.toml declares — the single source, read at boot."""
    try:
        with (PROJECT_ROOT / "pyproject.toml").open("rb") as handle:
            return str(tomllib.load(handle)["project"]["version"])
    except (OSError, KeyError, tomllib.TOMLDecodeError):
        # A checkout without a readable pyproject still boots; the version is
        # only documentation, never a gate.
        return "unknown"


_log = logging.getLogger("nojae")


def _boot_app_store() -> dict[str, Any]:
    """Bring the app's own settings store up; never raise.

    :func:`src.core.appdb.boot` already answers a state dict instead of raising,
    so this wrapper only guards the *unexpected*: a database this app could not
    open, write or understand must not take the boot down with it. The app
    starts, the failure is recorded in :func:`src.core.appdb.store_state` (the
    one place the store's state is answered from) and named in the log — a named
    state, never a silent empty store.

    It runs **before** the workspace seeds because it is install-scoped: nothing
    in it depends on, or is invalidated by, the working location.
    """
    try:
        result = appdb.boot()
    except Exception as exc:  # noqa: BLE001 — boot must survive anything here
        _log.warning("could not bring up the settings store: %s", exc)
        return {"state": "unusable", "path": None, "sentence": str(exc)}
    if result["state"] == "unusable":
        _log.warning("the settings store is unusable: %s", result["sentence"])
    else:
        _log.info(
            "settings store at %s (schema level %s%s): %d built-in agent(s) "
            "inserted, %d re-asserted, %d prompt-helper row(s) seeded",
            result["path"],
            result["version"],
            "" if result["upgradedFrom"] is None
            else f", upgraded from {result['upgradedFrom']}",
            result["agents"]["inserted"],
            result["agents"]["reasserted"],
            result["promptHelpers"],
        )
    return result


def create_app() -> FastAPI:
    """Build the FastAPI app: API routes first, static SPA fallback after."""
    # What this app runs on comes from the command line that booted it
    # (:func:`src.config.parse_boot_args`, recorded by :func:`run`) or from the
    # module's defaults. A process that never went through ``run`` — this
    # module's import in a test, a ``uvicorn src.api.server:app`` dev server —
    # therefore builds the same app on the documented defaults, so there is no
    # file to read here.
    #
    # The debug switch is applied here because its whole effect is process-wide
    # logger state, and an app that is *created* is the moment that state should
    # match what the run decided. Keeping it out of the module's import side
    # effects means tests build an app without touching the process's loggers
    # unless they ask for it; ``run`` re-applies it after parsing.
    apply_llm_debug()
    # The folder the boot lands on is the **installation**, the workspace a new
    # tab starts on. It is admitted to the pool like any other: seeded first
    # (its reserved files must exist before the first scan of the declaration
    # files, which is what ``${NOJAE_PATH_LOCATION}`` in both of them points at),
    # then given its own two managers in the lifespan below. Nothing
    # process-wide decides it — the pool's admission is the one seeding moment.
    boot_root = workspace_seam.installation()
    # One pool for the whole app, built here rather than in the lifespan because
    # the boot seeding below belongs to this moment and is the pool's own
    # function: **boot calls the pool, not a copy of the pool**. Every folder
    # another tab names is admitted by ``acquire`` on its own request.
    pool = HubPool()
    pool.boot_root = boot_root
    # The boot's reserved-folder work — policy file, the LSP *template* (the
    # declaration itself is hand-written and is never seeded), and the trash
    # sweep: each is a note in the log, never a boot failure. An unseeded
    # workspace simply has no level-B rules and no example language server yet.
    # The MCP declaration is **not** seeded: the app's own connectors come from
    # code, and that file appears on the first write that has something to
    # record.
    #
    # The agent modes are **not** seeded here: the personas are rows of the
    # install's ``nojae.db``, which :func:`_boot_app_store` brings up in the
    # lifespan below. Nothing about an agent depends on the working location.
    #
    # Seeding is idempotent (every create is exclusive), so the lifespan's
    # admission of the same folder costs nothing the second time.
    pool.seed_reserved_folder(boot_root)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # The app's own settings store comes up first. It is install-scoped, so
        # it has no ordering relationship with the workspace seeds above —
        # nothing in them reads it and nothing in it reads the working location.
        #
        # In the lifespan rather than beside those seeds, because ``create_app()``
        # runs at *import* time here (the module-level ``app`` below), and a store
        # created at import happens before any test fixture can move the install
        # root — the suite would create the developer's real ``nojae.db``. The
        # lifespan is the one moment guaranteed to run exactly once per started
        # app, which is also what a test that owns its own store can drive.
        #
        # The answer is not kept on ``app.state``: ``appdb.store_state()`` is the
        # one place the store's state is recorded, so the app bar and the chat
        # refusal cannot disagree with the boot.
        # The store is the install's, but in test mode its connection fixture is
        # a file at the **installation** folder's reserved subfolder — the one
        # workspace the boot is about. Entering that folder's scope is what lets
        # the store's own workspace-scoped fixture lookup answer where the suite
        # committed it, without giving any route a default folder.
        with workspace_seam.scope(boot_root):
            _boot_app_store()
        # The pool is the app's long-lived singleton: it holds **one set of
        # tools per workspace**, and the object itself never changes, so a worker
        # thread that resolved a manager mid-turn keeps a live reference across
        # the request (and across a hub restart, which rebuilds a manager's
        # internals in place).
        #
        # The boot workspace is admitted here — the same ``acquire`` any other
        # folder goes through. The two env switches are honoured **per
        # workspace** by the pool's own declaration readers: a hermetic test
        # reaches no hub, on any folder. Entries with ``enable: false`` stay
        # stopped until toggled on, and servers declared ``"lazy": true`` spawn
        # on their first tool call.
        admitted = await pool.acquire(boot_root)
        if admitted.refusal is not None:
            # Unreachable in practice (the boot folder was just admitted by this
            # same process), but the answer is a note, never a boot failure: the
            # app starts, and the first request about that folder says so.
            _log.warning("could not admit the boot workspace: %s", admitted.refusal)
        # The veto: the pool never lets go of a workspace this process is busy
        # with. The answer belongs to the API — it is the one that knows which
        # workspaces have a reply in flight — and is handed over as a plain
        # ``root -> bool`` callable, so nothing under ``core`` reaches up here.
        pool.set_busy_predicate(api_routes.workspace_is_busy)
        # One reaper for every workspace, on the app's own loop: the idle rule
        # needs no thread per folder.
        pool.start_reaper()
        # The terminal registry is a plain dict (no hub thread): sessions are
        # driven by their WebSocket coroutine, on this loop. Nothing spawns at
        # boot — a session is only born on a WS upgrade — but it is created
        # here so every route can find it, and torn down in the same block as
        # the hubs, so a shell that outlived its socket cannot outlive the app.
        terminal = TerminalHub()
        app.state.terminal = terminal
        try:
            yield
        finally:
            await terminal.stop_all()
            # Every workspace's own two managers, one call each, through their
            # own ``stop_all`` — the shared process-tree teardown.
            await pool.stop_all()

    app = FastAPI(title="nojae", version=app_version(), lifespan=lifespan)
    # The pool is the only hub the app's state carries: a hub is bound to a
    # folder at birth, so a process-wide name for "the" hub could only ever
    # answer about one workspace. Every hub route asks the pool for its own.
    app.state.hubpool = pool
    # The sign-in gate, when the run was booted with a credential: its login
    # route and its middleware, installed before anything else is asked. Both
    # are installed together or not at all — a login route with no gate would
    # hand out a cookie nothing reads, and a gate with no login would refuse
    # the one request that could let a caller through.
    if auth.gate_enabled():
        auth.start_gate()
        app.include_router(auth.router, prefix="/api")
        app.add_middleware(auth.AuthMiddleware)
    app.include_router(build_router())

    @app.post("/api/restart")
    def restart(request: Request) -> dict[str, bool]:
        """Re-execute this process on itself, once the answer is out.

        The run's own verb from the Settings dialog's boot section: the new
        process carries this run's flags, so source changes land without a
        console. Refused on a run that never parsed a boot command line (a
        ``uvicorn`` dev server, a test), which has no flags to carry back.
        """
        if not restart_module.restartable():
            raise HTTPException(
                status_code=422,
                detail=render(_RESTART_REFUSAL, {}, request_language(request)),
            )
        restart_module.restart()
        return {"ok": True}

    @app.get("/api/health")
    def health(request: Request) -> dict:
        """Reachability probe, and what this process was booted with.

        The boot flags are process state with no file behind them, so this is
        the only place a run's address, debug switch, endpoint-wait pair, port
        and TLS switch — everything about the run that is not in the settings
        store — are readable.

        The certificate's own state rides along on a TLS run, because the
        boot's console is gone by the time a browser has a question about a
        certificate: the expiry warning is answered from the folder itself, so
        the run still serving says what it said once at boot.

        The sign-in credential is the one member that is **not** reported: the
        payload answers whether a sign-in is asked for, never the pair itself.

        ``requiresAuth`` describes this **caller**: the gate stays on for a tab
        that has not signed in even though this one holds the cookie, which is
        what lets a refreshed tab skip the login screen without reading any of
        the cookie itself.
        """
        signed_in = auth.cookie_signed_in(request.headers.get("cookie", ""))
        return {
            "status": "ok",
            # Whether **this caller** must sign in: the shell reads it to decide
            # between the app and the login screen. A held cookie answers no,
            # and the credential itself never travels.
            "requiresAuth": auth.gate_enabled() and not signed_in,
            "boot": {
                "host": boot_flags().host,
                "llmDebug": boot_flags().llm_debug,
                "networkMaxRetry": boot_flags().network_max_retry,
                "networkWaitFor": boot_flags().network_wait_for,
                "port": boot_flags().port,
                "https": boot_flags().https,
                "sslVerify": boot_flags().ssl_verify,
            },
            "certificate": _certificate_state(),
        }

    def _certificate_state() -> dict:
        """The certificate's expiry, when there is one to warn about.

        ``null`` is the honest answer for a run that is not serving TLS and for
        one whose certificate is not due: no folder is read, no sentence is
        invented.
        """
        if not boot_flags().https:
            return {"expiresOn": None, "daysLeft": None, "warning": None}
        report = certificate.inspect_certificate()
        return {
            "expiresOn": report.expires_on,
            "daysLeft": report.days_left,
            "warning": certificate.expiry_warning(report) or None,
        }

    if WEB_DIST.is_dir():
        app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="static")

    return app


def run(argv: Sequence[str] | None = None) -> None:
    """Console-script entry: parse this run's flags, then serve the API and UI.

    The one place the command line becomes process state, and an unusable value
    exits *before* anything is served — no app nobody asked for boots. A run
    asked for over TLS is checked the same way: the certificate is settled
    before the server is started, and a run without a usable one never serves.

    The boot log ends on **what to open**: what is wrong with the run first, then
    the address this run answers on, with its scheme. One address is bound, so
    that is one line. The addresses are said **before** the server starts,
    because from there on this call does not return until the run is stopped.

    ``argv`` exists so ``run`` is testable about a *given* command line instead
    of about whatever arguments reached the process. It defaults to the
    process's own.
    """
    parsed = parse_boot_args(argv)
    # A restart re-executes this command **without** the credential in argv:
    # the password travels in the hand-off environment instead. A restarted
    # run reads it back here — consumed, so it lives in memory only — and a
    # gated run puts it back for a restart of its own to carry further.
    carried = restart_module.take_restart_credential()
    if carried is not None:
        parsed = parsed._replace(user=carried[0], password=carried[1])
    if parsed.user is not None and parsed.password is not None:
        os.environ[restart_module.RESTART_CREDENTIAL_ENV] = restart_module.encode_credentials(
            parsed.user, parsed.password
        )
    set_boot_flags(parsed)
    flags = boot_flags()
    # Re-apply here, not only in ``create_app``: the module-level app that
    # ``uvicorn.run`` imports below was already created — before this parse — so
    # this is the call that makes ``--llm-debug`` mean anything on the console
    # script's own path.
    apply_llm_debug()
    # This machine's own folders come onto ``PATH`` before anything is looked up
    # or spawned. A run booted by a service manager never went through a shell,
    # so the folders the account's rc files declare are absent here — and every
    # child below inherits this process's environment: the ``console`` and
    # ``fedit`` connectors, the language servers, the Editor's terminal. The TLS
    # half resolves ``openssl`` by name, so it is settled once the answer is in.
    added_paths = shellpath.apply_local_paths()
    if added_paths:
        _log.info(
            "appended this machine's login-shell folders to PATH: %s",
            ", ".join(added_paths),
        )
    # The certificate is settled **before** the server starts: a run asked for
    # over TLS serves TLS or does not serve at all. Its expiry warning is part of
    # what this run says about itself, and so comes before the addresses.
    tls = {}
    if flags.https:
        tls = boot_certificate.serve_options(flags.host)
    _warn_when_plain_http_reaches_the_network(flags)
    _announce_served_addresses(flags)
    # The app is built **here**, after the flags are in: the module-level app
    # was created at import — before any parse — so it never carries what the
    # command line decides at build time (the sign-in gate's routes and
    # middleware). Serving that object instead of ``"src.api.server:app"``
    # keeps uvicorn from re-importing and rebuilding a second, flag-less app.
    uvicorn.run(
        create_app(),
        host=flags.host,
        port=flags.port,
        **tls,
    )


def _announce_served_addresses(flags: BootFlags) -> None:
    """The URL, or URLs, this run answers on — **with their scheme**.

    The scheme is the point: a browser handed ``http://…`` by a TLS server shows
    an error that reads like a broken app rather than a wrong URL.

    Written to the console, not to a logger: the lines are printed while the
    server is being started, and a ``logging`` record raised then has no handler
    yet — uvicorn configures its own loggers, and never this one's — so a logger
    would drop what the operator is waiting to read.
    """
    scheme = "https" if flags.https else "http"
    print("nojae is serving on:", file=sys.stderr, flush=True)
    print(f"  {scheme}://{flags.host}:{flags.port}", file=sys.stderr, flush=True)


def _warn_when_plain_http_reaches_the_network(flags: BootFlags) -> None:
    """A run on a LAN address over plain HTTP is allowed, and says what it costs.

    Loopback is not the network, so a run there warns nothing however it is
    booted — the e2e harness and the dev workflow are among them.
    """
    if flags.https or _is_loopback(flags.host):
        return
    _log.warning(
        "serving on %s over plain HTTP. The terminal pane and the model API keys "
        "cross the network unencrypted, and every device that can reach this "
        "address can drive the app. Boot with --https to encrypt it.",
        flags.host,
    )


def _is_loopback(host: str) -> bool:
    """True for an address that only this machine can reach.

    A hostname is not one: ``localhost`` answers this machine, but a name is the
    operator's claim about a place and nothing here resolves it, so it is treated
    as the network's.
    """
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


app = create_app()


if __name__ == "__main__":
    # The console script calls ``run`` directly; ``python -m src.api.server``
    # (the restart's re-exec) lands here instead, so the module boots itself.
    run()
