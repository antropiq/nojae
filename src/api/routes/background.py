"""The background lot runner: the server-side twin of the foreground loop.

A background lot is driven here rather than in a browser tab, so it survives a
tab close. Everything the run is about is **pinned at launch** and never re-read
mid-run: the workspace, the agent and its connection, the conversation's
connector filters, and the lot (its documentation, its big picture, and the ids,
positions, titles and bodies of the tasks it runs). A settings edit, an agent
rename, a connector toggle or a re-taskification landing mid-lot reaches no task
in the run.

Each task's turn is an ordinary chat turn on the app's own machinery -- the
streaming loop, the workspace's tools through the pool's live set, and the
in-flight bookkeeping -- so a hub restart on the pinned workspace is refused
while a task turn streams, and the pool keeps the workspace's tools alive
between turns. The turns are internal to the run: nothing here reads a tab's
session, so losing a browser sign-in never stops a background lot.

A task is a **row**, not a file: the turn before it sets the row ``on_going``,
its user message carries the task's identity and its body read from that row,
and completion is the row again -- ``done`` is the only evidence the run
accepts, and the task-runner agent writes it through the planning connector.

The decision table (retry / next / abort / fail / finish) is the frontend's
``nextBatchAction`` spelled again: two implementations of one table, and they
must agree.
"""

import json
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException

from src.api.routes.config import _agent_row_for, _load_config
from src.api.routes.state import (
    LotMode,
    _arm_chat_handle,
    _claim_lot,
    _clear_chat_handle,
    _drop_chat_task,
    _hold_chat_task,
    _lot_mode_of,
    _release_lot,
    _renew_lot,
)
from src.api.routes.turn import MCP_TOOL_NAMES_KWARG, _chat_tool_kwargs
from src.config import agent_instructions_block, network_fail_budget
from src.core import agent_modes, appdb
from src.core import batch as batch_core
from src.core import skills as skills_core
from src.core import workspace as workspace_seam
from src.core.background_progress import REGISTRY, LotStatus
from src.core.background_trace import TRACES, TraceFrame
from src.core.chat import stream_chat
from src.core.llm import TRUNCATION_EVENT_FLAG
from src.core.llmkit import CONTEXT_OVERFLOW_EVENT_FLAG
from src.core.messages import Refusal

_log = logging.getLogger("nojae")

# The planning rules live outside ``src`` so the stdio connectors read the same
# words, hence the connectors' own ``sys.path`` fallback.
try:
    from mcp_connectors import planning_shared
except ImportError:  # pragma: no cover - depends on how the app is started
    import sys

    from src.config import PROJECT_ROOT

    if str(PROJECT_ROOT) not in sys.path:
        sys.path.insert(0, str(PROJECT_ROOT))
    from mcp_connectors import planning_shared  # type: ignore[no-redef]

# A turn the endpoint refused for exceeding the model's context window: not a
# failed lot (the oversized prompt goes with the wiped conversation), it
# relaunches on a fresh context under the same retry budget.
CONTEXT_OVERFLOW_OUTCOME = "context-overflow"

# -- the lot's instructions, byte-identical to the frontend's -------------------

#: Why a task is relaunched when the row is still not ``done``.
UNMARKED = "unmarked"

#: The per-task user message: the task's identity, its body **verbatim**, and
#: the state the runner expects once the work is finished. The app hands the body
#: over because the model can no longer open a file to find it.
#: Byte-identical to the frontend's ``TASK_INSTRUCTION_TEMPLATE``.
TASK_INSTRUCTION_TEMPLATE = (
    "You've been given task <task_position>: <task_title> (task id <task_id>) "
    "to proceed. Do the coding tasks needed to implement the feature.\n"
    "\n"
    "<task_body>\n"
    "\n"
    "The task is `on_going` in the lot. Once done, mark it `done` with the "
    "planning connector; if you cannot finish it, say why in a task remark."
)

#: How many times an unfinished task is relaunched before the lot aborts.
MAX_TASK_RETRIES = 3

#: How long to wait before each relaunch, indexed by the retry number about to
#: be made (1-based). The rising schedule gives a task's trailing state write
#: time to land on each try. A module attribute, so a test can shorten it rather
#: than wait it out.
RELAUNCH_DELAYS_SECONDS: list[float] = [5.0, 15.0, 30.0]


def relaunch_delay_seconds(attempt: int) -> float:
    """The wait before the retry number ``attempt`` (1-based).

    Past the schedule (which cannot happen, the retry budget bounds it) the last
    entry repeats.
    """
    if attempt <= 0:
        return 0.0
    index = min(attempt, len(RELAUNCH_DELAYS_SECONDS)) - 1
    return RELAUNCH_DELAYS_SECONDS[index]


#: Appended to a relaunched task's instruction: the row still not ``done`` is
#: the only evidence the app has that the task is unfinished.
RETRY_NOTE_TEMPLATE = (
    "Important: The task as been relaunch because *it has not been marked* "
    "**done** (retry number *<retry_number>*)"
)

#: The note of a relaunch after a turn the endpoint refused for exceeding its
#: context window: the retry is worth making because the oversized prompt went
#: with the wiped conversation, so the note says what ran out.
CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE = (
    "Important: The task has been relaunch because the previous attempt "
    "*exceeded the model context window* (retry number *<retry_number>*). Work "
    "in smaller steps and keep short the files you read."
)


def retry_note(reason: str, attempt: int) -> str:
    """The retry note for ``reason`` at ``attempt``, with the number substituted."""
    template = (
        CONTEXT_OVERFLOW_RETRY_NOTE_TEMPLATE
        if reason == "context-overflow"
        else RETRY_NOTE_TEMPLATE
    )
    return template.replace("<retry_number>", str(attempt))


def task_instruction_for_attempt(
    task: "LotTask", attempt: int = 0, reason: str = UNMARKED
) -> str:
    """The instruction of attempt ``N``: the template plus the retry note.

    Attempt 0 -- the first try -- gets the plain instruction, so a lot whose
    tasks behave sends byte-identically what the foreground loop sends.
    """
    base = (
        TASK_INSTRUCTION_TEMPLATE.replace("<task_position>", str(task.position))
        .replace("<task_title>", task.title)
        .replace("<task_id>", str(task.id))
        .replace("<task_body>", task.content)
    )
    if attempt <= 0:
        return base
    return f"{base}\n\n{retry_note(reason, attempt)}"


# -- the decision table ---------------------------------------------------------


def next_batch_action(
    outcome: str, marked_done: bool | None, attempt: int, active: bool
) -> str:
    """What the loop does after one attempt at a task.

    ``failed`` -- the turn itself failed: the lot is one job, so it is over;
    ``stopped`` -- the user stopped it, which outranks a pending retry;
    ``abort`` -- the retry budget is spent, so the remaining tasks are not
    started either; ``retry`` -- relaunch this same task, one retry note
    further; ``next`` -- the row says ``done``: move on.

    A turn the endpoint refused for exceeding the context window is not a failed
    lot: the oversized prompt is gone with the conversation wiped between
    attempts, so it relaunches under the same budget as an unmarked task.
    """
    if outcome == "error" or outcome == "not-started":
        return "failed"
    if not active or outcome == "stopped":
        return "stopped"
    if outcome == CONTEXT_OVERFLOW_OUTCOME:
        return "abort" if attempt >= MAX_TASK_RETRIES else "retry"
    if marked_done is not True:
        return "abort" if attempt >= MAX_TASK_RETRIES else "retry"
    return "next"


def retry_reason_for(outcome: str) -> str:
    """Which failure a turn outcome explains: the retry note is written from it."""
    return CONTEXT_OVERFLOW_OUTCOME if outcome == CONTEXT_OVERFLOW_OUTCOME else UNMARKED


# -- the run ---------------------------------------------------------------------


@dataclass(frozen=True)
class LotTask:
    """One task of the lot, pinned at launch: its identity and its body."""

    id: int
    position: int
    title: str
    content: str
    state: str


@dataclass
class LotPins:
    """Everything a run is about, resolved once at launch and never re-read.

    Built by :func:`build_pins` before the run starts; the run reads no other
    live app state, so nothing a user edits mid-lot can split it. The task
    bodies are read once here, so an edit or a re-taskification landing mid-run
    reaches no task of the run.
    """

    workspace: str
    agent_id: str
    agent_label: str
    mcp_enabled: list[str] | None
    lsp_enabled: list[str] | None
    big_picture: str | None
    documentation_id: int
    documentation_title: str
    task_total: int
    tasks: list[LotTask] = field(default_factory=list)
    # The connection the agent runs on, frozen from the store at launch.
    persona: str = ""
    model: str = ""
    server_url: str = ""
    sampling: dict[str, Any] = field(default_factory=dict)
    api_key: str = ""
    # The agent's row and mode: the tool-loop cap and the hub gates read from
    # them stay the launch's, whatever a save does to the table mid-lot.
    agent_row: dict[str, Any] = field(default_factory=dict)
    mode: agent_modes.AgentMode | None = None
    # The workspace's hub set, admitted at launch and held for the whole run.
    hub_set: Any = None


class PinRefusal(Exception):
    """A launch whose pins could not be resolved: the reason names its subject.

    The reason is a catalogue **code** plus its parameters, so the route renders
    it in the request's language.
    """

    def __init__(self, refusal: Refusal) -> None:
        super().__init__(refusal.key)
        self.refusal = refusal


def _store_listing_error(exc: appdb.AppStoreError) -> batch_core.BatchListingError:
    """A store refusal as the lot's own, carrying the store's key and parameters."""
    return batch_core.BatchListingError(422, exc.refusal or Refusal("refusal.unnamed", {}))


def build_pins(
    workspace_root: str,
    agent_id: str,
    mcp_enabled: list[str] | None,
    lsp_enabled: list[str] | None,
    big_picture: str | None,
    documentation_id: Any,
    hub_set: Any,
) -> LotPins:
    """Resolve the launch pins, once, and hold them.

    The agent resolves the way a chat turn resolves it (the mode, the store's
    row, the connection), the connection refuses the same way, and the tools are
    the workspace's own narrowed by the launch's allowlist -- all read here and
    frozen into the pins. The document must be launchable (``taskified`` or
    ``in_progress``) here, before anything is held; its tasks are frozen by
    :meth:`BackgroundLotRun.prepare` once the claim is taken, because the stale
    ``on_going`` reset comes between.

    ``hub_set`` is the workspace's hub set from the pool: the run keeps this
    reference, so a hub restart elsewhere cannot move the tools its tasks reach.
    """
    resolved_root = workspace_seam.canonical(workspace_root)
    mode, findings = agent_modes.resolve_mode(agent_id)
    if mode is None:
        # The chat route's rule: the findings ride along, so an unreadable
        # store answers its own sentence naming the store — carried as a
        # sentence no catalogue holds, which the renderer passes through —
        # instead of the typo wording with its one-item "available" list.
        reported = agent_modes.findings_sentence(findings)
        if reported:
            raise PinRefusal(Refusal(reported, {}))
        available = ", ".join(
            entry.id for entry in agent_modes.resolve_modes()["modes"]
        )
        raise PinRefusal(
            Refusal(
                "agents.unknown_mode", {"mode": agent_id, "available": available}
            )
        )
    agent = _agent_row_for(mode)
    try:
        # No language: a run's pins are frozen once, so the connection refusal
        # renders in the reference wording.
        config = _load_config(agent)
    except HTTPException as exc:
        # The agent's connection refusal, in the launch's own vocabulary.
        detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        raise PinRefusal(Refusal("pins.connection", {"who": mode.label, "error": detail})) from exc
    models = config.model_list()
    if not models:
        raise PinRefusal(
            Refusal("agents.no_model", {"who": mode.label})
        )
    listing = batch_core.runnable_lot(resolved_root, documentation_id)
    picture = listing["bigPicture"]
    return LotPins(
        workspace=resolved_root,
        agent_id=mode.id,
        agent_label=mode.label,
        mcp_enabled=list(mcp_enabled) if mcp_enabled is not None else None,
        lsp_enabled=list(lsp_enabled) if lsp_enabled is not None else None,
        # The big picture the lot read found is the lot's own; the launch's text
        # stands in only when the lot holds no map row.
        big_picture=(picture["content"] if picture is not None else big_picture),
        documentation_id=listing["id"],
        documentation_title=listing["title"],
        task_total=listing["taskCount"],
        # An empty persona means "use the configured prompt" -- the escape hatch
        # an agent with no persona of its own takes.
        persona=mode.system_message or config.sysprompt,
        model=models[0],
        server_url=config.serverUrl,
        sampling=config.to_kwargs(),
        api_key=config.apiKey or "none",
        agent_row=agent,
        mode=mode,
        hub_set=hub_set,
    )


def _turn_kwargs(pins: LotPins) -> tuple[dict[str, Any], str]:
    """The ``stream_chat`` tool kwargs and skills block for one task turn.

    Resolved per turn from the launch's hub set and the launch's allowlist, so
    the tools a task reaches are decided at launch and never re-read from the
    Settings' live state: a connector toggled mid-lot joins no later task. The
    skills catalogue is gated on the MCP admission the kwargs recorded: a turn
    with no way to open a file gets no catalogue.
    """
    tool_kwargs = _chat_tool_kwargs(
        pins.hub_set, pins.mcp_enabled, pins.lsp_enabled, mode=pins.mode,
        agent=pins.agent_row,
    )
    # The recorded admission is bookkeeping for the skills gate, never a
    # ``stream_chat`` keyword: out of the dict or every tool-capable turn would
    # arrive with an unexpected argument.
    can_open_a_file = bool(tool_kwargs.pop(MCP_TOOL_NAMES_KWARG, None))
    skills_block = ""
    if can_open_a_file:
        found, _findings = skills_core.scan()
        skills_block = skills_core.catalogue_block(found)
    return tool_kwargs, skills_block


class BackgroundLotRun:
    """One workspace's background lot: the loop, its stop flag, its slot.

    The launch owns the run around it: it holds the workspace's background slot
    for the whole run, arms the progress entry, and this object frees the slot
    and records the ending at every ending. A stop is a flag the loop reads at
    its boundaries -- the current task turn is ended through its cancel handle,
    no further task starts, and the slot goes at once. Stopping is idempotent.
    """

    def __init__(self, pins: LotPins) -> None:
        self._pins = pins
        self._stop = threading.Event()
        # The current turn's cancel handle, so a Stop reaches a streaming turn.
        self._cancel: threading.Event | None = None
        self._lock = threading.Lock()
        # The position of the task whose turn is streaming, for the trace.
        self._task_position: int | None = None

    # -- stop --------------------------------------------------------------------

    def stop(self) -> bool:
        """Ask this run to stop; ``True`` when this call is the one that asked.

        Idempotent: the flag is set once, so a Stop landing after the lot
        finished -- or after a first Stop -- changes nothing.
        """
        if self._stop.is_set():
            return False
        self._stop.set()
        with self._lock:
            cancel = self._cancel
        if cancel is not None:
            cancel.set()
        return True

    def is_stopped(self) -> bool:
        """Has a stop been asked for (or has the run ended)?"""
        return self._stop.is_set()

    # -- the launch's ownership ---------------------------------------------------

    def claim_slot(self) -> None:
        """Take the workspace's background slot, or 409 naming what holds it.

        The launch calls this **after every gate passed**, so a refused launch
        holds nothing: the slot is only taken at the moment the run owns it.
        """
        _claim_lot(self._pins.workspace, LotMode.BACKGROUND)

    def stop_now(self) -> bool:
        """End the lot through this run, or ``False`` when nothing here runs.

        A run whose workspace is held by another mode is not this route's lot:
        its slot is left alone.
        """
        if _lot_mode_of(self._pins.workspace) is not LotMode.BACKGROUND:
            return False
        self.stop()
        return True

    def abandon(self) -> None:
        """Give a launch back what it took: the document and the workspace's slot.

        The launch calls this when its own last step (arming the progress entry)
        refused, so a claim that never became a run leaves nothing behind.
        """
        self._settle_document(LotStatus.STOPPED)
        _release_lot(self._pins.workspace, LotMode.BACKGROUND)

    def prepare(self) -> None:
        """Freeze the lot once the slot is held, and put the document in the run.

        The launch's last steps are the core's :func:`src.core.batch.open_lot` —
        the same three writes the browser's loop asks for over its own endpoint,
        so a launched lot reads the same in the store whichever runner launched it:
        the stale ``on_going`` rows back to ``ready``, the map ``on_going``, the
        document ``in_progress``. Each task's identity **and body** is then frozen
        into the pins, so nothing landing mid-run reaches a task of this run.

        Called by the launch **after** the claim, so the reset can never step on
        a running turn; a refusal here is the caller's to answer, and it frees
        the slot it took.
        """
        pins = self._pins
        try:
            lot = batch_core.open_lot(pins.workspace, pins.documentation_id)
            ready = [
                task
                for task in lot["tasks"]
                if task["state"] == planning_shared.TASK_READY
            ]
            # The bodies are read **here**, once: the turn that runs a task is
            # handed its body, so nothing reads a row again during the run.
            frozen = [
                LotTask(
                    id=task["id"],
                    position=task["position"],
                    title=task["title"],
                    content=appdb.planning_task(pins.workspace, task["id"])["content"],
                    state=task["state"],
                )
                for task in ready
            ]
        except appdb.AppStoreError as exc:
            raise _store_listing_error(exc) from exc
        pins.tasks = frozen
        # The denominator is the lot's whole task count, not the runnable
        # subset: positions count against the lot, so done tasks keep it whole.
        pins.task_total = len(lot["tasks"])
        pins.documentation_title = lot["title"]

    # -- the loop ------------------------------------------------------------------

    def run(self) -> LotStatus:
        """Drive the lot to its end and answer how it ended.

        The whole body runs inside the pinned workspace's scope: every read the
        turns and the completion check make -- the agent's instructions, the
        skills catalogue, the task rows -- is about the folder this run was
        launched on, never about whatever folder the calling thread is in.

        The loop ends exactly once: every path through it records the ending and
        frees the slot before answering, so a run never leaves the workspace
        held. A raise that escapes the loop (a defect, not a turn outcome) still
        ends the run as failed, holding nothing.
        """
        try:
            with workspace_seam.scope(self._pins.workspace):
                return self._loop()
        except Exception:  # noqa: BLE001 — the run ends holding nothing whatever broke
            return self._finish(LotStatus.FAILED)

    def _loop(self) -> LotStatus:
        for task in self._pins.tasks:
            if self._stop.is_set():
                return self._finish(LotStatus.STOPPED)
            REGISTRY.advance(self._pins.workspace, task.position, task.title)
            ending = self._run_task(task)
            if ending is not None:
                return ending
        return self._finish(LotStatus.FINISHED)

    def _run_task(self, task: LotTask) -> LotStatus | None:
        """One task, retried until its row reads ``done`` or the budget ends.

        ``None`` means the task is done and the lot moves on; anything else is
        the run's ending, recorded and freed here. The row is set ``on_going``
        before every attempt and put back to ``ready`` between two, so the row
        always says whether a turn is running it.
        """
        attempt = 0
        reason = UNMARKED
        self._task_position = task.position
        while True:
            if self._stop.is_set():
                return self._finish(LotStatus.STOPPED)
            self._renew()
            if not self._start_task(task):
                # The row would not move: no turn may run against it.
                return self._finish(LotStatus.FAILED)
            outcome = self._one_attempt(task, attempt, reason)
            # The completion check only speaks about a turn that reached its
            # end; a stop is judged by its own rule, not by the row.
            marked: bool | None = (
                self._task_marked_done(task) if outcome != "stopped" else None
            )
            action = next_batch_action(
                outcome, marked, attempt, active=not self._stop.is_set()
            )
            self._renew()
            if action == "retry":
                attempt += 1
                reason = retry_reason_for(outcome)
                if not self._release_task(task):
                    return self._finish(LotStatus.FAILED)
                if not self._wait_before_relaunch(attempt):
                    return self._finish(LotStatus.STOPPED)
                continue
            if action == "next":
                # The row says done: the lot moves on with this task.
                return None
            if action == "abort":
                self._fail_task(task)
                return self._finish(LotStatus.ABORTED)
            if action == "stopped":
                self._release_task(task)
                return self._finish(LotStatus.STOPPED)
            # A turn that failed ends the lot, not the task: the row goes back
            # to `ready` so no row claims a turn that is over.
            self._release_task(task)
            return self._finish(LotStatus.FAILED)

    def _one_attempt(self, task: LotTask, attempt: int, reason: str) -> str:
        """One chat turn on the pinned workspace, as the turn's outcome.

        A turn whose preparation fails -- or that the streaming loop raises on
        -- is the ``not-started`` outcome, which fails the lot. A turn cut by a
        Stop reads ``stopped`` and ends the run through the stop path.
        """
        try:
            return self._run_one_turn(
                task_instruction_for_attempt(task, attempt, reason)
            )
        except Exception:  # noqa: BLE001 — a turn that cannot run fails the lot
            return "not-started"

    def _run_one_turn(self, instruction: str) -> str:
        """Run one task turn on the app's own machinery and read its outcome.

        The turn occupies the workspace's chat slot exactly as an ordinary reply
        does -- armed pause handle, a held slot entry, slot renewal, retired on
        the way out -- so a hub restart there is refused while it streams and
        the folder-wide "a reply is streaming here" answer is true for its whole
        length. The run drives the turn in its own thread, so the held entry is
        the turn's own marker rather than a pump task.
        """
        pins = self._pins
        cancel = threading.Event()
        pause = threading.Event()
        # One synthetic session per turn: the slot is the workspace's and no tab
        # addresses these replies -- they are internal to the run.
        session = f"background-lot-{uuid.uuid4()}"
        if self._stop.is_set():
            return "stopped"
        _arm_chat_handle(pins.workspace, cancel, pause, session)
        # The slot entry the folder-wide answer reads: held for the turn's
        # length, dropped when it ends.
        _hold_chat_task(cancel, pins.workspace, session)
        with self._lock:
            self._cancel = cancel
        self._renew()
        if self._stop.is_set():
            # A stop landed while the turn was being armed: end it unstreamed.
            self._release_turn(cancel, session)
            return "stopped"
        try:
            return self._turn_outcome(cancel, instruction)
        finally:
            self._release_turn(cancel, session)

    def _release_turn(self, cancel: threading.Event, session: str) -> None:
        with self._lock:
            self._cancel = None
        _drop_chat_task(cancel)
        _clear_chat_handle(self._pins.workspace, cancel, session)
        self._renew()

    def _capture_frame(self, frame: dict[str, Any]) -> None:
        """Append one frame to the workspace's trace; never breaks the turn."""
        try:
            TRACES.append(
                self._pins.workspace,
                TraceFrame(
                    task=self._task_position,
                    kind=str(frame.get("event") or "frame"),
                    text=json.dumps(frame, ensure_ascii=False),
                ),
            )
        except Exception:  # noqa: BLE001 — a capture never breaks a turn
            _log.warning("a background trace frame could not be captured")

    def _turn_outcome(self, cancel: threading.Event, instruction: str) -> str:
        """Run ``stream_chat`` in this thread and reduce its frames to one outcome.

        The frames are read here rather than shipped anywhere: the outcome is
        the lot's only question about the turn, and a background run has no
        client to stream to. A turn cut by its own cancel handle reads
        ``stopped`` -- that is the shape a Stop takes.
        """
        events: list[dict[str, Any]] = []
        lock = threading.Lock()

        def emit(event: Any) -> None:
            if event is None:
                return
            with lock:
                events.append(event)
            self._capture_frame(event)

        self._run_turn_stream(cancel, instruction, emit)
        terminal = _terminal_of(events)
        if terminal is None:
            # The stream ended with no terminal frame: a cancel landed, which
            # is exactly how a Stop takes the turn.
            return "stopped" if cancel.is_set() else "not-started"
        return _outcome_of(events, terminal, cancel)

    def _run_turn_stream(
        self, cancel: threading.Event, instruction: str, emit: Any
    ) -> None:
        """The one turn: the pinned agent, connection and big picture, the workspace's tools.

        The tools and the skills catalogue resolve per task turn from the
        launch's pins -- the workspace's hub set and the launch's allowlist --
        so a connector edited mid-lot joins no later task. A preparation that
        cannot run raises, and the caller reads it as a turn that never started.
        """
        pins = self._pins
        if self._stop.is_set():
            return
        tool_kwargs, skills_block = _turn_kwargs(pins)
        self._stream_turn(pins, cancel, instruction, emit, tool_kwargs, skills_block)

    def _stream_turn(
        self,
        pins: LotPins,
        cancel: threading.Event,
        instruction: str,
        emit: Any,
        tool_kwargs: dict[str, Any],
        skills_block: str,
    ) -> None:
        """The one ``stream_chat`` call, as the pinned connection describes it."""
        stream_chat(
            [{"role": "user", "content": instruction}],
            pins.model,
            pins.server_url,
            emit,
            pins.sampling,
            cancel_event=cancel,
            pause_event=threading.Event(),
            api_key=pins.api_key,
            sysprompt=pins.persona,
            retry_budget=network_fail_budget,
            agent_instructions=agent_instructions_block(),
            skills_instructions=skills_block,
            **({"mode_instructions": "\n\n".join(pins.mode.instructions)}
               if pins.mode and pins.mode.instructions else {}),
            **({"batch_instructions": pins.big_picture}
               if pins.big_picture else {}),
            **tool_kwargs,
        )

    # -- the task's row and the completion check -----------------------------------

    def _start_task(self, task: LotTask) -> bool:
        """Set the row ``on_going`` before its turn; ``False`` when that failed.

        A row that will not move leaves the turn nothing honest to run against:
        the model is told to mark it ``done`` and cannot.
        """
        self._renew()
        try:
            appdb.planning_set_task_state(
                self._pins.workspace, task.id, planning_shared.ON_GOING
            )
        except appdb.AppStoreError:
            return False
        return True

    def _release_task(self, task: LotTask) -> bool:
        """Put the row back to ``ready``: its turn ended without ``done``."""
        self._renew()
        try:
            appdb.planning_set_task_state(
                self._pins.workspace, task.id, planning_shared.TASK_READY
            )
        except appdb.AppStoreError:
            return False
        return True

    def _fail_task(self, task: LotTask) -> None:
        """Leave the row ``failed``: its retry budget is spent.

        A failure to write it is logged and nothing more — the run is ending
        either way, and a raise here would hide the ending behind a defect.
        """
        self._renew()
        try:
            appdb.planning_set_task_state(
                self._pins.workspace, task.id, planning_shared.FAILED
            )
        except appdb.AppStoreError as exc:
            _log.warning("the lot could not mark task %s failed: %s", task.id, exc)

    def _task_marked_done(self, task: LotTask) -> bool | None:
        """Does the row read ``done``? ``None`` when the check cannot run.

        The row is the only completion evidence the run accepts: the task-runner
        agent writes ``done`` through the planning connector, and the run reads
        it back. ``None`` means completion could not be confirmed, so the caller
        retries within the same budget instead of treating the task as done.
        """
        self._renew()
        try:
            row = appdb.planning_task(self._pins.workspace, task.id)
        except appdb.AppStoreError:
            return None
        return row["state"] == planning_shared.TASK_DONE

    def _wait_before_relaunch(self, attempt: int) -> bool:
        """The pause before a relaunch; ``False`` when a stop landed in it.

        The slot is restamped inside the wait, so the claim never ages out
        through the rising delays either.
        """
        deadline = time.monotonic() + relaunch_delay_seconds(attempt)
        while not self._stop.is_set():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return True
            self._stop.wait(min(remaining, _WAIT_TICK_SECONDS))
            self._renew()
        return False

    # -- the slot and the ending -----------------------------------------------------

    def _renew(self) -> None:
        """Restamp the workspace's background slot: this run is still behind it."""
        _renew_lot(self._pins.workspace, LotMode.BACKGROUND)

    def _finish(self, status: LotStatus) -> LotStatus:
        """Record the run's ending, free the slot and settle the document."""
        self._settle_document(status)
        _release_lot(self._pins.workspace, LotMode.BACKGROUND)
        REGISTRY.end(self._pins.workspace, status)
        return status

    def _settle_document(self, status: LotStatus) -> None:
        """Move the documentation where this ending leaves it.

        The same close the foreground loop asks for over its own endpoint —
        :func:`src.core.batch.close_lot` — so a lot ends the same way in the store
        whichever runner ran it: every task ``done`` closes the map row and the
        document, and anything else puts the document back to ``taskified`` while
        the map stays ``on_going``, because the lot was left mid-run. A store
        failure is logged, never raised: the run's ending is already the answer.
        """
        try:
            batch_core.close_lot(self._pins.workspace, self._pins.documentation_id)
        except (appdb.AppStoreError, batch_core.BatchListingError) as exc:
            _log.warning(
                "the lot could not settle documentation %s after %s: %s",
                self._pins.documentation_id, status.value, exc,
            )


#: One slice of a relaunch wait, so a Stop lands within it rather than after the
#: full delay. Small: the wait's length is what the schedule is about.
_WAIT_TICK_SECONDS = 0.25


def _terminal_of(events: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The stream's terminal frame: the last ``done`` / ``error`` / ``pause_ack``."""
    for event in reversed(events):
        if event.get("event") in ("done", "error", "pause_ack"):
            return event
    return None


def _outcome_of(
    events: list[dict[str, Any]],
    terminal: dict[str, Any],
    cancel: threading.Event,
) -> str:
    """What one turn's frames say about the task, as the loop's outcome vocabulary.

    Stop wins over everything: a turn cut by its own cancel handle is the shape
    a Stop takes, however the frames around it read. Then the terminal frame's
    own flags -- a server-cut stream and a context-window refusal each carry
    one, and both are read before the plain error. A reply that ended on the
    tool-iteration cap still ended normally, so it reads as done-with-cap.
    """
    if cancel.is_set() or terminal["event"] == "pause_ack":
        return "stopped"
    if terminal["event"] == "error":
        if terminal.get(TRUNCATION_EVENT_FLAG):
            return "truncated"
        if terminal.get(CONTEXT_OVERFLOW_EVENT_FLAG):
            return CONTEXT_OVERFLOW_OUTCOME
        return "error"
    last_tool = next(
        (event for event in reversed(events) if event.get("event") == "tool_call"),
        None,
    )
    cap = (last_tool or {}).get("maxIterations") or 0
    iteration = (last_tool or {}).get("iteration") or 0
    if cap > 0 and iteration >= cap:
        return "capped"
    return "done"
