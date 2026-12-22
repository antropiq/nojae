"""Waiting out a refused model endpoint, and the frames that report the wait.

A round whose seam call is refused (server restarting, context still loading,
the endpoint over its connection limit) is retried here rather than ending the
turn: the budget is read at the decision moment, the wait is announced with the
endpoint's own sentence, and the identical request is re-sent. A wait has no
chunk arrival, so it enters no decode or token accumulator — it is a figure of
its own on the terminal frame.
"""

import math
import threading
import time
from collections.abc import Callable
from typing import Any

from src.core.llmkit import (
    CONTEXT_OVERFLOW_EVENT_FLAG,
    context_overflow,
)

# A wait is slept in slices, the cancel flag re-checked between them: that is
# what makes it interruptible, so a Stop costs at most one slice, never the
# seconds still to come.
WAIT_SLICE_SECONDS = 0.2

#: The sleep itself, as a module attribute so a test can record and skip it
#: rather than sleep the configured ten seconds; the wait's behaviour is then
#: asserted on the recorded slices, not on elapsed wall time.
_wait_slice = time.sleep


def _budget_pair(source: Callable[[], Any] | None) -> tuple[int, float]:
    """The ``(waits, seconds)`` a round may spend, read **now**.

    The source is the caller's own accessor rather than a number handed over at
    the turn's start, because the two keys are read when the retry decision is
    made. An answer this cannot use — the source raising, a pair that is not a
    pair, a non-numeric or negative value — reads as *no waiting*, so a mis-set
    budget can never itself become the reason a turn fails.
    """
    if source is None:
        return 0, 0.0
    try:
        max_retry, wait_seconds = source()
        max_retry = int(max_retry)
        wait_seconds = float(wait_seconds)
    except (TypeError, ValueError):
        return 0, 0.0
    return max(max_retry, 0), max(wait_seconds, 0.0)


def _exhausted_failure_message(exc: BaseException, waits: int, waited: float) -> str:
    """The final error sentence once a round's whole budget is spent.

    The endpoint's own sentence verbatim — nothing here interprets it — with
    what the app already did appended, since that sentence alone would hide the
    fact that it tried. ``waits`` and ``waited`` are this round's, so the
    sentence carries both.
    """
    plural = "" if waits == 1 else "s"
    return (
        f"LLM call failed: {exc} "
        f"(waited {waited:.0f}s over {waits} further attempt{plural}; "
        "the model endpoint is still refusing)"
    )


def _refusal_event(exc: BaseException) -> dict[str, Any]:
    """The terminal ``error`` event for a round the seam refused outright.

    The endpoint's sentence verbatim, plus the overflow flag when the refusal
    says the prompt does not fit the window: waiting cannot help that one, but a
    caller does have something to do about it (a batch lot relaunches the task on
    a fresh context), so it gets the name rather than a sentence to re-parse.
    """
    event: dict[str, Any] = {"event": "error", "message": f"LLM call failed: {exc}"}
    if context_overflow(exc):
        event[CONTEXT_OVERFLOW_EVENT_FLAG] = True
    return event


def _wait_for_endpoint(
    wait_seconds: float,
    cancel_event: threading.Event | None,
) -> bool:
    """Sleep ``wait_seconds``, cutting short when Stop is asked for.

    Returns whether the wait ran its full length (``False`` = Stop landed in
    it). The flag is consulted after every slice, so a Stop costs at most one
    slice and none of the seconds still to come.

    ``pause_event`` is deliberately **not** consulted here: a Pause armed during
    a wait is answered where it always is — at the first chunk of the next
    successful round — so the wait keeps its full length. "Handle the pause here
    too" is the tempting wrong edit: pause means *interrupt the reply and keep
    what arrived*, and during a wait nothing has arrived to keep.
    """
    total = float(wait_seconds)
    if total <= 0:
        return True
    # The length divided into whole slices up front, rather than subtracted from
    # it in a loop: no rounding residue, so the slept seconds are exactly what
    # was announced.
    slice_count = max(1, math.ceil(total / WAIT_SLICE_SECONDS))
    for _ in range(slice_count):
        _wait_slice(total / slice_count)
        if cancel_event is not None and cancel_event.is_set():
            return False
    return True
