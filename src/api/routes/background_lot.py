"""The background lot's HTTP surface: launch, progress, trace, stop.

The launch answers the moment the run is handed to a worker; the progress read
is the status dialog's poll; the trace read is the spy window's poll; the stop
ends the lot through its run and frees the workspace's slot. Every gate is
evaluated server-side, in order, and a refusal holds nothing — the workspace's
background slot is taken only after the last gate passed.
"""

import asyncio
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from src.api.routes import background as runner
from src.api.routes.config import _agent_row_for
from src.api.routes.hubs import _acquire_hub_set_async
from src.api.routes.inputs import BatchBackgroundLaunchIn
from src.api.routes.seam import refusal_detail, refusal_from, request_language, require_workspace
from src.api.routes.session import session_of
from src.api.routes.state import (
    PROGRESS,
    LotMode,
    _chat_reply_handle,
    _release_lot,
    background_busy_detail,
)
from src.core import agent_modes
from src.core import batch as batch_core
from src.core.background_trace import TRACES
from src.core.mcphub import load_externals
from src.core.messages import render

router = APIRouter()

#: The MCP connectors a lot needs, and what each one is for: the one list, gated
#: on here and served to the dialog's own guard as ``requiredConnectors``. A task
#: runner reads a body the app hands it and writes the task's state through the
#: planning connector; it edits the project with the file editor.
REQUIRED_MCP_CONNECTORS: list[tuple[str, str]] = [
    ("fedit", "read and edit the project's files"),
    ("planner", "read the lot and mark a task done"),
]

#: The live runs, keyed by the workspace they were launched on. The map is
#: process state (like the slot and the progress registry); the folder a run
#: works on travels inside its pins, so no scope read is needed to stop it.
_LIVE_RUNS: dict[str, runner.BackgroundLotRun] = {}


@router.post("/batch/background/launch")
async def post_batch_background_launch(
    body: BatchBackgroundLaunchIn, request: Request
) -> dict[str, Any]:
    """Start ``this request's`` workspace's background lot.

    The gates run in order, server-side, **before anything is held**: the
    documentation named, the launching tab's conversation idle, the required
    connectors on and usable by the **Task runner** — the one agent a lot may run
    in, never whatever the composer shows — that runner resolvable with a model,
    the pool serving the workspace, the document launchable (`taskified` or
    `in_progress`) for this workspace, and the workspace's lot slot free. Each
    refusal names its subject.

    Only then is the slot taken and the lot frozen — the stale `on_going` rows
    reset, the lot checked for a `ready` task, the document moved `in_progress`
    and its tasks pinned. A refusal after the claim frees it, so a refused launch
    holds nothing. On success the progress entry is armed and the run handed to a
    worker; the answer names what is running.
    """
    resolved = require_workspace(request)
    language = request_language(request)
    if body.documentation < 1:
        raise HTTPException(
            status_code=422,
            detail=render(
                "batches.documentation_missing", {}, request_language(request)
            ),
        )
    # The launching tab's conversation must be idle and empty — judged on the
    # in-flight bookkeeping, the one thing the server knows about that tab.
    session = session_of(request)
    if _chat_reply_handle(resolved.root, session) is not None:
        raise HTTPException(
            status_code=409,
            detail=render(
                "batches.tab_streaming", {"root": resolved.root}, language
            ),
        )
    # The connectors and the runner agent and its row: resolved here so the
    # connector gate can judge the agent the lot runs in. The launch carries no
    # agent of its own — a lot runs as the Task runner or it does not run.
    connectors, _errors = load_externals()
    active = {
        connector["id"] for connector in connectors if connector["enable"]
    }
    mode = agent_modes.lot_runner_mode()
    if mode is None:
        # The built-in is missing from a store that cannot answer at all. There
        # is no second agent to run the lot as, so the launch refuses.
        raise HTTPException(
            status_code=422,
            detail=render(
                "batches.runner_missing",
                {"mode": agent_modes.LOT_RUNNER_MODE_ID},
                language,
            ),
        )
    agent = _agent_row_for(mode)
    if agent.get("mcpEnable") is False:
        raise HTTPException(
            status_code=422,
            detail=render(
                "batches.needs_mcp_agent", {"label": mode.label}, language
            ),
        )
    missing = [
        f"{connector_id} ({what})"
        for connector_id, what in REQUIRED_MCP_CONNECTORS
        if connector_id not in active
    ]
    if missing:
        raise HTTPException(
            status_code=422,
            detail=render(
                "batches.needs_connectors",
                {"names": ", ".join(missing)},
                language,
            ),
        )
    # The pool admits the workspace and hands the run its hub set; its refusal
    # passes through as-is.
    hub_set, _built = await _acquire_hub_set_async(request)
    # The pins freeze everything the run is about; an unresolvable agent or lot
    # answers the refusal that names it, holding nothing.
    try:
        pins = runner.build_pins(
            resolved.root,
            mode.id,
            body.mcpEnabled,
            body.lspEnabled,
            body.batchContext,
            body.documentation,
            hub_set,
        )
    except runner.PinRefusal as exc:
        # The pins' refusal, rendered in the launch's own language.
        refusal_from(exc.refusal, request)  # always raises
    except batch_core.BatchListingError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=refusal_detail(exc.refusal, request),
        ) from exc
    # The last gate: the workspace's slot, taken under its own lock so two
    # concurrent launches cannot both pass it.
    run = runner.BackgroundLotRun(pins)
    run.claim_slot()
    # The claim is held, so the stale ``on_going`` reset cannot step on a
    # running turn: the lot freezes here, and a refusal frees the slot it took.
    try:
        run.prepare()
    except batch_core.BatchListingError as exc:
        _release_lot(pins.workspace, LotMode.BACKGROUND)
        raise HTTPException(
            status_code=exc.status_code,
            detail=refusal_detail(exc.refusal, request),
        ) from exc
    except Exception:
        _release_lot(pins.workspace, LotMode.BACKGROUND)
        raise
    if not PROGRESS.arm(
        pins.workspace,
        lot=pins.documentation_title,
        agent=pins.agent_label,
        task_total=pins.task_total,
        documentation_id=pins.documentation_id,
    ):
        # Only reachable against a run of this process, which the slot gate
        # above already refused — the refusal keeps the answer honest, and the
        # document goes back where the failed launch found it.
        run.abandon()
        raise HTTPException(status_code=409, detail=background_busy_detail(request))
    # The trace opens with the run: it is kept at the ending, so an open spy
    # window still sees the last frames, and replaced by the next lot.
    TRACES.open(
        pins.workspace,
        documentation_id=pins.documentation_id,
        lot=pins.documentation_title,
        task_total=pins.task_total,
    )
    _LIVE_RUNS[pins.workspace] = run

    def settle() -> None:
        """Drop the run once it ended; its own paths freed the slot."""
        _LIVE_RUNS.pop(pins.workspace, None)

    task = asyncio.create_task(asyncio.to_thread(run.run))
    task.add_done_callback(lambda _task: settle())
    return {
        "workspace": pins.workspace,
        "documentation": pins.documentation_id,
        "title": pins.documentation_title,
        "taskCount": pins.task_total,
        "status": "running",
    }


@router.get("/batch/background/progress")
def get_batch_background_progress(request: Request) -> dict[str, Any]:
    """The requested workspace's background lot's progress, or nothing.

    The status dialog's poll: one locked dict read, so it is cheap by design.
    A workspace whose lot ended answers "nothing running here" — the entry
    leaves the live table at every ending.
    """
    resolved = require_workspace(request)
    progress = PROGRESS.read(resolved.root)
    if progress is None:
        return {"running": False}
    return {"running": True, **progress.as_dict()}


@router.get("/batch/background/trace")
def get_batch_background_trace(request: Request) -> dict[str, Any]:
    """The requested workspace's background lot's trace, or nothing.

    The spy window's poll: the frames the trace holds, oldest first, plus how
    the lot stands — asked of the progress registry on every read, never copied
    into the trace. A workspace with no trace, or one whose standing the
    registry cannot name, answers ``{"present": False}``.
    """
    resolved = require_workspace(request)
    trace = TRACES.read(resolved.root)
    if trace is None:
        return {"present": False}
    if PROGRESS.is_running(resolved.root):
        status = "running"
        current = PROGRESS.read(resolved.root)
        position = current.currentTaskPosition if current is not None else None
    else:
        ending = PROGRESS.final_status(resolved.root)
        if ending is None:
            return {"present": False}
        status = ending.value
        position = None
    return {
        "present": True,
        "workspace": trace.workspace,
        "documentation": trace.documentationId,
        "lot": trace.lot,
        "taskTotal": trace.taskTotal,
        "currentTaskPosition": position,
        "status": status,
        "frames": [
            {"task": frame.task, "kind": frame.kind, "text": frame.text}
            for frame in trace.frames
        ],
        "dropped": trace.dropped,
    }


@router.post("/batch/background/stop")
def post_batch_background_stop(request: Request) -> dict[str, Any]:
    """End the requested workspace's background lot.

    The current task turn is ended through its cancel handle, no further task
    starts, and the run frees the workspace's slot and records ``stopped`` on
    its own ending path. Idempotent: a workspace with nothing running answers
    cleanly, saying nothing was stopped.
    """
    resolved = require_workspace(request)
    run = _LIVE_RUNS.get(resolved.root)
    if run is None or not run.stop_now():
        return {"workspace": resolved.root, "stopped": False}
    return {"workspace": resolved.root, "stopped": True}
