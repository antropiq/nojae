"""``McpManager``: run the declared connector sessions and bridge sync callers.

The hub's own asyncio thread (``mcp-hub``) owns every client session, so the
synchronous chat worker threads can call ``call_tool_sync`` without ever running
an event loop themselves. This module keeps only the orchestration — lifecycle,
hot toggles, the tool/status payloads and the sync bridge — and delegates
discovery (``discovery.py``), tool/result rendering (``formatting.py``) and the
subprocess environment (``process.py``). Timeouts and the retry policy are read
through :mod:`mcphub.constants` at call time.

The heavy ``mcp`` package stays lazily imported throughout, so the manager can be
constructed (and its bookkeeping tested) without the optional extra.
"""

import asyncio
import threading
from concurrent.futures import TimeoutError as FuturesTimeoutError
from contextlib import AsyncExitStack, suppress
from pathlib import Path
from typing import Any

from . import constants
from .builtins import is_in_process
from .discovery import mcp_installed, mcp_reach_is_refused
from .formatting import extract_tool_result_text, tools_to_openai_format
from .process import connector_environment


def _wants_local_run(connector: dict[str, Any]) -> bool:
    """Is this entry a ``local`` connector the declaration file wants running?

    The refusal is about a capability the user asked for and cannot be had, so an
    ``enable: false`` entry is excluded: its silence is the switch it already
    made, not a missing guardrail.
    """
    return bool(connector.get("enable")) and connector.get("kind") == "local"


def _install_failure(connector: dict[str, Any]) -> str | None:
    """The damaged-installation sentence a row carries, or ``None``.

    An app-owned row the process cannot start names the file it is missing; the
    sentence is the row's own, so the hub only has to read it and stay away.
    """
    sentence = connector.get("install_error")
    return sentence if isinstance(sentence, str) and sentence else None


def _runnable(connector: dict[str, Any]) -> bool:
    """Should a start path try to bring this row up?

    A row this process answers itself has no session to open, so every start,
    stop and restart path leaves it alone: its status is not the hub's to change.
    """
    return not is_in_process(connector)


class McpManager:
    """Run every declared connector session and bridge sync callers onto it.

    Lifecycle: :meth:`start_all` on app startup, :meth:`stop_all` on shutdown.
    """

    def __init__(
        self,
        connectors: list[dict[str, Any]],
        project_root: Path = constants.PROJECT_ROOT,
    ) -> None:
        self._connectors: dict[str, dict[str, Any]] = self._index(connectors)
        self._project_root = project_root
        self._stacks: dict[str, AsyncExitStack] = {}
        self._clients: dict[str, Any] = {}
        self._http_clients: dict[str, Any] = {}
        self._tools: dict[str, list[Any]] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._started = False
        self._stopped = False
        self._installed = mcp_installed()

    @property
    def installed(self) -> bool:
        return self._installed

    @staticmethod
    def _index(connectors: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
        """Definition list -> id-keyed live records (also used by :meth:`restart`).

        A ``local`` entry that asks to run whose reach cannot be bounded is named
        ``error`` here, at the moment the declaration file is read, rather than
        only when a start is attempted: the panel then shows the sentence the
        validation scan shows, and the entry stays out of the tool catalogue by
        the rule that already excludes a failed connection. The same treatment
        goes to a row carrying the damaged-installation sentence of an app-owned
        connector — the app's own file is missing, and no attempt can fix that.
        ``remote`` entries keep their ``stopped`` starting state — they have no
        local path reach — a disabled entry is the user's own switch, so it stays
        ``stopped``, and a row this process answers itself is ``running`` from
        here onward, whatever the rest of the deployment allows.
        """
        refused = mcp_reach_is_refused()
        records: dict[str, dict[str, Any]] = {}
        for connector in connectors:
            if is_in_process(connector):
                # No process to run and none to start: this process **is** the
                # connector, so it is up whenever the app is, and never an error.
                records[connector["id"]] = {
                    **connector,
                    "kind": connector.get("kind", ""),
                    "status": "running",
                    "error": None,
                }
                continue
            refusal = (
                constants.LOCAL_REACH_REFUSAL
                if refused and _wants_local_run(connector)
                else None
            )
            failure = refusal or _install_failure(connector)
            records[connector["id"]] = {
                **connector,
                "kind": connector.get("kind", ""),
                "status": "error" if failure else "stopped",
                "error": failure,
            }
        return records

    async def start_all(self) -> None:
        """Connect a client to every enabled connector. Never raises.

        Disabled entries (``enable: false``) stay ``stopped`` until
        :meth:`start_connector`.
        """
        if self._started or self._stopped:
            return
        self._started = True
        if not self._installed:
            for info in self._connectors.values():
                if not _runnable(info):
                    continue
                info["status"] = "stopped"
                info["error"] = constants.CONNECTORS_MISSING_HINT
            return
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._run_loop, name="mcp-hub", daemon=True)
        self._thread.start()
        futures = [
            asyncio.run_coroutine_threadsafe(self._start_one(cid), self._loop)
            for cid, info in self._connectors.items()
            if info.get("enable") and _runnable(info)
        ]
        await asyncio.gather(*(asyncio.wrap_future(f) for f in futures))

    def _run_loop(self) -> None:
        assert self._loop is not None
        asyncio.set_event_loop(self._loop)
        self._loop.run_forever()

    async def _start_one(self, connector_id: str) -> None:
        """Bring one connector up. Never raises.

        The refusal lands here rather than only in :meth:`start_all`, because
        this is the one gate every start path goes through — boot, the settings
        toggle, and a hub restart — so a ``local`` connector cannot be spawned by
        any of them while its guardrails match nothing. The status is the same
        sentence the declaration scan reports, so the card and the note cannot
        disagree. A row whose install file is missing is refused by the same
        gate, with the sentence that names that file.
        """
        info = self._connectors[connector_id]
        if not _runnable(info):
            return
        if info.get("kind") == "local" and mcp_reach_is_refused():
            info["status"] = "error"
            info["error"] = constants.LOCAL_REACH_REFUSAL
            return
        failure = _install_failure(info)
        if failure is not None:
            info["status"] = "error"
            info["error"] = failure
            return
        try:
            await self._start_connector(connector_id, info)
        except Exception as exc:  # noqa: BLE001 — startup errors land in status
            info["status"] = "error"
            info["error"] = str(exc) or exc.__class__.__name__

    def _make_http_client(self, headers: dict[str, str]) -> Any:
        """HTTP client for remote externals, carrying their custom headers."""
        try:
            from mcp.shared._httpx_utils import create_mcp_http_client

            return create_mcp_http_client(headers=headers or None)
        except Exception:  # noqa: BLE001 — private helper, fall back to raw httpx
            import httpx2

            kwargs: dict[str, Any] = {
                "timeout": httpx2.Timeout(30.0, read=300.0),
            }
            if headers:
                kwargs["headers"] = headers
            return httpx2.AsyncClient(**kwargs)

    async def _start_connector(self, connector_id: str, info: dict[str, Any]) -> None:
        """Connect one connector: Streamable HTTP (remote) or stdio (local)."""
        info["status"] = "starting"
        from mcp import Client  # lazy: importable only with the [mcp] extra

        retries = (
            constants.EXTERNAL_CONNECT_RETRIES
            if info["kind"] == "local"
            else constants.CONNECT_RETRIES
        )
        last_error: str | None = None
        for _ in range(retries):
            stack = AsyncExitStack()
            http_client = None
            try:
                if info["kind"] == "remote":
                    from mcp.client.streamable_http import streamable_http_client

                    http_client = self._make_http_client(info.get("headers") or {})
                    transport = streamable_http_client(
                        info["endpoint"], http_client=http_client
                    )
                    client = Client(transport)
                else:
                    from mcp import StdioServerParameters

                    argv = info.get("command") or []
                    if not argv:
                        raise ValueError("local connector has no command")
                    env = {
                        **connector_environment(self._project_root),
                        **(info.get("env") or {}),
                    }
                    params = StdioServerParameters(
                        command=argv[0],
                        args=list(argv[1:]),
                        env=env,
                        cwd=str(self._project_root),
                    )
                    client = Client(params)
                await stack.enter_async_context(client)
                listing = await client.list_tools()
                self._stacks[connector_id] = stack
                self._clients[connector_id] = client
                if http_client is not None:
                    self._http_clients[connector_id] = http_client
                self._tools[connector_id] = list(listing.tools)
                info["status"] = "running"
                info["error"] = None
                return
            except Exception as exc:  # noqa: BLE001 — retry until the server is up
                last_error = str(exc) or exc.__class__.__name__
                with suppress(Exception):
                    await asyncio.wait_for(
                        stack.aclose(), timeout=constants.STOP_GRACE_SECONDS
                    )
                # A caller-supplied http client is not owned by the transport.
                if (
                    http_client is not None
                    and self._http_clients.get(connector_id) is not http_client
                ):
                    with suppress(Exception):
                        await http_client.aclose()
                await asyncio.sleep(constants.CONNECT_INTERVAL)
        await self._close_connector(connector_id)
        info["status"] = "error"
        info["error"] = last_error or "Connector did not become ready"

    def start_connector(self, connector_id: str) -> None:
        """Start (or restart) one connector from a synchronous caller. Never raises.

        Fire-and-forget: the status flips to ``starting`` right away and the
        connection attempt runs on the hub thread. The reach refusal is answered
        *here* rather than left to the queued coroutine, so a refused entry is
        never briefly shown as ``starting`` by the settings toggle that just
        asked for it.
        """
        info = self._connectors.get(connector_id)
        if info is None or self._loop is None or self._stopped:
            return
        if not _runnable(info):
            return
        if _wants_local_run(info) and mcp_reach_is_refused():
            info["status"] = "error"
            info["error"] = constants.LOCAL_REACH_REFUSAL
            return
        info["status"] = "starting"
        info["error"] = None
        with suppress(Exception):
            asyncio.run_coroutine_threadsafe(
                self._restart_one(connector_id), self._loop
            )

    def stop_connector(self, connector_id: str) -> None:
        """Tear one connector down, waiting briefly so callers can re-read status."""
        info = self._connectors.get(connector_id)
        if info is None or not _runnable(info) or self._loop is None or self._stopped:
            return
        with suppress(Exception):
            asyncio.run_coroutine_threadsafe(
                self._stop_one(connector_id), self._loop
            ).result(timeout=2 * constants.STOP_GRACE_SECONDS + 5)

    async def _restart_one(self, connector_id: str) -> None:
        await self._close_connector(connector_id)
        await self._start_one(connector_id)

    async def _stop_one(self, connector_id: str) -> None:
        await self._close_connector(connector_id)
        info = self._connectors[connector_id]
        info["status"] = "stopped"
        info["error"] = None

    def connector_status(self, connector_id: str) -> str | None:
        """Live status of one known connector, or ``None`` when unknown."""
        info = self._connectors.get(connector_id)
        return info["status"] if info is not None else None

    def active_tool_defs(
        self, connector_ids: list[str]
    ) -> tuple[list[dict[str, Any]], dict[str, str]]:
        """OpenAI-format tools of the given running connectors + tool -> connector map.

        A tool name offered by several connectors is attributed to the first
        one in ``connector_ids`` order.
        """
        tools: list[Any] = []
        tool_to_server: dict[str, str] = {}
        for connector_id in connector_ids:
            info = self._connectors.get(connector_id)
            if info is None or info["status"] != "running":
                continue
            for tool in self._tools.get(connector_id, []):
                if tool.name in tool_to_server:
                    continue
                tool_to_server[tool.name] = connector_id
                tools.append(tool)
        return tools_to_openai_format(tools), tool_to_server

    def call_tool_sync(
        self,
        connector_id: str,
        name: str,
        arguments: dict[str, Any],
        timeout: float | None = None,
    ) -> str:
        """Execute a tool call from a synchronous thread, returning its text result.

        ``timeout`` is the safety net for a connector that never answers at all;
        ``None`` reads :data:`mcphub.constants.TOOL_CALL_TIMEOUT` at call time.
        It is *not* the length limit of the command: the connector enforces its
        own ``timeout`` argument and returns the output it managed to print, so a
        long run that is still making progress is left alone.

        Raising on that net is a failure the model cannot act on by itself — the
        LSP side reads a ``concurrent.futures.TimeoutError``'s empty ``str()`` —
        so it is raised with a sentence naming the rule.
        """
        if self._loop is None:
            raise RuntimeError("McpManager is not started")
        if timeout is None:
            timeout = constants.TOOL_CALL_TIMEOUT
        future = asyncio.run_coroutine_threadsafe(
            self._call_tool(connector_id, name, arguments), self._loop
        )
        try:
            return future.result(timeout=timeout)
        except FuturesTimeoutError:
            future.cancel()
            raise TimeoutError(
                f"Tool '{name}' did not answer within {timeout:g} seconds and was "
                f"abandoned; the connector itself was never reached again. Pass a "
                f"longer timeout to leave it running."
            ) from None

    async def _call_tool(
        self, connector_id: str, name: str, arguments: dict[str, Any]
    ) -> str:
        client = self._clients.get(connector_id)
        if client is None:
            return f"Error: connector '{connector_id}' is not connected"
        result = await client.call_tool(name, arguments)
        return extract_tool_result_text(result)

    def status(self) -> list[dict[str, Any]]:
        """Connector definitions merged with live status, in discovery order.

        ``headers``/``env`` of external connectors are deliberately excluded.
        """
        return [
            {
                **{
                    key: info.get(key)
                    for key in (
                        "id",
                        "label",
                        "description",
                        "endpoint",
                        "command",
                        "kind",
                    )
                },
                "status": info["status"],
                "error": info["error"],
                "toolCount": len(self._tools.get(info["id"], [])),
            }
            for info in self._connectors.values()
        ]

    async def _close_connector(self, connector_id: str) -> None:
        stack = self._stacks.pop(connector_id, None)
        self._clients.pop(connector_id, None)
        self._tools.pop(connector_id, None)
        http_client = self._http_clients.pop(connector_id, None)
        if stack is not None:
            with suppress(Exception):
                await asyncio.wait_for(
                    stack.aclose(), timeout=constants.STOP_GRACE_SECONDS
                )
        if http_client is not None:
            with suppress(Exception):
                await asyncio.wait_for(
                    http_client.aclose(), timeout=constants.STOP_GRACE_SECONDS
                )
        # A local connector's stdio child belongs to the client transport: closing
        # the stack (above) shuts it down, there is nothing else to terminate.

    async def _stop_on_loop(self) -> None:
        for connector_id, info in list(self._connectors.items()):
            if not _runnable(info):
                continue
            await self._close_connector(connector_id)
            info["status"] = "stopped"

    async def stop_all(self) -> None:
        """Close every client session (and with it every local stdio child). Idempotent."""
        if self._stopped:
            return
        self._stopped = True
        if self._loop is None:
            return
        with suppress(Exception):
            await asyncio.wait_for(
                asyncio.wrap_future(
                    asyncio.run_coroutine_threadsafe(self._stop_on_loop(), self._loop)
                ),
                timeout=(constants.CONNECT_RETRIES + 10) * constants.STOP_GRACE_SECONDS,
            )
        self._loop.call_soon_threadsafe(self._loop.stop)
        if self._thread is not None:
            self._thread.join(timeout=constants.STOP_GRACE_SECONDS)
        self._loop = None
        self._thread = None

    async def restart(self, connectors: list[dict[str, Any]]) -> None:
        """Re-read the declaration file: tear everything down and rebuild.

        Unlike :meth:`stop_all`, the manager stays usable afterwards: a fresh hub
        thread is created and *this same object* keeps serving the chat worker
        threads that already hold a reference to it, so a restart never
        invalidates an in-flight conversation. ``connectors`` is the freshly
        validated scan, so a hand-edited declaration is picked up without
        restarting the web app.

        Never raises: a connector that fails to come back up lands in its own
        ``status``/``error``, exactly as on startup.
        """
        await self.stop_all()
        self._connectors = self._index(connectors)
        self._stacks.clear()
        self._clients.clear()
        self._http_clients.clear()
        self._tools.clear()
        self._loop = None
        self._thread = None
        self._started = False
        self._stopped = False
        self._installed = mcp_installed()
        await self.start_all()
