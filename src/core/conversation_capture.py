"""The drafting thread a locked documentation keeps: its envelope and its trigger.

A documentation's ``conversation_history`` holds the very envelope the workbench's
*Save conversation* writes: a ``format`` name, a ``version``, the ``agentMode`` and
a ``messages`` list of ``user``/``assistant`` turns. One shape for both paths, so a
downloaded session file and this column are read by the same code.

The app is the only writer. The trigger is a successful move of a document to
``ready`` — the lock — seen at the one MCP tool-call wrapper every turn's tools go
through, and stamped at the end of that turn, so the message the model writes after
the lock is part of what is kept.

Two rules the code keeps, both from the spec:

* **text only** — an ``image_url`` part becomes a one-line placeholder naming the
  image, so a screenshot never drops megabytes of base64 into the store;
* **bounded** — over
  :data:`~mcp_connectors.planning_shared.MAX_CONVERSATION_HISTORY_BYTES` the
  **oldest** turns are dropped until the envelope fits, and how many were dropped
  is recorded in a key a session-file reader ignores.
"""

import contextlib
import json
import logging
import sys
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any

from src.core import appdb

# ``mcp_connectors`` sits at the project root, outside ``src``: the same fallback
# the store's own planning module uses, resolved off this file's checkout.
try:
    from mcp_connectors import planning_shared as shared
except ImportError:  # pragma: no cover - depends on how the app is started
    _root = str(Path(__file__).resolve().parents[2])
    if _root not in sys.path:
        sys.path.insert(0, _root)
    from mcp_connectors import planning_shared as shared  # type: ignore[no-redef]

_log = logging.getLogger("nojae")

#: The only two roles a stored thread holds: no system message, no tool loop.
THREAD_ROLES: frozenset[str] = frozenset({"user", "assistant"})

#: An image part's one-line stand-in: the image is *named*, never carried.
IMAGE_PLACEHOLDER = "[image: {name}]"

#: The envelope key recording how many oldest turns the cap forced out. An extra
#: key by design — a session-file reader ignores what it does not know.
DROPPED_TURNS_KEY = "droppedTurns"

#: The verb and the status a capture triggers on.
LOCK_VERB = "set_documentation_status"


# -- the trigger ----------------------------------------------------------------


class TurnLocks:
    """The documentations one turn locked, learned where its tools run.

    The MCP tool-call wrapper sees every call the model makes, so it is the one
    place that can tell a lock from any other write. Only a lock the connector
    **answered** as one is recorded, and only for a call naming a document id: a
    title is not an id, and a guess here would stamp another document's thread.
    """

    def __init__(self) -> None:
        #: The locked documentations, in the order the connector answered.
        self.documentation_ids: list[int] = []

    def observe(self, name: str, arguments: Any, answer: Any) -> None:
        """Record one tool call when it was a lock that succeeded."""
        if name != LOCK_VERB or not isinstance(arguments, dict):
            return
        if arguments.get("status") != shared.READY:
            return
        documentation_id = arguments.get("documentation_id")
        if isinstance(documentation_id, bool) or not isinstance(documentation_id, int):
            return
        if not _answered_a_lock(answer):
            return
        if documentation_id not in self.documentation_ids:
            self.documentation_ids.append(documentation_id)


def recording(executor: Any, locks: TurnLocks | None) -> Any:
    """``executor`` with every successful lock reported to ``locks``.

    The bookkeeping can never break a tool call: it runs after the connector
    answered, and anything it cannot read is forgotten.
    """
    if locks is None:
        return executor

    def recording_executor(name: str, arguments: Any) -> Any:
        answer = executor(name, arguments)
        # A bookkeeping failure is not a second failure of the tool call.
        with contextlib.suppress(Exception):
            locks.observe(name, arguments, answer)
        return answer

    return recording_executor


def _answered_a_lock(answer: Any) -> bool:
    """Did the connector's own answer say this move was the lock?

    A lock answers with the document and ``"locked": true``; a refused move
    answers a sentence, which is not a JSON object and is not a lock.
    """
    if not isinstance(answer, str):
        return False
    try:
        payload = json.loads(answer)
    except ValueError:
        return False
    return isinstance(payload, dict) and payload.get("locked") is True


# -- the envelope ----------------------------------------------------------------


def _flatten(content: Any, images: list[int]) -> str:
    """One turn's content as text: parts joined, each image named not carried."""
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    texts: list[str] = []
    for part in content:
        if isinstance(part, str):
            if part.strip():
                texts.append(part)
            continue
        if not isinstance(part, dict):
            continue
        if part.get("type") == "image_url":
            images[0] += 1
            name = part.get("name")
            label = name.strip() if isinstance(name, str) else ""
            texts.append(
                IMAGE_PLACEHOLDER.format(name=label or f"image {images[0]}")
            )
            continue
        text = part.get("text")
        if isinstance(text, str) and text.strip():
            texts.append(text)
    return "\n".join(texts)


def session_envelope(thread: Iterable[Any], agent_mode: str | None) -> dict[str, Any]:
    """The session envelope of one thread, its turns reduced to text.

    Only ``user`` and ``assistant`` turns are kept, and a turn holding no text is
    dropped: the session-file reader refuses anything else, so a system message or
    a tool-loop turn would make the column unreadable by the very code that reads
    a downloaded file.
    """
    images = [0]
    messages: list[dict[str, str]] = []
    for turn in thread:
        if not isinstance(turn, dict):
            continue
        role = turn.get("role")
        if role not in THREAD_ROLES:
            continue
        text = _flatten(turn.get("content"), images)
        if not text.strip():
            continue
        messages.append({"role": role, "content": text})
    return {
        "format": shared.SESSION_FORMAT,
        "version": shared.SESSION_VERSION,
        **({"agentMode": agent_mode} if agent_mode else {}),
        "messages": messages,
        DROPPED_TURNS_KEY: 0,
    }


def _bytes_of(envelope: dict[str, Any]) -> int:
    """The envelope's size as the column stores it: JSON-spelled, UTF-8."""
    return len(json.dumps(envelope, ensure_ascii=False).encode("utf-8"))


def _with_tail(envelope: dict[str, Any], turns: list[Any], keep: int) -> dict[str, Any]:
    """The envelope holding the last ``keep`` turns, and the count it dropped."""
    return {
        **envelope,
        "messages": turns[len(turns) - keep :] if keep else [],
        DROPPED_TURNS_KEY: len(turns) - keep,
    }


def fit(envelope: dict[str, Any]) -> dict[str, Any]:
    """Drop the oldest turns until the envelope fits its cap, and count them.

    The newest turns are the ones that explain the document, so those are kept. The
    size only grows with the number of turns kept, so the longest tail that fits is
    found by halving the range rather than by dropping one turn at a time. A thread
    whose every turn is over the cap answers an envelope with no turn, which the
    caller stores as nothing rather than as an unreadable file.
    """
    turns = list(envelope["messages"])
    cap = shared.MAX_CONVERSATION_HISTORY_BYTES
    low, high, kept = 0, len(turns), 0
    while low <= high:
        middle = (low + high) // 2
        if _bytes_of(_with_tail(envelope, turns, middle)) <= cap:
            kept = middle
            low = middle + 1
        else:
            high = middle - 1
    return _with_tail(envelope, turns, kept)


def envelope_json(thread: Sequence[Any], agent_mode: str | None) -> str | None:
    """The stored form of one thread, or ``None`` when it holds no usable turn."""
    envelope = fit(session_envelope(thread, agent_mode))
    if not envelope["messages"]:
        return None
    return json.dumps(envelope, ensure_ascii=False)


# -- the stamp -------------------------------------------------------------------


def stamp(
    folder: str,
    documentation_ids: Iterable[int],
    thread: Sequence[Any],
    agent_mode: str | None,
) -> None:
    """Write the thread to every document this turn locked. Never raises.

    The capture rides **after** the document write, in a transaction of its own, so
    a store that refuses this one leaves the lock committed and the turn finished —
    the document is the artifact, the thread a copy of one. A failure is a note in
    the log.
    """
    locked = list(documentation_ids)
    if not locked:
        return
    envelope = envelope_json(thread, agent_mode)
    if envelope is None:
        return
    for documentation_id in locked:
        try:
            appdb.planning_save_conversation_history(folder, documentation_id, envelope)
        except Exception as exc:  # noqa: BLE001 — a capture never fails its turn
            _log.warning(
                "the drafting thread of documentation %s was not captured: %s",
                documentation_id,
                exc,
            )
