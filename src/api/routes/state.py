"""The chat replies in flight, the folder's lot slot, and what they hold still."""

import threading
import time
from typing import Any

from fastapi import HTTPException

#: How long a lot's claim outlives the last sign of life on its folder. A lot
#: works one task turn at a time, and each turn's end stamps the claim, so the
#: window only ever has to cover the gap between two turns — the longest of them
#: is the retry schedule's 30 s wait. A tab that reloaded mid-lot leaves a claim
#: nothing will release, and this is what frees the folder. Read at call time, so
#: a test can patch it rather than wait it out.
LOT_CLAIM_IDLE_SECONDS = 120.0


class ChatHandle:
    """One in-flight chat reply, so another request can pause it.

    ``POST /api/chat/pause`` is a separate HTTP request from the reply's own
    stream, so the pause flag has to live somewhere the two requests share. It
    is **keyed by workspace**, not held in one process-wide slot: the reply a tab
    may pause is the reply running on *that tab's* folder, and a second tab's
    turn is nobody else's to stop.
    """

    def __init__(self, pause_event: threading.Event, cancel_event: threading.Event) -> None:
        self.pause_event = pause_event
        self.cancel_event = cancel_event


class _InFlight:
    """Both in-flight tables, behind one lock.

    Each folder holds at most one reply: its pause/cancel handle and the strong
    reference to its pump task (the event loop keeps only weak references to bare
    tasks). Request handlers on the event loop and the worker threads that sync
    routes run on both reach this, so a read-modify-write and a scan of all
    values run under the lock — every verb below is a plain dict access, and no
    lock is held across an ``await``.

    ``arm`` replaces whatever the folder holds; ``claim`` refuses when it holds
    anything, which is how a second reply is kept out of a busy folder.

    The folder's **lot slot** lives here too, under the same lock: a batch lot
    runs its task turns on one folder, and two lots on one folder would read
    each other's progress. Its stamp is the last moment the lot was seen alive.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._handles: dict[str, ChatHandle] = {}
        self._tasks: dict[Any, str] = {}
        self._lots: dict[str, float] = {}

    def arm(self, root: str, cancel_event: threading.Event,
            pause_event: threading.Event) -> None:
        handle = ChatHandle(pause_event=pause_event, cancel_event=cancel_event)
        with self._lock:
            self._handles[root] = handle

    def claim(self, root: str, cancel_event: threading.Event,
              pause_event: threading.Event) -> bool:
        """Register a reply only when the folder has none; ``False`` when it does."""
        handle = ChatHandle(pause_event=pause_event, cancel_event=cancel_event)
        with self._lock:
            if root in self._handles:
                return False
            self._handles[root] = handle
            return True

    def retire(self, root: str, cancel_event: threading.Event) -> None:
        with self._lock:
            handle = self._handles.get(root)
            if handle is not None and handle.cancel_event is cancel_event:
                del self._handles[root]

    def handle(self, root: str) -> ChatHandle | None:
        with self._lock:
            return self._handles.get(root)

    def hold_task(self, task: Any, root: str) -> None:
        with self._lock:
            self._tasks[task] = root

    def drop_task(self, task: Any) -> None:
        with self._lock:
            self._tasks.pop(task, None)

    def folders(self) -> frozenset[str]:
        with self._lock:
            return frozenset(self._tasks.values())

    def claim_lot(self, root: str) -> bool:
        """Take the folder's lot slot, unless a lot is still live on it."""
        with self._lock:
            if self._lot_is_live(root):
                return False
            self._lots[root] = time.monotonic()
            return True

    def release_lot(self, root: str) -> bool:
        """Free the folder's lot slot; ``False`` when it held no claim."""
        with self._lock:
            return self._lots.pop(root, None) is not None

    def renew_lot(self, root: str) -> None:
        """Restamp a held lot's claim: a turn on its folder started or ended."""
        with self._lock:
            if root in self._lots:
                self._lots[root] = time.monotonic()

    def _lot_is_live(self, root: str) -> bool:
        """Is a lot still working on ``root``? Read under the lock.

        A lot's task turn is a chat reply on that folder, so a reply in flight
        keeps the claim alive however long the model takes, and the idle window
        only has to cover the gap between two turns. A claim nobody is behind —
        the tab reloaded, and a reload discards the lot — simply ages out.
        """
        stamp = self._lots.get(root)
        if stamp is None:
            return False
        if root in self._handles:
            return True
        return time.monotonic() - stamp < LOT_CLAIM_IDLE_SECONDS


_IN_FLIGHT = _InFlight()


def _arm_chat_handle(
    root: str, cancel_event: threading.Event, pause_event: threading.Event
) -> None:
    """Publish this workspace's in-flight reply so /chat/pause can reach it."""
    _IN_FLIGHT.arm(root, cancel_event, pause_event)


def _claim_chat_reply(
    root: str, cancel_event: threading.Event, pause_event: threading.Event
) -> None:
    """Take this workspace's reply slot, or 409 naming the folder already busy.

    Register-if-absent in one step under the owner's lock, so two chat posts
    racing on a cold folder cannot both be accepted. A reply starting is also a
    lot's sign of life on that folder, so its claim is restamped here.
    """
    if _IN_FLIGHT.claim(root, cancel_event, pause_event):
        _IN_FLIGHT.renew_lot(root)
        return
    raise HTTPException(
        status_code=409,
        detail=f"Cannot start a chat reply: {root} has a chat reply streaming in it",
    )


def _clear_chat_handle(root: str, cancel_event: threading.Event) -> None:
    """Retire a workspace's handle, but only if it is still this reply's.

    A newer conversation on the same folder must never be un-registered by an
    old stream's ``finally``, and a reply on another folder is not this one's to
    clear either. A turn ending is a lot's sign of life too: it restamps the
    folder's claim so the gap before the next turn is measured from here.
    """
    _IN_FLIGHT.retire(root, cancel_event)
    _IN_FLIGHT.renew_lot(root)


def _hold_chat_task(task: Any, root: str) -> None:
    """Keep a pump task alive and record which folder's reply it is."""
    _IN_FLIGHT.hold_task(task, root)


def _drop_chat_task(task: Any) -> None:
    """Let go of a pump task once it is done."""
    _IN_FLIGHT.drop_task(task)


def _chat_reply_handle(root: str) -> ChatHandle | None:
    """The reply a request about ``root`` may pause, or ``None``."""
    return _IN_FLIGHT.handle(root)


def _claim_lot(root: str) -> None:
    """Take this workspace's lot slot, or 409 naming the folder a lot runs on.

    Same shape as :func:`_claim_chat_reply`: the owner's register-if-absent under
    its lock, so two launches racing on one folder cannot both be accepted. A
    stale claim — a tab that reloaded mid-lot — is dropped here, at the moment
    someone is refused, so nothing has to run in the background.
    """
    if _IN_FLIGHT.claim_lot(root):
        return
    raise HTTPException(
        status_code=409,
        detail=f"Cannot start a batch lot: {root} has a batch lot running on it",
    )


def _release_lot(root: str) -> bool:
    """Free this workspace's lot slot. Idempotent: ``False`` when none was held."""
    return _IN_FLIGHT.release_lot(root)


def _chat_streaming_on(root: str) -> bool:
    """Is a reply streaming **on this workspace**? (Not: anywhere.)

    The wider question the hub-restart routes ask — it covers a reply whose
    handle is not armed yet, because those routes tear down what that reply is
    using. Keyed by the same canonical root the reply was armed under, so a
    reply on A never holds B's hub still.
    """
    return root in _IN_FLIGHT.folders()


def workspace_is_busy(root: str) -> bool:
    """The pool's **veto**: is this workspace mid-work?

    Handed to :meth:`src.core.hubpool.HubPool.set_busy_predicate` at startup, so
    the pool can refuse to let go of a workspace whose tools are in use without
    importing this layer. The answer is the workspace's, never the process's: a
    reply on A says nothing about B.

    A **running batch** is covered by the same fact: every task of a lot is a
    chat turn on the workspace the lot was launched from, so a lot in progress
    keeps this answer true while it works. What it does not cover is the few
    seconds' pause between two relaunches of a task, which only costs a rebuild
    of a folder the tab is still pointed at.

    The wider question (``_chat_streaming_on``) is the one to ask, not the armed
    handle: the pool would be tearing down the very hub that reply is about to
    call.
    """
    return _chat_streaming_on(root)


def chat_streaming_sentence(action: str, root: str) -> str:
    """The refusal's words: ``root`` has a reply streaming in it.

    The subject is the folder and its state, never the tab that asked — a
    sibling tab's reply refuses this write exactly as this tab's own would.
    """
    return f"Cannot {action}: {root} has a chat reply streaming in it"


def _refuse_if_chat_streaming(what: str, root: str) -> None:
    """409 while a chat reply is in flight **on ``root``** — the one place.

    A reply is the only other writer of *its* workspace, so a mutation landing
    in the middle of one races the model's own tool edits. Its **subject** is
    the folder the request names, so a save in B is not refused by a reply
    streaming against A. The check is the same per-workspace slot
    ``POST /api/chat/pause`` reads; the client-side rule in ``useEditorMode``
    is the *display* of this and the server is the enforcement.

    (The hub-restart routes ask the wider question instead —
    :func:`_chat_streaming_on`, which also covers a reply whose handle is not
    armed yet — because they tear down what that reply is using. A file write
    only needs to know a reply is streaming.)
    """
    if _chat_reply_handle(root) is not None:
        raise HTTPException(
            status_code=409, detail=chat_streaming_sentence(what, root)
        )

