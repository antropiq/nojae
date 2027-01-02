"""The chat turn: one streamed reply, and the request that can pause it."""

import asyncio
import logging
import threading
from collections.abc import AsyncIterator, Sequence
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from src.api.events import sse_format
from src.api.routes.config import _agent_row_for, _load_config
from src.api.routes.hubs import _acquire_hub_set_async
from src.api.routes.inputs import ChatIn, ChatMessage
from src.api.routes.interaction import interaction_executor
from src.api.routes.seam import request_language, require_workspace
from src.api.routes.session import session_of
from src.api.routes.state import (
    _chat_reply_handle,
    _claim_chat_reply,
    _clear_chat_handle,
    _drop_chat_task,
    _hold_chat_task,
)
from src.api.routes.turn import (
    MCP_TOOL_NAMES_KWARG,
    _chat_tool_kwargs,
    turn_can_ask_user,
    turn_can_open_a_file,
)
from src.config import agent_instructions_block, boot_flags, network_fail_budget
from src.core import agent_modes, appdb, conversation_capture, interaction
from src.core import skills as skills_core
from src.core.chat import stream_chat
from src.core.messages import render

# -- the chat routes ---------------------------------------------------------

router = APIRouter()

_log = logging.getLogger("nojae")

#: The events that end a reply: exactly one of them closes every turn.
TERMINAL_EVENTS: tuple[str, ...] = ("done", "error", "pause_ack")


def _flush_texts(messages: Sequence[ChatMessage]) -> list[str]:
    """The texts of the turns this request added, in flush order.

    The browser posts the whole thread, so the flush is its **trailing run of
    user-role messages**. A turn's text is its content, or the text of its parts
    list — an image-only turn has none, and so records nothing.
    """
    texts: list[str] = []
    for message in reversed(messages):
        if message.role != "user":
            break
        content = message.content
        if isinstance(content, str):
            texts.append(content)
            continue
        for part in content:
            if part.type == "text":
                texts.append(part.text or "")
                break
    texts.reverse()
    return texts


def _unknown_agent_mode_detail(
    agent_id: str,
    findings: Sequence[agent_modes.ModeFinding],
    language: str | None,
) -> str:
    """The refusal for an agent the turn could not resolve.

    The findings ride along from the resolve, so a store that could not be read
    answers its **own sentence** — naming the store — instead of the typo
    wording with its misleading one-item "available" list. A plain unknown id
    (the store readable, nothing reported) keeps the typo wording, with the
    list in it; the wizard route refuses the same wrong id with the same words.
    """
    reported = agent_modes.findings_sentence(findings)
    if reported:
        return reported
    available = ", ".join(entry.id for entry in agent_modes.resolve_modes()["modes"])
    return render(
        "agents.unknown_mode", {"mode": agent_id, "available": available}, language
    )


def _merge_ask_user(
    tool_kwargs: dict[str, Any],
    folder: str,
    session: str,
    emit: Any,
    pause_event: threading.Event,
    cancel_event: threading.Event,
) -> dict[str, Any]:
    """Add ``ask_user`` to a turn's tools, additively.

    The merge keeps the shape the hubs' merge produces: one ``tools`` list, one
    executor and one server map, so the app's own question is attributed to its
    hub in the reasoning panel like every other call. The name is deliberately
    **not** among the recorded MCP names — it opens no file — and it counts
    against the tool-loop cap like an MCP round.
    """
    answer_question = interaction_executor(
        folder, session, emit, pause_event, cancel_event
    )
    hub_executor = tool_kwargs.get("tool_executor")

    def tool_executor(name: str, arguments: dict[str, Any]) -> str:
        if name == interaction.TOOL_NAME:
            return answer_question(arguments)
        if hub_executor is None:
            raise KeyError(name)
        return hub_executor(name, arguments)

    servers = dict(tool_kwargs.get("tool_servers") or {})
    servers[interaction.TOOL_NAME] = interaction.CONNECTOR_ID
    tools = list(tool_kwargs.get("tools") or [])
    tools.append(interaction.ASK_USER_TOOL)
    return {
        **tool_kwargs,
        "tools": tools,
        "tool_executor": tool_executor,
        "tool_servers": servers,
    }


@router.post("/chat")
async def post_chat(body: ChatIn, request: Request) -> StreamingResponse:
    """Stream one chat reply from the turn's agent's model as SSE.

    **The turn resolves once, at its start**: the agent's row, the connection
    built from its model and server, and the tool-loop cap are all read *here*,
    before the worker is handed anything. A settings save that lands mid-turn
    therefore cannot split the reply that is streaming, so those writes need no
    gate of their own.

    The sync LLM client runs in a worker thread feeding an ``asyncio.Queue``
    (project convention: sync client in a thread + ``emit``); the SSE generator
    polls the queue and disconnect, closing the upstream stream via
    ``cancel_event`` when the client goes away.

    While the reply streams, its events are also *pausable*: the handle
    registered here lets the pause route arm ``pause_event``, which
    ``core.chat.stream_chat`` checks at its next message boundary.

    **The turn is workspace-scoped**: the folder the request names is the one
    whose ``AGENTS.md`` is injected and whose tools are offered, so a folder
    that was named and refused is a 422 here rather than an answer about
    somebody else's project.

    **The reply occupies the slot of the tab that asked**: the pause handle and
    the in-flight bookkeeping are keyed by this request's folder **and** its
    ``nojae-session-id``, so a reply on A is neither blocked nor paused by a
    sibling tab's turn — on A or on B. Two sessions stream at the same time, and
    nothing here queues them.

    **One reply per tab per folder**: a post naming a folder this tab already
    has a reply streaming on is refused with 409 saying so, rather than taking
    the slot over and leaving that reply without its Pause. The header is
    required: a request naming no tab is refused 422 rather than served under
    a wider rule.

    **The accepted turn is remembered**: once every gate has passed, the flush it
    carries enters this workspace's buffer of sent messages, so the composer can
    walk it back. A lot's task instructions are machine-written and stay out, and
    a store that cannot be written is silent — the reply is the point.
    """
    # Asked first: a turn must not arm the pause handle for a workspace that
    # was refused, and the project-instructions block read below is the
    # scope this request entered.
    resolved = require_workspace(request)
    # The active agent mode contributes exactly two things to the system
    # message: its persona replaces the model's own ``sys_prompt``, and its
    # generated blocks append after AGENTS.md. It is resolved **per request**,
    # so a change lands on the *next* turn of an existing conversation, the
    # same way an AGENTS.md edit does.
    mode, mode_findings = agent_modes.resolve_mode(body.agentMode)
    language = request_language(request)
    if mode is None:
        # Two ways to get here, and the findings tell them apart: an unknown
        # id → 422 naming it, never a silent fall back to another agent, with
        # the available list so the fix is in the message; an unreadable store
        # → the store's own sentence naming the store. (A *missing* id never
        # reaches here: the request model refuses it, because there is no
        # server-side default this branch could fall back to.) Raised before
        # the pause handle is armed and before the SSE generator exists — a
        # request that never streams must not own the handle a later request
        # needs.
        raise HTTPException(
            status_code=422,
            detail=_unknown_agent_mode_detail(body.agentMode, mode_findings, language),
        )
    # The **agent's row** is what says which model answers this turn: the mode
    # names the persona, and the store's row of the same id carries the
    # `model_id` and the cap — one table, so one lookup answers everything the
    # turn needs.
    agent = _agent_row_for(mode)
    config = _load_config(agent, language)
    models = config.model_list()
    if not models:
        raise HTTPException(
            status_code=400, detail=render("models.none_configured", {}, language)
        )
    # An empty persona means "use the configured prompt" — the escape hatch
    # for an agent that wants the model's own prompt back.
    persona = mode.system_message or config.sysprompt

    messages = [m.payload() for m in body.messages]
    # The drafting thread as this turn holds it: the turns the browser posted,
    # plus the reply about to stream. It becomes an envelope only if a document
    # is locked, at the end of the turn.
    thread = list(messages)
    locks = conversation_capture.TurnLocks()
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    cancel_event = threading.Event()
    pause_event = threading.Event()
    # The header is read beside the slot it addresses, after the seam and the
    # mode: a request wrong about the folder or the agent hears that first.
    session = session_of(request)
    # One reply per tab per folder: the slot is taken **before** anything is
    # owned, so a second turn of this tab is refused instead of silently taking
    # over the first reply's cues.
    _claim_chat_reply(resolved.root, cancel_event, pause_event, session, request)
    # **The turn's tools are resolved once, at its start**, beside its agent
    # and its connection: the workspace's own set, admitted by this request
    # because a turn is the clearest possible sign that a tab is working on
    # that folder. A folder the pool cannot serve is refused here — before the
    # pause handle is armed — rather than running the turn with nobody's tools.
    try:
        hub_set, _built = await _acquire_hub_set_async(request)
        # The same mode decides the hub gate: a mode whose flag is false
        # contributes no tool schemas to the request at all, so the persona and
        # the affordance can never disagree. Order of the three levels does not
        # matter — they intersect.
        tool_kwargs = _chat_tool_kwargs(
            hub_set, body.mcpEnabled, body.lspEnabled, mode=mode, agent=agent,
            locks=locks,
        )
        # The skills catalogue is resolved **here** too — once, at the turn's
        # start — so a skill folder edited mid-turn cannot split this reply. The
        # gate is evaluated **before** the scan: a turn with no way to open a file
        # must not walk two folder trees and read every header it finds in order to
        # throw the result away, so a refusal forwards ``""`` and never touches the
        # file system. When it says yes, the scan and the render run now and are
        # never cached — the same freshness AGENTS.md has: edit a SKILL.md and the
        # next message sees it. No exception is caught around the scan on its own:
        # the whole preparation shares one handler, because a turn that never
        # streams must give its slot back.
        skills_block = ""
        if turn_can_open_a_file(tool_kwargs):
            found_skills, _skill_findings = skills_core.scan()
            skills_block = skills_core.catalogue_block(found_skills)
        # The MCP names the gate read are the merge's own bookkeeping, not a
        # ``stream_chat`` keyword: out of the dict before the splat below, or
        # every tool-capable turn would arrive with an unexpected argument.
        tool_kwargs.pop(MCP_TOOL_NAMES_KWARG, None)
    except BaseException:
        # The turn never starts, so the slot goes back at once.
        _clear_chat_handle(resolved.root, cancel_event, session)
        raise

    # **The turn is accepted here**, so this is where what it was asked is
    # remembered: the composer walks the buffer back, and the buffer is the app's
    # to write. A lot's task instructions are machine-written and record nothing;
    # a store that cannot be written costs the reply nothing either.
    if not body.fromLot:
        try:
            appdb.recall_record(
                resolved.root,
                _flush_texts(body.messages),
                boot_flags().last_sent_message_buffer,
            )
        except Exception:  # noqa: BLE001 - the buffer is a convenience
            _log.debug("sent message not recorded", exc_info=True)

    #: The reply this turn streams, as the panels receive it: the second half of
    #: the thread a lock would keep.
    answer: list[str] = []

    stamped = False

    def capture() -> None:
        """Stamp the drafting thread on every document this turn locked.

        The thread is what the browser posted plus the reply that just streamed,
        so it is stamped at the turn's **end** and not when the lock answered: the
        message the model writes after the lock belongs to it. Runs in the worker
        thread, before the terminal frame is queued, so the row is written by the
        time the reply is over. ``stamp`` never raises, and a turn stamps once.
        """
        nonlocal stamped
        if stamped:
            return
        stamped = True
        reply = "".join(answer)
        if reply.strip():
            thread.append({"role": "assistant", "content": reply})
        conversation_capture.stamp(
            resolved.root, locks.documentation_ids, thread, body.agentMode
        )

    def emit(event: Any) -> None:
        kind = event.get("event") if isinstance(event, dict) else None
        if kind == "token":
            answer.append(event.get("text") or "")
        elif kind in TERMINAL_EVENTS:
            capture()
        loop.call_soon_threadsafe(queue.put_nowait, event)

    # The app's own question tool joins this turn here and nowhere else: its
    # executor needs this reply's ``emit`` and its two flags, which exist only
    # inside a post. The question frame is not answer text, so it reaches neither
    # the reply above nor the thread a document lock stamps.
    if turn_can_ask_user(mode, body.mcpEnabled, body.fromLot):
        tool_kwargs = _merge_ask_user(
            tool_kwargs, resolved.root, session, emit, pause_event, cancel_event
        )

    async def pump() -> None:
        try:
            await asyncio.to_thread(
                stream_chat,
                messages,
                models[0],
                config.serverUrl,
                emit,
                config.to_kwargs(),
                cancel_event=cancel_event,
                pause_event=pause_event,
                api_key=config.apiKey or "none",
                # The mode's persona, or the configured prompt when the mode
                # declares none: the two are alternatives, never stacked.
                sysprompt=persona,
                # The wait's budget **accessor**, not its numbers: they are
                # read when a refused round is about to be waited on, never at
                # the turn's start, and ``core/`` reads no run configuration —
                # so the route hands over the reader, which answers this
                # process's boot flags. It is the *module* function, not this
                # route's local ``config``.
                retry_budget=network_fail_budget,
                # Keywords from here on: the flag pair is optional on
                # ``stream_chat``, so a stub may omit it (tests do).
                # Project instructions ride on the system message: when the
                # working location carries AGENTS.md, its text is appended
                # there so every conversation starts already knowing the
                # project's conventions.
                agent_instructions=agent_instructions_block(),
                # The skills catalogue rides beside it, as its own keyword and
                # **unconditionally**: ``""`` is already the "nothing to inject"
                # answer the other blocks use, so the gate above needs no
                # conditional shape here — and none may have one, because a
                # conditional is the shape a switch takes. The value is the
                # server's own decision, computed above from the tool set this
                # turn was already given, so no request body, stored row or
                # caller can ask for a catalogue or waive one.
                skills_instructions=skills_block,
                # The mode's generated blocks (only the reserved Todo builder
                # has any) join after them, and are passed only when present —
                # same conditional shape as ``batch_instructions`` below, so a
                # request whose mode has no blocks keeps the call shape the
                # existing chat tests stub.
                **({"mode_instructions": "\n\n".join(mode.instructions)}
                   if mode.instructions else {}),
                # The lot's big picture (batch mode only) rides alongside
                # the project instructions, never merged into ``sysprompt``:
                # that separation is what keeps the TOOL_NOTICE word check
                # judging only the prompt the user configured. It is passed
                # only when set, so a plain chat request keeps exactly the
                # call shape it always had.
                **({"batch_instructions": body.batchContext}
                   if body.batchContext else {}),
                **tool_kwargs,
            )
        except Exception as exc:  # noqa: BLE001 — surface any failure to the UI
            emit({"event": "error", "message": str(exc)})
        finally:
            # A turn that ended without a terminal frame (a cancelled reply) still
            # ends here; the flag above makes this the same one stamp.
            capture()
            emit(None)  # sentinel: worker finished

    task = asyncio.create_task(pump())
    # Keyed with the slot, so the folder-wide questions (a hub restart, the
    # pool's veto) can still ask "is a reply streaming *here*". The table is
    # also what keeps the task alive: the event loop holds only weak references
    # to bare tasks.
    _hold_chat_task(task, resolved.root, session)
    task.add_done_callback(_drop_chat_task)

    async def event_stream() -> AsyncIterator[str]:
        seq = 0
        try:
            while True:
                if await request.is_disconnected():
                    return
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=0.25)
                except TimeoutError:
                    continue
                if item is None:
                    return
                yield sse_format(seq, item)
                seq += 1
                if item.get("event") in ("done", "error", "pause_ack"):
                    return
        finally:
            # Client gone (or terminal event): stop the worker thread,
            # which closes the upstream LLM stream.
            cancel_event.set()
            _clear_chat_handle(resolved.root, cancel_event, session)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.post("/chat/pause", status_code=200)
async def post_chat_pause(request: Request) -> dict[str, Any]:
    """Ask the one in-flight chat reply to stop at its next boundary.

    The worker closes the upstream stream, reports its exact usage and
    terminates the reply with ``pause_ack``, so the client keeps the partial
    turn in its history. Idempotent — a second call while the first is pending
    says so.

    The client sends this tab's workspace and session with it, so the handle
    read here is the one armed by a chat post naming the same pair: a reply
    streaming on another folder — or held by a sibling tab — is not this
    request's to stop. Both fields are required: a request that names no tab
    is a 422 naming the header.
    """
    resolved = require_workspace(request)
    handle = _chat_reply_handle(resolved.root, session_of(request))
    if handle is None:
        # A fact about **this** pair: a sibling tab's reply makes "no chat reply
        # is streaming" false for the folder but never for this tab's slot.
        raise HTTPException(
            status_code=409,
            detail=render(
                "chat.no_reply", {"root": resolved.root}, request_language(request)
            ),
        )
    if handle.pause_event.is_set():
        return {"paused": "pending"}
    handle.pause_event.set()
    return {"paused": "requested"}
